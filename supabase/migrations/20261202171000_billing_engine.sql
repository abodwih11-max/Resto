-- Billing engine and admin operations. Every function checks the caller is a platform admin
-- signed in with MFA; restaurant owners can only read their billing through RLS.
--
-- Subscription life cycle (dates are inclusive, as_of is the business date):
--   pending_payment --grant trial--> trial
--   pending_payment | trial | payment_overdue | grace_period | suspended --invoice paid--> active
--   active   after current_period_end          --> payment_overdue (overdue_since = end + 1)
--   trial    after trial_ends_on               --> payment_overdue (overdue_since = end + 1)
--   payment_overdue on overdue_since + overdue_days            --> grace_period
--   grace_period    on overdue_since + overdue_days + grace_days --> suspended
--   any (admin)                                --> cancelled
-- The daily tick may apply several steps at once if it was not run for a while.

alter table public.subscriptions
  add constraint subscriptions_active_has_period check (status <> 'active' or current_period_end is not null);

create or replace function private.require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end
$$;

create or replace function private.billing_error(p_key text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', p_key using errcode = 'RB001', detail = p_detail::text;
end
$$;

create or replace function private.change_subscription_status(
  p_subscription uuid, p_to text, p_event text, p_as_of date, p_data jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_actor uuid := auth.uid();
begin
  select * into s from public.subscriptions where id = p_subscription for update;
  if s.status = p_to then
    return;
  end if;
  update public.subscriptions set
    status = p_to,
    status_changed_at = now(),
    overdue_since = case when p_to in ('payment_overdue', 'grace_period', 'suspended') then overdue_since end,
    cancelled_at = case when p_to = 'cancelled' then now() else cancelled_at end
  where id = s.id;
  insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                     actor_kind, actor_id, data)
  values (s.restaurant_id, s.id, p_event, s.status, p_to, p_as_of,
          case when v_actor is null then 'system' else 'user' end, v_actor, p_data);
end
$$;

------------------------------------------------------------------------------
-- Daily tick (cron)
------------------------------------------------------------------------------
create or replace function private.subscriptions_tick(p_as_of date default current_date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  v_to text;
  v_since date;
  v_changed int := 0;
begin
  for s in
    select * from public.subscriptions
    where status in ('trial', 'active', 'payment_overdue', 'grace_period')
    order by id
    for update
  loop
    v_to := s.status;
    v_since := s.overdue_since;
    if s.status = 'trial' and p_as_of > s.trial_ends_on then
      v_to := 'payment_overdue';
      v_since := s.trial_ends_on + 1;
    elsif s.status = 'active' and p_as_of > s.current_period_end then
      v_to := 'payment_overdue';
      v_since := s.current_period_end + 1;
    end if;
    if v_to = 'payment_overdue' and p_as_of >= v_since + s.overdue_days then
      v_to := 'grace_period';
    end if;
    if v_to = 'grace_period' and p_as_of >= v_since + s.overdue_days + s.grace_days then
      v_to := 'suspended';
    end if;
    if v_to <> s.status then
      update public.subscriptions set overdue_since = v_since where id = s.id;
      perform private.change_subscription_status(s.id, v_to, 'became_' || v_to, p_as_of,
                                                 jsonb_build_object('overdue_since', v_since));
      v_changed := v_changed + 1;
    end if;
  end loop;
  return v_changed;
end
$$;

------------------------------------------------------------------------------
-- Admin: create a restaurant (wizard step 1). The owner's auth user is created first by the
-- server with the Admin API; this function links everything in one transaction.
------------------------------------------------------------------------------
create or replace function public.admin_create_restaurant(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_restaurant uuid;
  v_subscription uuid;
  v_owner uuid := private.try_uuid(p ->> 'owner_user_id');
  v_locale text := coalesce(p ->> 'default_locale', 'ar');
begin
  perform private.require_admin();
  select * into v_plan from public.subscription_plans
  where code = lower(coalesce(p ->> 'plan_code', ''))::extensions.citext and is_active;
  if not found then
    perform private.billing_error('PLAN_NOT_FOUND');
  end if;

  insert into public.restaurants (slug, name, description, default_locale, enabled_locales, currency, created_by)
  values (
    lower(p ->> 'slug'),
    p -> 'name',
    coalesce(p -> 'description', '{}'::jsonb),
    v_locale,
    case when jsonb_typeof(p -> 'enabled_locales') = 'array'
         then array(select jsonb_array_elements_text(p -> 'enabled_locales'))
         else array[v_locale] end,
    v_plan.currency,
    auth.uid())
  returning id into v_restaurant;

  insert into public.branches (restaurant_id, name, is_main, whatsapp_e164, address, timezone)
  values (v_restaurant, coalesce(p -> 'branch_name', p -> 'name'), true, p ->> 'whatsapp_e164',
          coalesce(p -> 'address', '{}'::jsonb), coalesce(p ->> 'timezone', 'Asia/Jerusalem'));

  insert into public.restaurant_branding (restaurant_id, template)
  values (v_restaurant, coalesce(p ->> 'template', 'modern'));

  insert into public.subscriptions (restaurant_id, plan_id, status, currency, setup_fee, monthly_price,
                                    yearly_price, overdue_days, grace_days, discount_percent)
  values (v_restaurant, v_plan.id, 'pending_payment', v_plan.currency, v_plan.setup_fee, v_plan.monthly_price,
          v_plan.yearly_price, v_plan.overdue_days, v_plan.grace_days,
          coalesce((p ->> 'discount_percent')::numeric, 0))
  returning id into v_subscription;

  insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                     actor_kind, actor_id, data)
  values (v_restaurant, v_subscription, 'created', null, 'pending_payment', current_date,
          'user', auth.uid(), jsonb_build_object('plan', v_plan.code::text));

  if v_owner is not null then
    insert into public.profiles (id, full_name, locale)
    values (v_owner, coalesce(p ->> 'owner_name', ''), v_locale)
    on conflict (id) do nothing;
    insert into public.restaurant_users (restaurant_id, user_id, role, created_by)
    values (v_restaurant, v_owner, 'owner', auth.uid());
  end if;

  return v_restaurant;
end
$$;

create or replace function public.admin_grant_trial(p_restaurant uuid, p_days int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
begin
  perform private.require_admin();
  if p_days not between 1 and 90 then
    perform private.billing_error('INVALID_TRIAL_DAYS');
  end if;
  select * into s from public.subscriptions where restaurant_id = p_restaurant for update;
  if not found or s.status <> 'pending_payment' then
    raise exception 'INVALID_TRANSITION' using errcode = 'RS001';
  end if;
  update public.subscriptions set trial_ends_on = current_date + p_days - 1 where id = s.id;
  perform private.change_subscription_status(s.id, 'trial', 'trial_started', current_date,
                                             jsonb_build_object('days', p_days));
end
$$;

create or replace function public.admin_cancel_subscription(p_restaurant uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
begin
  perform private.require_admin();
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    perform private.billing_error('REASON_REQUIRED');
  end if;
  select * into s from public.subscriptions where restaurant_id = p_restaurant for update;
  if not found or s.status = 'cancelled' then
    raise exception 'INVALID_TRANSITION' using errcode = 'RS001';
  end if;
  perform private.change_subscription_status(s.id, 'cancelled', 'cancelled', current_date,
                                             jsonb_build_object('reason', p_reason));
end
$$;

------------------------------------------------------------------------------
-- Invoices
------------------------------------------------------------------------------
-- p: {"items":[{"kind":"setup_fee","description":{"ar":"..."},"quantity":1,"unit_amount":199}],
--     "period_start":"2026-12-01","period_end":"2026-12-31","due_date":"2026-12-07","discount":0}
create or replace function public.admin_issue_invoice(p_restaurant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_invoice uuid;
  v_subtotal numeric(10, 2);
  v_discount numeric(10, 2) := coalesce((p ->> 'discount')::numeric, 0);
  v_tax_rate numeric(5, 4);
  v_tax numeric(10, 2);
begin
  perform private.require_admin();
  select * into s from public.subscriptions where restaurant_id = p_restaurant;
  if not found then
    perform private.billing_error('SUBSCRIPTION_NOT_FOUND');
  end if;
  if jsonb_typeof(p -> 'items') is distinct from 'array' or jsonb_array_length(p -> 'items') = 0 then
    perform private.billing_error('ITEMS_REQUIRED');
  end if;
  select coalesce((value #>> '{}')::numeric, 0) into v_tax_rate
  from public.platform_settings where key = 'tax_rate';
  v_tax_rate := coalesce(v_tax_rate, 0);

  insert into public.invoices (restaurant_id, subscription_id, status, period_start, period_end, due_date,
                               currency, created_by)
  values (p_restaurant, s.id, 'draft', (p ->> 'period_start')::date, (p ->> 'period_end')::date,
          coalesce((p ->> 'due_date')::date, current_date + 7), s.currency, auth.uid())
  returning id into v_invoice;

  insert into public.invoice_items (restaurant_id, invoice_id, kind, description, quantity, unit_amount, amount)
  select p_restaurant, v_invoice, i ->> 'kind', i -> 'description',
         coalesce((i ->> 'quantity')::numeric, 1), (i ->> 'unit_amount')::numeric,
         round(coalesce((i ->> 'quantity')::numeric, 1) * (i ->> 'unit_amount')::numeric, 2)
  from jsonb_array_elements(p -> 'items') i;

  select sum(amount) into v_subtotal from public.invoice_items where invoice_id = v_invoice;
  if v_subtotal < 0 or v_discount < 0 or v_discount > v_subtotal then
    perform private.billing_error('INVALID_AMOUNTS');
  end if;
  v_tax := round((v_subtotal - v_discount) * v_tax_rate, 2);

  update public.invoices set
    status = 'issued',
    invoice_no = private.next_number('invoice', null, 1001),
    issue_date = current_date,
    issued_at = now(),
    subtotal = v_subtotal,
    discount = v_discount,
    tax_rate = v_tax_rate,
    tax_amount = v_tax,
    total = v_subtotal - v_discount + v_tax
  where id = v_invoice;

  return v_invoice;
end
$$;

create or replace function public.admin_void_invoice(p_invoice uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoices%rowtype;
begin
  perform private.require_admin();
  select * into i from public.invoices where id = p_invoice for update;
  if not found or i.status in ('void', 'draft') then
    perform private.billing_error('INVOICE_NOT_VOIDABLE');
  end if;
  if exists (select 1 from public.payments where invoice_id = i.id having sum(amount) <> 0) then
    perform private.billing_error('INVOICE_HAS_PAYMENTS');
  end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    perform private.billing_error('REASON_REQUIRED');
  end if;
  update public.invoices set status = 'void', void_reason = p_reason, voided_at = now() where id = i.id;
end
$$;

------------------------------------------------------------------------------
-- Payments ledger
------------------------------------------------------------------------------
create or replace function private.invoice_paid(p_invoice uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0) from public.payments where invoice_id = p_invoice
$$;

create or replace function private.refresh_invoice_status(p_invoice uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoices%rowtype;
  v_paid numeric := private.invoice_paid(p_invoice);
  v_status text;
begin
  select * into i from public.invoices where id = p_invoice;
  v_status := case when v_paid >= i.total then 'paid' when v_paid > 0 then 'partially_paid' else 'issued' end;
  if v_status <> i.status then
    update public.invoices set status = v_status where id = p_invoice;
  end if;
  return v_status;
end
$$;

create or replace function public.admin_record_payment(
  p_invoice uuid, p_amount numeric, p_method text, p_paid_at timestamptz default now(),
  p_reference text default null, p_note text default null, p_proof_path text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoices%rowtype;
  s public.subscriptions%rowtype;
  v_payment uuid;
  v_outstanding numeric;
begin
  perform private.require_admin();
  select * into i from public.invoices where id = p_invoice for update;
  if not found or i.status not in ('issued', 'partially_paid') then
    perform private.billing_error('INVOICE_NOT_PAYABLE');
  end if;
  if p_amount is null or p_amount <= 0 then
    perform private.billing_error('INVALID_AMOUNT');
  end if;
  v_outstanding := i.total - private.invoice_paid(i.id);
  if p_amount > v_outstanding then
    perform private.billing_error('OVERPAYMENT', jsonb_build_object('outstanding', v_outstanding));
  end if;

  insert into public.payments (restaurant_id, invoice_id, kind, amount, currency, method, paid_at,
                               reference, note, proof_path, recorded_by)
  values (i.restaurant_id, i.id, 'payment', p_amount, i.currency, p_method, p_paid_at,
          p_reference, p_note, p_proof_path, auth.uid())
  returning id into v_payment;

  -- a fully paid invoice for a period extends the subscription and reactivates the restaurant
  if private.refresh_invoice_status(i.id) = 'paid' and i.period_end is not null then
    select * into s from public.subscriptions where id = i.subscription_id for update;
    -- overdue_since is cleared by the status change itself (a suspended row must keep it until then)
    update public.subscriptions set
      current_period_start = i.period_start,
      current_period_end = greatest(coalesce(current_period_end, i.period_end), i.period_end)
    where id = s.id;
    if s.status in ('pending_payment', 'trial', 'payment_overdue', 'grace_period', 'suspended') then
      perform private.change_subscription_status(s.id, 'active', 'payment_received', current_date,
        jsonb_build_object('invoice_no', i.invoice_no, 'payment_id', v_payment));
    else
      insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                         actor_kind, actor_id, data)
      values (s.restaurant_id, s.id, 'period_extended', s.status, s.status, current_date, 'user', auth.uid(),
              jsonb_build_object('invoice_no', i.invoice_no, 'period_end', i.period_end));
    end if;
  end if;

  return v_payment;
end
$$;

-- Corrections never edit the ledger: they add a negative row that points at the original.
create or replace function public.admin_reverse_payment(p_payment uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  pmt public.payments%rowtype;
  v_reversal uuid;
begin
  perform private.require_admin();
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    perform private.billing_error('REASON_REQUIRED');
  end if;
  select * into pmt from public.payments where id = p_payment;
  if not found or pmt.kind <> 'payment' then
    perform private.billing_error('PAYMENT_NOT_REVERSIBLE');
  end if;
  perform 1 from public.invoices where id = pmt.invoice_id for update;

  insert into public.payments (restaurant_id, invoice_id, kind, amount, currency, method, paid_at,
                               reverses_payment_id, note, recorded_by)
  values (pmt.restaurant_id, pmt.invoice_id, 'reversal', -pmt.amount, pmt.currency, pmt.method, now(),
          pmt.id, p_reason, auth.uid())
  returning id into v_reversal;

  perform private.refresh_invoice_status(pmt.invoice_id);
  insert into public.billing_events (restaurant_id, subscription_id, event, as_of, actor_kind, actor_id, data)
  select pmt.restaurant_id, i.subscription_id, 'payment_reversed', current_date, 'user', auth.uid(),
         jsonb_build_object('payment_id', pmt.id, 'amount', pmt.amount, 'reason', p_reason)
  from public.invoices i where i.id = pmt.invoice_id;

  return v_reversal;
end
$$;

------------------------------------------------------------------------------
-- Execute grants: admin RPCs are callable by signed-in users and check the admin role inside.
------------------------------------------------------------------------------
revoke all on function
  public.admin_create_restaurant(jsonb),
  public.admin_grant_trial(uuid, int),
  public.admin_cancel_subscription(uuid, text),
  public.admin_issue_invoice(uuid, jsonb),
  public.admin_void_invoice(uuid, text),
  public.admin_record_payment(uuid, numeric, text, timestamptz, text, text, text),
  public.admin_reverse_payment(uuid, text)
from public, anon;

grant execute on function
  public.admin_create_restaurant(jsonb),
  public.admin_grant_trial(uuid, int),
  public.admin_cancel_subscription(uuid, text),
  public.admin_issue_invoice(uuid, jsonb),
  public.admin_void_invoice(uuid, text),
  public.admin_record_payment(uuid, numeric, text, timestamptz, text, text, text),
  public.admin_reverse_payment(uuid, text)
to authenticated, service_role;

revoke all on function private.subscriptions_tick(date) from public;
grant execute on function private.subscriptions_tick(date) to service_role;
