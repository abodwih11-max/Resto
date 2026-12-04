-- Milestone 7: subscriptions and payments in daily use.
--   * plans, and each subscription's own terms (prices, a discount by percent or amount, delays)
--   * invoices for a period computed from those terms; renewal invoices 7 days before the due day
--   * the subscription's state always follows its dates: paid time, trial, then the overdue steps.
--     The daily job only moves forward; a payment, a reversed payment or new delays may move it
--     back or forth (a reversed payment takes back the time it paid for)
--   * payment proofs in a private bucket
--   * billing emails: queued here (notification_logs), sent by the server (cron route)
--   * the admin's finance report and expenses, billing settings, the owner's billing page
-- Every admin function checks the admin role with MFA (private.require_admin); owners read with
-- billing.read. Payments and billing events stay append-only.

------------------------------------------------------------------------------
-- Discount by amount (a percent or an amount, possibly for a limited time)
------------------------------------------------------------------------------

alter table public.subscriptions
  add column discount_amount numeric(10, 2) not null default 0 check (discount_amount >= 0),
  add constraint subscriptions_one_discount check (discount_percent = 0 or discount_amount = 0);

create index invoices_subscription_period on public.invoices (subscription_id, period_start);
create index notification_logs_restaurant on public.notification_logs (restaurant_id, created_at desc);

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------

-- Adds a field error to the list raised by private.raise_if_errors (RV001).
create or replace function private.field_error(p_errors jsonb, p_field text, p_key text) returns jsonb
language sql immutable set search_path = '' as $$
  select p_errors || jsonb_build_array(jsonb_build_object('field', p_field, 'key', p_key))
$$;

-- 'YYYY-MM-DD', else null.
create or replace function private.try_date(v text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if v is null or v !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  return v::date;
exception when others then
  return null;
end
$$;

-- The discount of one period: a percent of the price or an amount (never more than the price),
-- for periods starting on or before discount_ends_on when it is set.
create or replace function private.period_discount(s public.subscriptions, p_price numeric, p_period_start date)
returns numeric
language sql immutable set search_path = '' as $$
  select case
    when s.discount_ends_on is not null and s.discount_ends_on < p_period_start then 0
    when s.discount_percent > 0 then round(p_price * s.discount_percent / 100, 2)
    when s.discount_amount > 0 then least(s.discount_amount, p_price)
    else 0
  end
$$;

-- The first day of the next period to invoice: the day after the paid time (or the trial). A
-- suspended or never paid restaurant starts from today (its page was off: nothing to catch up).
create or replace function private.next_period_start(s public.subscriptions, p_as_of date) returns date
language sql immutable set search_path = '' as $$
  select case
    when s.status in ('suspended', 'pending_payment') then p_as_of
    else coalesce(s.current_period_end, s.trial_ends_on, p_as_of - 1) + 1
  end
$$;

------------------------------------------------------------------------------
-- The state a subscription's dates call for
------------------------------------------------------------------------------

-- Active while the paid time lasts, trial while the trial does, then the overdue steps counted
-- from the day after them (overdue, grace after overdue_days, suspended after grace_days more);
-- with neither, the restaurant was never paid for. Cancelled stays cancelled.
create or replace function private.due_status(s public.subscriptions, p_as_of date,
                                              out status text, out overdue_since date)
language plpgsql immutable set search_path = '' as $$
declare
  v_until date := coalesce(s.current_period_end, s.trial_ends_on);
begin
  if s.status = 'cancelled' then
    status := 'cancelled';
    overdue_since := s.overdue_since;
  elsif s.current_period_end >= p_as_of then
    status := 'active';
  elsif s.current_period_end is null and s.trial_ends_on >= p_as_of then
    status := 'trial';
  elsif v_until is null then
    status := 'pending_payment';
  else
    overdue_since := v_until + 1;
    status := case
      when p_as_of >= overdue_since + s.overdue_days + s.grace_days then 'suspended'
      when p_as_of >= overdue_since + s.overdue_days then 'grace_period'
      else 'payment_overdue'
    end;
  end if;
end
$$;

create or replace function private.status_rank(p_status text) returns int
language sql immutable set search_path = '' as $$
  select case p_status when 'payment_overdue' then 1 when 'grace_period' then 2 when 'suspended' then 3 else 0 end
$$;

-- The daily step of one subscription: forward only (a late run applies every missed step at once).
create or replace function private.evaluate_subscription(p_subscription uuid, p_as_of date) returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  d record;
begin
  select * into s from public.subscriptions where id = p_subscription for update;
  if not found or s.status not in ('trial', 'active', 'payment_overdue', 'grace_period') then
    return s.status;
  end if;
  select * into d from private.due_status(s, p_as_of);
  if private.status_rank(d.status) <= private.status_rank(s.status) then
    return s.status;
  end if;
  update public.subscriptions set overdue_since = d.overdue_since where id = s.id;
  perform private.change_subscription_status(s.id, d.status, 'became_' || d.status, p_as_of,
                                             jsonb_build_object('overdue_since', d.overdue_since));
  return d.status;
end
$$;

create or replace function private.subscriptions_tick(p_as_of date default current_date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  v_changed int := 0;
begin
  for s in
    select id, status from public.subscriptions
    where status in ('trial', 'active', 'payment_overdue', 'grace_period')
    order by id
  loop
    if private.evaluate_subscription(s.id, p_as_of) is distinct from s.status then
      v_changed := v_changed + 1;
    end if;
  end loop;
  return v_changed;
end
$$;

-- Sets the paid time and puts the subscription in the state its dates call for today, in either
-- direction. A change of state is a billing event (p_event, or became_<state> when null).
-- Returns the new state.
create or replace function private.settle_subscription(
  p_subscription uuid, p_period_start date, p_period_end date, p_event text, p_data jsonb default '{}'::jsonb)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  n public.subscriptions%rowtype;
  d record;
  v_actor uuid := (select auth.uid());
begin
  select * into s from public.subscriptions where id = p_subscription for update;
  if not found or s.status = 'cancelled' then
    return s.status;
  end if;
  n := s;
  n.current_period_start := p_period_start;
  n.current_period_end := p_period_end;
  select * into d from private.due_status(n, current_date);
  update public.subscriptions set
    current_period_start = p_period_start,
    current_period_end = p_period_end,
    status = d.status,
    overdue_since = d.overdue_since,
    status_changed_at = case when d.status <> s.status then now() else status_changed_at end
  where id = s.id
    and (current_period_start, current_period_end, status, overdue_since)
        is distinct from (p_period_start, p_period_end, d.status, d.overdue_since);
  if d.status <> s.status then
    insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                       actor_kind, actor_id, data)
    values (s.restaurant_id, s.id, coalesce(p_event, 'became_' || d.status), s.status, d.status, current_date,
            case when v_actor is null then 'system' else 'user' end, v_actor,
            coalesce(p_data, '{}'::jsonb) || jsonb_build_object('overdue_since', d.overdue_since));
  end if;
  return d.status;
end
$$;

-- An invoice for a period was fully paid (or had nothing to pay): the paid time reaches its end
-- (an older invoice never shortens it) and the subscription takes the state its dates call for.
-- Logged as p_event, with the state change if there is one. Emails waiting about the coming due
-- day are no longer true and are dropped.
create or replace function private.apply_paid_invoice(p_invoice uuid, p_event text, p_data jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoices%rowtype;
  s public.subscriptions%rowtype;
  v_start date;
  v_end date;
  v_to text;
  v_data jsonb := coalesce(p_data, '{}'::jsonb);
  v_actor uuid := (select auth.uid());
begin
  select * into i from public.invoices where id = p_invoice;
  select * into s from public.subscriptions where id = i.subscription_id for update;
  v_to := s.status;
  if i.period_start is not null and i.period_end is not null and s.status <> 'cancelled' then
    if s.current_period_end is null or i.period_end >= s.current_period_end then
      v_start := i.period_start;
      v_end := i.period_end;
    else
      v_start := s.current_period_start;
      v_end := s.current_period_end;
    end if;
    v_data := v_data || jsonb_build_object('period_end', v_end);
    v_to := private.settle_subscription(s.id, v_start, v_end, p_event, v_data);
    if v_to = 'active' then
      update public.notification_logs set status = 'cancelled', error = 'superseded'
      where restaurant_id = s.restaurant_id and status = 'queued'
        and template in ('renewal_reminder', 'trial_ending', 'payment_due', 'grace_started', 'suspended');
    end if;
  end if;
  if v_to is not distinct from s.status then
    insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                       actor_kind, actor_id, data)
    values (s.restaurant_id, s.id, p_event, s.status, s.status, current_date,
            case when v_actor is null then 'system' else 'user' end, v_actor, v_data);
  end if;
  return v_to;
end
$$;

------------------------------------------------------------------------------
-- Invoices
------------------------------------------------------------------------------

-- The work of admin_issue_invoice, for the admin and for the daily job (p_actor null = system).
-- An invoice with nothing to pay (a 100% discount) is settled at once.
create or replace function private.issue_invoice(p_restaurant uuid, p jsonb, p_actor uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_invoice uuid;
  v_start date := (p ->> 'period_start')::date;
  v_end date := (p ->> 'period_end')::date;
  v_subtotal numeric(10, 2);
  v_discount numeric(10, 2) := coalesce((p ->> 'discount')::numeric, 0);
  v_tax_rate numeric(5, 4);
  v_tax numeric(10, 2);
  v_no bigint;
begin
  select * into s from public.subscriptions where restaurant_id = p_restaurant;
  if not found then
    perform private.billing_error('SUBSCRIPTION_NOT_FOUND');
  end if;
  if jsonb_typeof(p -> 'items') is distinct from 'array' or jsonb_array_length(p -> 'items') = 0 then
    perform private.billing_error('ITEMS_REQUIRED');
  end if;
  if (v_start is null) <> (v_end is null) or v_end < v_start then
    perform private.billing_error('INVALID_PERIOD');
  end if;
  select coalesce((value #>> '{}')::numeric, 0) into v_tax_rate
  from public.platform_settings where key = 'tax_rate';
  v_tax_rate := coalesce(v_tax_rate, 0);

  insert into public.invoices (restaurant_id, subscription_id, status, period_start, period_end, due_date,
                               currency, created_by)
  values (p_restaurant, s.id, 'draft', v_start, v_end,
          coalesce((p ->> 'due_date')::date, current_date + 7), s.currency, p_actor)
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
  v_no := private.next_number('invoice', null, 1001);

  update public.invoices set
    status = 'issued',
    invoice_no = v_no,
    issue_date = current_date,
    issued_at = now(),
    subtotal = v_subtotal,
    discount = v_discount,
    tax_rate = v_tax_rate,
    tax_amount = v_tax,
    total = v_subtotal - v_discount + v_tax
  where id = v_invoice;

  if v_subtotal - v_discount + v_tax = 0 then
    perform private.refresh_invoice_status(v_invoice);
    perform private.apply_paid_invoice(v_invoice, 'free_period', jsonb_build_object('invoice_no', v_no));
  end if;
  return v_invoice;
end
$$;

create or replace function public.admin_issue_invoice(p_restaurant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return private.issue_invoice(p_restaurant, p, (select auth.uid()));
end
$$;

-- An invoice for one period, from the subscription's own terms: the period's price (monthly or
-- yearly), its discount while it lasts, and the setup fee while it was never invoiced (or as asked).
create or replace function private.issue_period_invoice(
  p_subscription uuid, p_period_start date, p_include_setup boolean, p_due date, p_actor uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_price numeric(10, 2);
  v_end date;
  v_items jsonb;
begin
  select * into s from public.subscriptions where id = p_subscription for update;
  if not found then
    perform private.billing_error('SUBSCRIPTION_NOT_FOUND');
  end if;
  if s.status = 'cancelled' then
    perform private.billing_error('SUBSCRIPTION_CANCELLED');
  end if;
  if s.billing_cycle = 'yearly' and s.yearly_price is null then
    perform private.billing_error('YEARLY_PRICE_MISSING');
  end if;
  if exists (select 1 from public.invoices i
             where i.subscription_id = s.id and i.period_start = p_period_start and i.status <> 'void') then
    perform private.billing_error('INVOICE_EXISTS', jsonb_build_object('period_start', p_period_start));
  end if;

  v_price := case when s.billing_cycle = 'yearly' then s.yearly_price else s.monthly_price end;
  v_end := (p_period_start
            + case when s.billing_cycle = 'yearly' then interval '1 year' else interval '1 month' end)::date - 1;
  v_items := jsonb_build_array(jsonb_build_object(
    'kind', 'subscription',
    'description', case when s.billing_cycle = 'yearly'
                        then '{"ar": "اشتراك سنوي", "he": "מנוי שנתי", "en": "Yearly subscription"}'::jsonb
                        else '{"ar": "اشتراك شهري", "he": "מנוי חודשי", "en": "Monthly subscription"}'::jsonb end,
    'unit_amount', v_price));
  if s.setup_fee > 0 and coalesce(p_include_setup, not exists (
       select 1 from public.invoices i join public.invoice_items it on it.invoice_id = i.id
       where i.subscription_id = s.id and i.status <> 'void' and it.kind = 'setup_fee')) then
    v_items := jsonb_build_array(jsonb_build_object(
      'kind', 'setup_fee',
      'description', '{"ar": "رسوم الإنشاء", "he": "דמי הקמה", "en": "Setup fee"}'::jsonb,
      'unit_amount', s.setup_fee)) || v_items;
  end if;

  return private.issue_invoice(s.restaurant_id, jsonb_build_object(
    'period_start', p_period_start,
    'period_end', v_end,
    'due_date', coalesce(p_due, greatest(current_date, p_period_start)),
    'discount', private.period_discount(s, v_price, p_period_start),
    'items', v_items), p_actor);
end
$$;

-- p: {include_setup_fee?, period_start?, due_date?}; by default the next unpaid period, due on its
-- first day (today when that day has passed).
create or replace function public.admin_issue_period_invoice(p_restaurant uuid, p jsonb default '{}'::jsonb)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_errors jsonb := '[]'::jsonb;
  v_start date;
  v_due date;
begin
  perform private.require_admin();
  select * into s from public.subscriptions where restaurant_id = p_restaurant;
  if not found then
    perform private.billing_error('SUBSCRIPTION_NOT_FOUND');
  end if;
  p := coalesce(p, '{}'::jsonb);
  if nullif(p ->> 'period_start', '') is not null then
    v_start := private.try_date(p ->> 'period_start');
    if v_start is null or v_start not between current_date - 400 and current_date + 400 then
      v_errors := private.field_error(v_errors, 'period_start', 'INVALID_DATE');
    end if;
  end if;
  if nullif(p ->> 'due_date', '') is not null then
    v_due := private.try_date(p ->> 'due_date');
    if v_due is null or v_due not between current_date - 400 and current_date + 400 then
      v_errors := private.field_error(v_errors, 'due_date', 'INVALID_DATE');
    end if;
  end if;
  perform private.raise_if_errors(v_errors);
  return private.issue_period_invoice(s.id, coalesce(v_start, private.next_period_start(s, current_date)),
                                      private.try_bool(p -> 'include_setup_fee'), v_due, (select auth.uid()));
end
$$;

-- Renewal invoices 7 days before the due day (the day after the paid time or the trial), so the
-- reminder can name the amount; a restaurant already behind without one gets it too (the job may
-- not have run). One per period: a voided one is not issued again.
create or replace function private.issue_renewal_invoices(p_as_of date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_start date;
  v_count int := 0;
begin
  for s in
    select * from public.subscriptions
    where status in ('trial', 'active', 'payment_overdue', 'grace_period')
    order by id
  loop
    v_start := private.next_period_start(s, p_as_of);
    if v_start <= p_as_of + 7
       and not (s.billing_cycle = 'yearly' and s.yearly_price is null)
       and not exists (select 1 from public.invoices i where i.subscription_id = s.id and i.period_start = v_start) then
      perform private.issue_period_invoice(s.id, v_start, null, greatest(v_start, p_as_of), null);
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end
$$;

------------------------------------------------------------------------------
-- Payments: proofs in a private bucket; a reversal takes back the paid time
------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('billing', 'billing', false, 5242880, array['image/webp', 'application/pdf'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- <restaurant_id>/payments/<random name>.webp|pdf, the shape the server writes.
create or replace function private.is_payment_proof_path(p_restaurant uuid, p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_path ~ ('^' || p_restaurant::text || '/payments/[a-z0-9-]{8,80}\.(webp|pdf)$'), false)
$$;

create policy resto_billing_select on storage.objects for select to authenticated
  using (bucket_id = 'billing' and (select private.is_platform_admin()));
create policy resto_billing_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'billing' and (select private.is_platform_admin())
              and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/payments/[a-z0-9-]{8,80}\.(webp|pdf)$');
-- a proof that belongs to a payment is evidence and stays; an upload whose payment failed may go
create policy resto_billing_delete on storage.objects for delete to authenticated
  using (bucket_id = 'billing' and (select private.is_platform_admin())
         and not exists (select 1 from public.payments pm where pm.proof_path = name));

create or replace function public.admin_record_payment(
  p_invoice uuid, p_amount numeric, p_method text, p_paid_at timestamptz default now(),
  p_reference text default null, p_note text default null, p_proof_path text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoices%rowtype;
  v_payment uuid;
  v_outstanding numeric;
  v_reference text := nullif(btrim(coalesce(p_reference, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_data jsonb;
begin
  perform private.require_admin();
  select * into i from public.invoices where id = p_invoice for update;
  if not found or i.status not in ('issued', 'partially_paid') then
    perform private.billing_error('INVOICE_NOT_PAYABLE');
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    perform private.billing_error('INVALID_AMOUNT');
  end if;
  if p_method is null or p_method not in ('cash', 'bank_transfer', 'card', 'other') then
    perform private.billing_error('INVALID_METHOD');
  end if;
  if p_paid_at is null or p_paid_at > now() + interval '1 day' or p_paid_at < now() - interval '400 days' then
    perform private.billing_error('INVALID_DATE');
  end if;
  if length(v_reference) > 120 or length(v_note) > 500 then
    perform private.billing_error('TEXT_TOO_LONG');
  end if;
  if p_proof_path is not null and not private.is_payment_proof_path(i.restaurant_id, p_proof_path) then
    perform private.billing_error('INVALID_PROOF');
  end if;
  v_outstanding := i.total - private.invoice_paid(i.id);
  if p_amount > v_outstanding then
    perform private.billing_error('OVERPAYMENT', jsonb_build_object('outstanding', v_outstanding));
  end if;

  insert into public.payments (restaurant_id, invoice_id, kind, amount, currency, method, paid_at,
                               reference, note, proof_path, recorded_by)
  values (i.restaurant_id, i.id, 'payment', p_amount, i.currency, p_method, p_paid_at,
          v_reference, v_note, p_proof_path, (select auth.uid()))
  returning id into v_payment;

  v_data := jsonb_build_object('invoice_no', i.invoice_no, 'payment_id', v_payment, 'amount', p_amount,
                               'method', p_method, 'outstanding', v_outstanding - p_amount);
  if private.refresh_invoice_status(i.id) = 'paid' then
    -- a fully paid invoice for a period extends the paid time and brings the restaurant back
    perform private.apply_paid_invoice(i.id, 'payment_received', v_data);
  else
    insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                       actor_kind, actor_id, data)
    select i.restaurant_id, s.id, 'payment_partial', s.status, s.status, current_date, 'user', (select auth.uid()), v_data
    from public.subscriptions s where s.id = i.subscription_id;
  end if;
  return v_payment;
end
$$;

-- Corrections never edit the ledger: a negative row points at the original. When the invoice is
-- no longer paid, the paid time goes back to the latest invoice that still is, and the state
-- follows: active, back to the trial, behind on payments, or never paid.
create or replace function public.admin_reverse_payment(p_payment uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  pmt public.payments%rowtype;
  i public.invoices%rowtype;
  s public.subscriptions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_reversal uuid;
  v_start date;
  v_end date;
  v_to text;
  v_data jsonb;
begin
  perform private.require_admin();
  if v_reason = '' then
    perform private.billing_error('REASON_REQUIRED');
  end if;
  if length(v_reason) > 500 then
    perform private.billing_error('TEXT_TOO_LONG');
  end if;
  select * into pmt from public.payments where id = p_payment;
  if not found or pmt.kind <> 'payment' then
    perform private.billing_error('PAYMENT_NOT_REVERSIBLE');
  end if;
  select * into i from public.invoices where id = pmt.invoice_id for update;
  if exists (select 1 from public.payments r where r.reverses_payment_id = pmt.id) then
    perform private.billing_error('PAYMENT_NOT_REVERSIBLE');
  end if;

  insert into public.payments (restaurant_id, invoice_id, kind, amount, currency, method, paid_at,
                               reverses_payment_id, note, recorded_by)
  values (pmt.restaurant_id, pmt.invoice_id, 'reversal', -pmt.amount, pmt.currency, pmt.method, now(),
          pmt.id, v_reason, (select auth.uid()))
  returning id into v_reversal;
  perform private.refresh_invoice_status(i.id);

  select * into s from public.subscriptions where id = i.subscription_id for update;
  v_to := s.status;
  v_data := jsonb_build_object('payment_id', pmt.id, 'amount', pmt.amount, 'reason', v_reason,
                               'invoice_no', i.invoice_no);
  if i.status = 'paid' and i.period_end is not null then
    select x.period_start, x.period_end into v_start, v_end
    from public.invoices x
    where x.subscription_id = s.id and x.status = 'paid' and x.period_start is not null and x.period_end is not null
    order by x.period_end desc
    limit 1;
    v_data := v_data || jsonb_build_object('period_end', v_end);
    v_to := private.settle_subscription(s.id, v_start, v_end, 'payment_reversed', v_data);
  end if;
  if v_to is not distinct from s.status then
    insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                       actor_kind, actor_id, data)
    values (s.restaurant_id, s.id, 'payment_reversed', s.status, s.status, current_date, 'user', (select auth.uid()),
            v_data);
  end if;
  return v_reversal;
end
$$;

------------------------------------------------------------------------------
-- The official tax document of an invoice
------------------------------------------------------------------------------

-- In the MVP the official tax invoice is issued by hand in a certified invoicing service, and its
-- number (with the Tax Authority's allocation number when one was required) is recorded on our
-- invoice; in Phase 2 the provider's API fills the same columns. p: {external_doc_id,
-- allocation_number}; an empty value clears it. The issued invoice stays frozen otherwise
-- (private.freeze_issued_invoice lets these two columns change), and every change is a billing
-- event with the values before.
create or replace function public.admin_set_invoice_document(p_invoice uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  i public.invoices%rowtype;
  v_doc text := nullif(btrim(coalesce(p ->> 'external_doc_id', '')), '');
  v_allocation text := nullif(btrim(coalesce(p ->> 'allocation_number', '')), '');
  v_errors jsonb := '[]'::jsonb;
begin
  perform private.require_admin();
  select * into i from public.invoices where id = p_invoice for update;
  if not found or i.status = 'draft' then
    perform private.validation_error('NOT_FOUND');
  end if;
  if v_doc is not null and v_doc !~ '^[A-Za-z0-9][A-Za-z0-9/._-]{0,39}$' then
    v_errors := private.field_error(v_errors, 'external_doc_id', 'INVALID_DOCUMENT_NUMBER');
  elsif v_doc is not null and exists (select 1 from public.invoices x where x.external_doc_id = v_doc and x.id <> i.id) then
    v_errors := private.field_error(v_errors, 'external_doc_id', 'DOCUMENT_NUMBER_TAKEN');
  elsif v_doc is null and v_allocation is not null then
    v_errors := private.field_error(v_errors, 'external_doc_id', 'REQUIRED');
  end if;
  if v_allocation is not null and v_allocation !~ '^[0-9]{1,20}$' then
    v_errors := private.field_error(v_errors, 'allocation_number', 'INVALID_ALLOCATION_NUMBER');
  end if;
  perform private.raise_if_errors(v_errors);

  if i.external_doc_id is not distinct from v_doc and i.allocation_number is not distinct from v_allocation then
    return;
  end if;
  update public.invoices set external_doc_id = v_doc, allocation_number = v_allocation where id = i.id;
  insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                     actor_kind, actor_id, data)
  select i.restaurant_id, s.id, 'tax_document', s.status, s.status, current_date, 'user', (select auth.uid()),
         jsonb_build_object('invoice_no', i.invoice_no, 'external_doc_id', v_doc, 'allocation_number', v_allocation,
                            'before', jsonb_build_object('external_doc_id', i.external_doc_id,
                                                         'allocation_number', i.allocation_number))
  from public.subscriptions s where s.id = i.subscription_id;
end
$$;

------------------------------------------------------------------------------
-- Plans and each subscription's terms
------------------------------------------------------------------------------

create or replace function public.admin_plans_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', sp.id, 'code', sp.code::text, 'name', sp.name, 'currency', sp.currency,
             'setup_fee', sp.setup_fee, 'monthly_price', sp.monthly_price, 'yearly_price', sp.yearly_price,
             'trial_days', sp.trial_days, 'overdue_days', sp.overdue_days, 'grace_days', sp.grace_days,
             'ai_monthly_limit_usd', sp.ai_monthly_limit_usd, 'is_public', sp.is_public, 'is_active', sp.is_active,
             'subscriptions', (select count(*) from public.subscriptions s
                               where s.plan_id = sp.id and s.status <> 'cancelled'))
           order by sp.is_active desc, sp.monthly_price, sp.code)
    from public.subscription_plans sp), '[]'::jsonb);
end
$$;

-- Creates (no id) or updates a plan. A plan's prices are copied into a subscription when a
-- restaurant subscribes; changing them later leaves existing subscriptions as they are
-- (admin_update_subscription applies them to one restaurant when the admin decides to).
create or replace function public.admin_save_plan(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := private.try_uuid(p ->> 'id');
  v_code text := lower(btrim(coalesce(p ->> 'code', '')));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_setup numeric := private.try_price(p -> 'setup_fee');
  v_monthly numeric := private.try_price(p -> 'monthly_price');
  v_yearly numeric := private.try_price(p -> 'yearly_price');
  v_trial int := private.try_int(p -> 'trial_days');
  v_overdue int := private.try_int(p -> 'overdue_days');
  v_grace int := private.try_int(p -> 'grace_days');
  v_ai numeric := private.try_price(p -> 'ai_monthly_limit_usd');
  v_errors jsonb := '[]'::jsonb;
begin
  perform private.require_admin();
  if p ? 'id' and (v_id is null or not exists (select 1 from public.subscription_plans where id = v_id)) then
    perform private.billing_error('PLAN_NOT_FOUND');
  end if;
  if v_id is null then
    if not private.is_slug(v_code) or length(v_code) > 30 then
      v_errors := private.field_error(v_errors, 'code', 'INVALID_SLUG');
    elsif exists (select 1 from public.subscription_plans where code = v_code::extensions.citext) then
      v_errors := private.field_error(v_errors, 'code', 'PLAN_CODE_TAKEN');
    end if;
  end if;
  if private.text_problem(v_name, 'ar', true, 80) is not null then
    v_errors := private.field_error(v_errors, 'name', private.text_problem(v_name, 'ar', true, 80));
  end if;
  if v_setup is null then v_errors := private.field_error(v_errors, 'setup_fee', 'INVALID_PRICE'); end if;
  if v_monthly is null then v_errors := private.field_error(v_errors, 'monthly_price', 'INVALID_PRICE'); end if;
  if nullif(p ->> 'yearly_price', '') is not null and v_yearly is null then
    v_errors := private.field_error(v_errors, 'yearly_price', 'INVALID_PRICE');
  end if;
  if v_trial is null or v_trial not between 0 and 90 then
    v_errors := private.field_error(v_errors, 'trial_days', 'INVALID_NUMBER');
  end if;
  if v_overdue is null or v_overdue not between 0 and 30 then
    v_errors := private.field_error(v_errors, 'overdue_days', 'INVALID_NUMBER');
  end if;
  if v_grace is null or v_grace not between 0 and 60 then
    v_errors := private.field_error(v_errors, 'grace_days', 'INVALID_NUMBER');
  end if;
  if v_ai is null then v_errors := private.field_error(v_errors, 'ai_monthly_limit_usd', 'INVALID_PRICE'); end if;
  perform private.raise_if_errors(v_errors);

  if v_id is null then
    insert into public.subscription_plans (code, name, setup_fee, monthly_price, yearly_price, trial_days,
                                           overdue_days, grace_days, ai_monthly_limit_usd, is_public, is_active)
    values (v_code, v_name, v_setup, v_monthly, v_yearly, v_trial, v_overdue, v_grace, v_ai,
            coalesce(private.try_bool(p -> 'is_public'), false), coalesce(private.try_bool(p -> 'is_active'), true))
    returning id into v_id;
  else
    update public.subscription_plans set
      name = v_name, setup_fee = v_setup, monthly_price = v_monthly, yearly_price = v_yearly,
      trial_days = v_trial, overdue_days = v_overdue, grace_days = v_grace, ai_monthly_limit_usd = v_ai,
      is_public = coalesce(private.try_bool(p -> 'is_public'), is_public),
      is_active = coalesce(private.try_bool(p -> 'is_active'), is_active)
    where id = v_id;
  end if;
  return v_id;
end
$$;

-- A subscription's own terms. Only the keys present change: plan_code (with apply_plan_prices
-- to copy that plan's prices and delays), billing_cycle, setup_fee, monthly_price, yearly_price,
-- discount_percent, discount_amount, discount_ends_on, overdue_days, grace_days. The change is a
-- billing event with the values before and after; new delays apply to the current state at once.
create or replace function public.admin_update_subscription(p_restaurant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  n public.subscriptions%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_errors jsonb := '[]'::jsonb;
  v_before jsonb;
  v_after jsonb;
  v_keys text[] := array['plan_id', 'billing_cycle', 'setup_fee', 'monthly_price', 'yearly_price', 'discount_percent',
                         'discount_amount', 'discount_ends_on', 'overdue_days', 'grace_days'];
begin
  perform private.require_admin();
  select * into s from public.subscriptions where restaurant_id = p_restaurant for update;
  if not found then
    perform private.billing_error('SUBSCRIPTION_NOT_FOUND');
  end if;
  if s.status = 'cancelled' then
    perform private.billing_error('SUBSCRIPTION_CANCELLED');
  end if;
  n := s;

  if p ? 'plan_code' then
    select * into v_plan from public.subscription_plans
    where code = lower(coalesce(p ->> 'plan_code', ''))::extensions.citext;
    if not found or (not v_plan.is_active and v_plan.id <> s.plan_id) then
      v_errors := private.field_error(v_errors, 'plan_code', 'PLAN_NOT_FOUND');
    else
      n.plan_id := v_plan.id;
      if coalesce(private.try_bool(p -> 'apply_plan_prices'), false) then
        n.setup_fee := v_plan.setup_fee;
        n.monthly_price := v_plan.monthly_price;
        n.yearly_price := v_plan.yearly_price;
        n.overdue_days := v_plan.overdue_days;
        n.grace_days := v_plan.grace_days;
      end if;
    end if;
  end if;
  if p ? 'billing_cycle' then
    if coalesce(p ->> 'billing_cycle', '') not in ('monthly', 'yearly') then
      v_errors := private.field_error(v_errors, 'billing_cycle', 'INVALID_OPTION');
    else
      n.billing_cycle := p ->> 'billing_cycle';
    end if;
  end if;
  if p ? 'setup_fee' then
    n.setup_fee := private.try_price(p -> 'setup_fee');
    if n.setup_fee is null then v_errors := private.field_error(v_errors, 'setup_fee', 'INVALID_PRICE'); end if;
  end if;
  if p ? 'monthly_price' then
    n.monthly_price := private.try_price(p -> 'monthly_price');
    if n.monthly_price is null then v_errors := private.field_error(v_errors, 'monthly_price', 'INVALID_PRICE'); end if;
  end if;
  if p ? 'yearly_price' then
    n.yearly_price := private.try_price(p -> 'yearly_price');
    if nullif(p ->> 'yearly_price', '') is not null and n.yearly_price is null then
      v_errors := private.field_error(v_errors, 'yearly_price', 'INVALID_PRICE');
    end if;
  end if;
  if p ? 'discount_percent' then
    n.discount_percent := case when nullif(p ->> 'discount_percent', '') is null then 0
                               else private.try_numeric(p ->> 'discount_percent') end;
    if n.discount_percent is null or not (n.discount_percent between 0 and 100)
       or n.discount_percent <> round(n.discount_percent, 2) then
      v_errors := private.field_error(v_errors, 'discount_percent', 'INVALID_DISCOUNT');
      n.discount_percent := 0;
    end if;
  end if;
  if p ? 'discount_amount' then
    n.discount_amount := case when nullif(p ->> 'discount_amount', '') is null then 0
                              else private.try_price(p -> 'discount_amount') end;
    if n.discount_amount is null then
      v_errors := private.field_error(v_errors, 'discount_amount', 'INVALID_DISCOUNT');
      n.discount_amount := 0;
    end if;
  end if;
  if n.discount_percent > 0 and n.discount_amount > 0 then
    v_errors := private.field_error(v_errors, 'discount_amount', 'ONE_DISCOUNT_ONLY');
  end if;
  if p ? 'discount_ends_on' then
    n.discount_ends_on := private.try_date(nullif(p ->> 'discount_ends_on', ''));
    if nullif(p ->> 'discount_ends_on', '') is not null and n.discount_ends_on is null then
      v_errors := private.field_error(v_errors, 'discount_ends_on', 'INVALID_DATE');
    end if;
  end if;
  if p ? 'overdue_days' then
    n.overdue_days := private.try_int(p -> 'overdue_days');
    if n.overdue_days is null or n.overdue_days not between 0 and 30 then
      v_errors := private.field_error(v_errors, 'overdue_days', 'INVALID_NUMBER');
    end if;
  end if;
  if p ? 'grace_days' then
    n.grace_days := private.try_int(p -> 'grace_days');
    if n.grace_days is null or n.grace_days not between 0 and 60 then
      v_errors := private.field_error(v_errors, 'grace_days', 'INVALID_NUMBER');
    end if;
  end if;
  if n.billing_cycle = 'yearly' and n.yearly_price is null and not (v_errors @> '[{"field": "yearly_price"}]') then
    v_errors := private.field_error(v_errors, 'yearly_price', 'YEARLY_PRICE_MISSING');
  end if;
  perform private.raise_if_errors(v_errors);

  select jsonb_object_agg(k, to_jsonb(s) -> k), jsonb_object_agg(k, to_jsonb(n) -> k) into v_before, v_after
  from unnest(v_keys) k
  where (to_jsonb(s) -> k) is distinct from (to_jsonb(n) -> k);
  if v_after is null then
    return;
  end if;
  update public.subscriptions set
    plan_id = n.plan_id, billing_cycle = n.billing_cycle, setup_fee = n.setup_fee, monthly_price = n.monthly_price,
    yearly_price = n.yearly_price, discount_percent = n.discount_percent, discount_amount = n.discount_amount,
    discount_ends_on = n.discount_ends_on, overdue_days = n.overdue_days, grace_days = n.grace_days
  where id = s.id;
  insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                     actor_kind, actor_id, data)
  values (s.restaurant_id, s.id, 'terms_changed', s.status, s.status, current_date, 'user', (select auth.uid()),
          jsonb_build_object('before', v_before, 'after', v_after));
  if s.status in ('payment_overdue', 'grace_period', 'suspended') then
    perform private.settle_subscription(s.id, s.current_period_start, s.current_period_end, null);
  end if;
end
$$;

------------------------------------------------------------------------------
-- Billing settings: tax rate, payment instructions shown to owners, the admins' billing address
------------------------------------------------------------------------------

create or replace function public.admin_get_billing_settings() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'tax_rate', coalesce((select private.try_numeric(value #>> '{}') from public.platform_settings
                          where key = 'tax_rate'), 0),
    'payment_instructions', coalesce((select value from public.platform_settings
                                      where key = 'payment_instructions' and jsonb_typeof(value) = 'object'),
                                     '{}'::jsonb),
    'admin_email', (select value #>> '{}' from public.platform_settings
                      where key = 'admin_email' and jsonb_typeof(value) = 'string'));
end
$$;

-- p: {tax_rate (0 to 0.5, e.g. 0.18), payment_instructions {ar, he, en} (up to 1000 each),
--     admin_email (empty: every platform admin)}
create or replace function public.admin_save_billing_settings(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tax numeric := private.try_numeric(p ->> 'tax_rate');
  v_text jsonb := private.clean_localized(p -> 'payment_instructions');
  v_email text := nullif(lower(btrim(coalesce(p ->> 'admin_email', ''))), '');
  v_errors jsonb := '[]'::jsonb;
begin
  perform private.require_admin();
  if v_tax is null or not (v_tax between 0 and 0.5) or v_tax <> round(v_tax, 4) then
    v_errors := private.field_error(v_errors, 'tax_rate', 'INVALID_NUMBER');
  end if;
  if private.text_problem(v_text, 'ar', false, 1000) is not null then
    v_errors := private.field_error(v_errors, 'payment_instructions', 'TEXT_TOO_LONG');
  end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    v_errors := private.field_error(v_errors, 'admin_email', 'INVALID_EMAIL');
  end if;
  perform private.raise_if_errors(v_errors);
  insert into public.platform_settings (key, value, updated_by)
  values ('tax_rate', to_jsonb(v_tax), (select auth.uid())),
         ('payment_instructions', v_text, (select auth.uid())),
         ('admin_email', coalesce(to_jsonb(v_email), 'null'::jsonb), (select auth.uid()))
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
end
$$;

------------------------------------------------------------------------------
-- Billing emails: queued here (notification_logs), sent by the server (GET /api/cron/notifications)
------------------------------------------------------------------------------

-- What an email about a restaurant's subscription can say, as of now.
create or replace function private.billing_mail_payload(p_restaurant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'restaurant', jsonb_build_object('id', r.id, 'name', r.name, 'slug', r.slug::text,
                                     'default_locale', r.default_locale),
    'status', s.status,
    'currency', s.currency,
    'plan_name', sp.name,
    'period_end', s.current_period_end,
    'trial_ends_on', s.trial_ends_on,
    'overdue_since', s.overdue_since,
    'grace_starts_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days end,
    'suspends_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days + s.grace_days end,
    'invoice', (
      select jsonb_build_object('invoice_no', i.invoice_no, 'total', i.total,
                                'outstanding', i.total - private.invoice_paid(i.id), 'due_date', i.due_date,
                                'period_start', i.period_start, 'period_end', i.period_end)
      from public.invoices i
      where i.subscription_id = s.id and i.status in ('issued', 'partially_paid')
      order by i.due_date nulls last, i.invoice_no
      limit 1),
    'instructions', coalesce((select value from public.platform_settings
                              where key = 'payment_instructions' and jsonb_typeof(value) = 'object'), '{}'::jsonb))
  from public.restaurants r
  join public.subscriptions s on s.restaurant_id = r.id
  join public.subscription_plans sp on sp.id = s.plan_id
  where r.id = p_restaurant
$$;

-- The platform team: the alerts address when one is set, otherwise every platform admin (each
-- in their own language).
create or replace function private.admin_recipients() returns table (email text, locale text, audience text)
language sql stable security definer set search_path = '' as $$
  select lower(st.value #>> '{}'), 'ar', 'admin'
  from public.platform_settings st
  where st.key = 'admin_email' and jsonb_typeof(st.value) = 'string'
  union all
  select lower(u.email)::text, p.locale, 'admin'
  from public.platform_admins pa
  join public.profiles p on p.id = pa.user_id
  join auth.users u on u.id = pa.user_id
  where pa.role = 'admin' and pa.revoked_at is null and coalesce(u.email, '') <> ''
    and not exists (select 1 from public.platform_settings st
                    where st.key = 'admin_email' and jsonb_typeof(st.value) = 'string')
$$;

-- The restaurant's owners, each in their own language, and, when asked, the platform team.
create or replace function private.billing_recipients(p_restaurant uuid, p_with_admin boolean)
returns table (email text, locale text, audience text)
language sql stable security definer set search_path = '' as $$
  select lower(u.email)::text, min(p.locale), 'owner'
  from public.restaurant_users ru
  join public.profiles p on p.id = ru.user_id
  join auth.users u on u.id = ru.user_id
  where ru.restaurant_id = p_restaurant and ru.role = 'owner' and ru.status = 'active'
    and coalesce(u.email, '') <> ''
  group by lower(u.email)
  union all
  select a.email, a.locale, a.audience from private.admin_recipients() a where p_with_admin
$$;

create or replace function private.queue_billing_email(p_restaurant uuid, p_template text, p_with_admin boolean,
                                                       p_dedup text, p_extra jsonb default '{}'::jsonb)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_payload jsonb := coalesce(private.billing_mail_payload(p_restaurant), '{}'::jsonb) || coalesce(p_extra, '{}'::jsonb);
  v_count int;
begin
  insert into public.notification_logs (restaurant_id, channel, template, recipient, locale, payload, dedup_key)
  select p_restaurant, 'email', p_template, rcp.email, rcp.locale,
         v_payload || jsonb_build_object('audience', rcp.audience),
         p_dedup || ':' || rcp.email
  from private.billing_recipients(p_restaurant, p_with_admin) rcp
  on conflict (dedup_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- Billing events people must hear about become emails: owners always; the admins for the steps
-- towards suspension, a restaurant coming back, a reversed payment and a cancellation.
create or replace function private.notify_billing_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_template text;
begin
  v_template := case
    when new.event like 'became\_%' then
      case new.to_status when 'payment_overdue' then 'payment_due' when 'grace_period' then 'grace_started'
                         when 'suspended' then 'suspended' end
    when new.event = 'payment_received' then
      case when new.to_status = 'active' and new.from_status in ('payment_overdue', 'grace_period', 'suspended')
           then 'reactivated' else 'payment_received' end
    when new.event in ('payment_partial', 'period_extended') then 'payment_received'
    when new.event in ('payment_reversed', 'trial_started', 'cancelled') then new.event
  end;
  if v_template is not null then
    perform private.queue_billing_email(
      new.restaurant_id, v_template,
      v_template in ('payment_due', 'grace_started', 'suspended', 'reactivated', 'payment_reversed', 'cancelled'),
      v_template || ':' || new.id,
      jsonb_build_object('event', jsonb_build_object('name', new.event, 'from_status', new.from_status,
                                                     'to_status', new.to_status, 'data', new.data)));
  end if;
  return null;
end
$$;

create trigger notify_billing_event after insert on public.billing_events
  for each row execute function private.notify_billing_event();

-- 7 days before the due day (the day after the paid time or the trial): once per period, even if
-- the job ran late.
create or replace function private.queue_renewal_reminders(p_as_of date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  s public.subscriptions%rowtype;
  v_count int := 0;
begin
  for s in
    select * from public.subscriptions
    where (status = 'active' and current_period_end + 1 between p_as_of and p_as_of + 7)
       or (status = 'trial' and trial_ends_on + 1 between p_as_of and p_as_of + 7)
    order by id
  loop
    v_count := v_count + private.queue_billing_email(
      s.restaurant_id,
      case when s.status = 'trial' then 'trial_ending' else 'renewal_reminder' end,
      false,
      'reminder:' || s.id || ':' || coalesce(s.current_period_end, s.trial_ends_on));
  end loop;
  return v_count;
end
$$;

-- The daily job (Supabase Cron): renewal invoices, then the state steps, then the reminders.
create or replace function private.billing_daily(p_as_of date default current_date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_invoices int := private.issue_renewal_invoices(p_as_of);
  v_steps int := private.subscriptions_tick(p_as_of);
  v_reminders int := private.queue_renewal_reminders(p_as_of);
begin
  return jsonb_build_object('invoices', v_invoices, 'transitions', v_steps, 'reminders', v_reminders);
end
$$;

-- Every scheduled job of the platform in one place (Supabase Cron / pg_cron, times in UTC).
-- cron.schedule replaces a job of the same name, so this may run again at any time: the
-- migrations run it, and a project whose Cron was enabled after its migrations had run (no job
-- was scheduled then) runs `select private.schedule_jobs();` once from the SQL editor
-- (docs/setup.md). Returns how many jobs are scheduled: 0 where pg_cron is not installed.
create or replace function private.schedule_jobs() returns int
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return 0;
  end if;
  perform cron.schedule('auto-cancel-unconfirmed-orders', '*/10 * * * *',
                        $job$select private.auto_cancel_orders()$job$);
  perform cron.schedule('subscriptions-daily-tick', '5 1 * * *',
                        $job$select private.billing_daily(current_date)$job$);
  perform cron.schedule('rate-limit-cleanup', '17 * * * *',
                        $job$delete from private.rate_limits where window_start < now() - interval '1 day'$job$);
  perform cron.schedule('analytics-events-retention', '23 3 * * *',
                        $job$select private.purge_analytics_events()$job$);
  return 4;
end
$$;

revoke all on function private.schedule_jobs() from public;

do $$
begin
  perform private.schedule_jobs();
end
$$;

-- The sender takes a batch: queued emails whose time has come, and emails stuck in "sending" for
-- 15 minutes (a sender that stopped half-way). Emails queued 3 days ago and never sent are no
-- longer news and are dropped. Service role only.
create or replace function public.notifications_claim(p_limit int default 20) returns setof public.notification_logs
language plpgsql security definer set search_path = '' as $$
begin
  update public.notification_logs set status = 'cancelled', error = 'expired'
  where status in ('queued', 'sending') and created_at < now() - interval '3 days';
  return query
  update public.notification_logs n set
    status = 'sending',
    attempts = n.attempts + 1,
    next_attempt_at = now() + interval '15 minutes'
  where n.id in (
    select x.id from public.notification_logs x
    where x.channel = 'email' and x.status in ('queued', 'sending') and x.next_attempt_at <= now()
    order by x.next_attempt_at, x.created_at
    limit least(greatest(coalesce(p_limit, 20), 1), 100)
    for update skip locked)
  returning n.*;
end
$$;

-- After sending: sent, or back in the queue (after 5, 20, 45, 80 minutes), failed after 5 tries
-- or at once when trying again cannot help (p_final: a refused address, a wrong sender).
create or replace function public.notifications_finish(p_id uuid, p_ok boolean, p_provider_id text default null,
                                                       p_error text default null, p_final boolean default false)
returns void
language sql security definer set search_path = '' as $$
  update public.notification_logs set
    status = case when p_ok then 'sent' when p_final or attempts >= 5 then 'failed' else 'queued' end,
    sent_at = case when p_ok then now() end,
    provider_message_id = coalesce(left(p_provider_id, 200), provider_message_id),
    error = case when p_ok then null else left(coalesce(p_error, 'unknown'), 500) end,
    next_attempt_at = case when p_ok then next_attempt_at
                           else now() + make_interval(mins => 5 * attempts * attempts) end
  where id = p_id and status = 'sending'
$$;

------------------------------------------------------------------------------
-- The admin's billing page of a restaurant, finance report and expenses
------------------------------------------------------------------------------

create or replace function public.admin_get_billing(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return (
    select jsonb_build_object(
      'restaurant', jsonb_build_object('id', r.id, 'slug', r.slug::text, 'name', r.name,
                                       'default_locale', r.default_locale, 'archived_at', r.archived_at),
      'public_mode', private.restaurant_public_mode(r.id),
      'subscription', jsonb_build_object(
        'id', s.id, 'status', s.status, 'plan_code', sp.code::text, 'plan_name', sp.name,
        'billing_cycle', s.billing_cycle, 'currency', s.currency, 'setup_fee', s.setup_fee,
        'monthly_price', s.monthly_price, 'yearly_price', s.yearly_price,
        'discount_percent', s.discount_percent, 'discount_amount', s.discount_amount,
        'discount_ends_on', s.discount_ends_on, 'trial_ends_on', s.trial_ends_on,
        'current_period_start', s.current_period_start, 'current_period_end', s.current_period_end,
        'overdue_since', s.overdue_since, 'overdue_days', s.overdue_days, 'grace_days', s.grace_days,
        'grace_starts_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days end,
        'suspends_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days + s.grace_days end,
        'next_period_start', private.next_period_start(s, current_date),
        'setup_fee_invoiced', exists (
          select 1 from public.invoices i join public.invoice_items it on it.invoice_id = i.id
          where i.subscription_id = s.id and i.status <> 'void' and it.kind = 'setup_fee'),
        'status_changed_at', s.status_changed_at),
      'plans', coalesce((select jsonb_agg(jsonb_build_object('code', x.code::text, 'name', x.name,
                                                              'monthly_price', x.monthly_price,
                                                              'is_active', x.is_active)
                                          order by x.monthly_price, x.code)
                         from public.subscription_plans x where x.is_active or x.id = s.plan_id), '[]'::jsonb),
      'invoices', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', i.id, 'invoice_no', i.invoice_no, 'status', i.status, 'currency', i.currency,
                 'subtotal', i.subtotal, 'discount', i.discount, 'tax_rate', i.tax_rate, 'tax_amount', i.tax_amount,
                 'total', i.total, 'paid', private.invoice_paid(i.id), 'issue_date', i.issue_date,
                 'due_date', i.due_date, 'period_start', i.period_start, 'period_end', i.period_end,
                 'void_reason', i.void_reason, 'by_system', i.created_by is null,
                 'external_doc_id', i.external_doc_id, 'allocation_number', i.allocation_number,
                 'items', (select coalesce(jsonb_agg(jsonb_build_object('kind', it.kind, 'description', it.description,
                                                                         'quantity', it.quantity, 'amount', it.amount)
                                                     order by it.kind <> 'setup_fee', it.id), '[]'::jsonb)
                           from public.invoice_items it where it.invoice_id = i.id))
               order by i.invoice_no desc nulls first, i.created_at desc)
        from public.invoices i where i.restaurant_id = r.id), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', pm.id, 'kind', pm.kind, 'amount', pm.amount, 'currency', pm.currency, 'method', pm.method,
                 'paid_at', pm.paid_at, 'reference', pm.reference, 'note', pm.note,
                 'has_proof', pm.proof_path is not null,
                 'invoice_no', (select i.invoice_no from public.invoices i where i.id = pm.invoice_id),
                 'reversed', exists (select 1 from public.payments x where x.reverses_payment_id = pm.id),
                 'recorded_by_name', (select p.full_name from public.profiles p where p.id = pm.recorded_by),
                 'created_at', pm.created_at)
               order by pm.created_at desc, pm.id)
        from public.payments pm where pm.restaurant_id = r.id), '[]'::jsonb),
      'events', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', be.id, 'event', be.event, 'from_status', be.from_status, 'to_status', be.to_status,
                 'as_of', be.as_of, 'created_at', be.created_at, 'actor_kind', be.actor_kind,
                 'actor_name', (select p.full_name from public.profiles p where p.id = be.actor_id),
                 'data', be.data)
               order by be.id desc)
        from (select * from public.billing_events x where x.restaurant_id = r.id
              order by x.id desc limit 50) be), '[]'::jsonb),
      'emails', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', n.id, 'template', n.template, 'recipient', n.recipient, 'status', n.status,
                 'attempts', n.attempts, 'created_at', n.created_at, 'sent_at', n.sent_at, 'error', n.error)
               order by n.created_at desc, n.id)
        from (select * from public.notification_logs x where x.restaurant_id = r.id
              order by x.created_at desc, x.id limit 30) n), '[]'::jsonb))
    from public.restaurants r
    join public.subscriptions s on s.restaurant_id = r.id
    join public.subscription_plans sp on sp.id = s.plan_id
    where r.id = p_restaurant);
end
$$;

-- The proof file of a payment (the server reads it with the admin's own session).
create or replace function public.admin_payment_proof(p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return (select jsonb_build_object('restaurant_id', pm.restaurant_id, 'path', pm.proof_path)
          from public.payments pm where pm.id = p_payment and pm.proof_path is not null);
end
$$;

-- Money received in the period (by payment date in p_time_zone, reversals subtracted), what is
-- still owed, subscriptions by state, renewals in the next 30 days, costs. Shekels only.
create or replace function public.admin_finance_report(p_from date, p_to date, p_time_zone text default 'Asia/Jerusalem')
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text := case when private.is_valid_timezone(p_time_zone) then p_time_zone else 'Asia/Jerusalem' end;
  v_start timestamptz;
  v_end timestamptz;
  v_today date := (now() at time zone v_tz)::date;
  v_tax numeric := coalesce((select private.try_numeric(value #>> '{}') from public.platform_settings
                             where key = 'tax_rate'), 0);
begin
  perform private.require_admin();
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    perform private.validation_error('INVALID_PERIOD', 'period');
  end if;
  v_start := p_from::timestamp at time zone v_tz;
  v_end := (p_to + 1)::timestamp at time zone v_tz;

  return jsonb_build_object(
    'from', p_from, 'to', p_to, 'today', v_today, 'currency', 'ILS',
    'revenue', (
      select jsonb_build_object(
               'net', coalesce(sum(pm.amount), 0),
               'payments', count(*) filter (where pm.kind = 'payment'),
               'reversed', coalesce(-sum(pm.amount) filter (where pm.kind = 'reversal'), 0),
               'restaurants', count(distinct pm.restaurant_id) filter (where pm.kind = 'payment'),
               'per_restaurant', coalesce(round(sum(pm.amount)
                                                / nullif(count(distinct pm.restaurant_id) filter (where pm.kind = 'payment'), 0),
                                                2), 0))
      from public.payments pm
      where pm.currency = 'ILS' and pm.paid_at >= v_start and pm.paid_at < v_end),
    'monthly', coalesce((
      select jsonb_agg(jsonb_build_object('month', m.month, 'net', m.net) order by m.month)
      from (select to_char(pm.paid_at at time zone v_tz, 'YYYY-MM') as month, sum(pm.amount) as net
            from public.payments pm
            where pm.currency = 'ILS' and pm.paid_at >= v_start and pm.paid_at < v_end
            group by 1) m), '[]'::jsonb),
    'receivables', (
      select jsonb_build_object(
               'invoices', count(*),
               'outstanding', coalesce(sum(i.total - private.invoice_paid(i.id)), 0),
               'overdue', coalesce(sum(i.total - private.invoice_paid(i.id)) filter (where i.due_date < v_today), 0))
      from public.invoices i
      where i.currency = 'ILS' and i.status in ('issued', 'partially_paid')),
    'subscriptions', (
      select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
      from (select s.status, count(*) as n from public.subscriptions s group by s.status) x),
    'renewals', (
      select jsonb_build_object(
               'count', count(*),
               'amount', coalesce(sum(round((x.price - private.period_discount(x.s, x.price, (x.s).current_period_end + 1))
                                            * (1 + v_tax), 2)), 0))
      from (select s, case when s.billing_cycle = 'yearly' then s.yearly_price else s.monthly_price end as price
            from public.subscriptions s
            where s.status = 'active' and s.currency = 'ILS'
              and s.current_period_end between v_today and v_today + 29) x),
    'expenses', (
      select jsonb_build_object(
               'total', coalesce(sum(e.amount), 0),
               'items', coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'month', to_char(e.month, 'YYYY-MM'),
                                                               'category', e.category, 'amount', e.amount, 'note', e.note)
                                           order by e.month desc, e.category, e.id), '[]'::jsonb))
      from public.platform_expenses e
      where e.currency = 'ILS' and e.month between date_trunc('month', p_from)::date and p_to),
    'ai_cost_usd', (
      select coalesce(sum(a.cost_usd), 0) from public.ai_usage a
      where a.created_at >= v_start and a.created_at < v_end));
end
$$;

-- p: {month: 'YYYY-MM', category (1 to 60 characters), amount, note? (up to 300)}
create or replace function public.admin_add_expense(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := case when coalesce(p ->> 'month', '') ~ '^\d{4}-\d{2}$'
                       then private.try_date((p ->> 'month') || '-01') end;
  v_category text := btrim(coalesce(p ->> 'category', ''));
  v_amount numeric := private.try_price(p -> 'amount');
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_errors jsonb := '[]'::jsonb;
  v_id uuid;
begin
  perform private.require_admin();
  if v_month is null then v_errors := private.field_error(v_errors, 'month', 'INVALID_DATE'); end if;
  if length(v_category) not between 1 and 60 then
    v_errors := private.field_error(v_errors, 'category', 'INVALID_TEXT');
  end if;
  if v_amount is null or v_amount = 0 then v_errors := private.field_error(v_errors, 'amount', 'INVALID_PRICE'); end if;
  if length(v_note) > 300 then v_errors := private.field_error(v_errors, 'note', 'TEXT_TOO_LONG'); end if;
  perform private.raise_if_errors(v_errors);
  insert into public.platform_expenses (month, category, amount, note, created_by)
  values (v_month, v_category, v_amount, v_note, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.admin_delete_expense(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  delete from public.platform_expenses where id = p_id;
end
$$;

------------------------------------------------------------------------------
-- The owner's billing page
------------------------------------------------------------------------------

create or replace function public.dashboard_get_billing(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'billing.read');
  return (
    select jsonb_build_object(
      'subscription', jsonb_build_object(
        'status', s.status, 'plan_name', sp.name, 'billing_cycle', s.billing_cycle, 'currency', s.currency,
        'monthly_price', s.monthly_price, 'yearly_price', s.yearly_price,
        'discount_percent', s.discount_percent, 'discount_amount', s.discount_amount,
        'discount_ends_on', s.discount_ends_on, 'trial_ends_on', s.trial_ends_on,
        'current_period_end', s.current_period_end, 'overdue_since', s.overdue_since,
        'grace_starts_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days end,
        'suspends_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days + s.grace_days end),
      'public_mode', private.restaurant_public_mode(p_restaurant),
      'invoices', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'invoice_no', i.invoice_no, 'status', i.status, 'currency', i.currency,
                 'subtotal', i.subtotal, 'discount', i.discount, 'tax_rate', i.tax_rate, 'tax_amount', i.tax_amount,
                 'total', i.total, 'paid', private.invoice_paid(i.id), 'issue_date', i.issue_date,
                 'due_date', i.due_date, 'period_start', i.period_start, 'period_end', i.period_end,
                 'external_doc_id', i.external_doc_id, 'allocation_number', i.allocation_number,
                 'items', (select coalesce(jsonb_agg(jsonb_build_object('kind', it.kind, 'description', it.description,
                                                                         'quantity', it.quantity, 'amount', it.amount)
                                                     order by it.kind <> 'setup_fee', it.id), '[]'::jsonb)
                           from public.invoice_items it where it.invoice_id = i.id))
               order by i.invoice_no desc)
        from (select * from public.invoices x
              where x.restaurant_id = p_restaurant and x.status <> 'draft'
              order by x.invoice_no desc limit 24) i), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'kind', pm.kind, 'amount', pm.amount, 'currency', pm.currency, 'method', pm.method,
                 'paid_at', pm.paid_at,
                 'invoice_no', (select i.invoice_no from public.invoices i where i.id = pm.invoice_id))
               order by pm.paid_at desc, pm.created_at desc)
        from (select * from public.payments x where x.restaurant_id = p_restaurant
              order by x.paid_at desc, x.created_at desc limit 24) pm), '[]'::jsonb),
      'instructions', coalesce((select value from public.platform_settings
                                where key = 'payment_instructions' and jsonb_typeof(value) = 'object'), '{}'::jsonb))
    from public.subscriptions s
    join public.subscription_plans sp on sp.id = s.plan_id
    where s.restaurant_id = p_restaurant);
end
$$;

------------------------------------------------------------------------------
-- The dashboard's restaurant: what the subscription banner needs (for those who see billing)
------------------------------------------------------------------------------

create or replace function public.dashboard_get_restaurant(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text;
  v_main uuid;
begin
  select ru.role into v_role
  from public.restaurant_users ru
  join public.restaurants r on r.id = ru.restaurant_id and r.archived_at is null
  where ru.restaurant_id = p_restaurant and ru.user_id = (select auth.uid()) and ru.status = 'active'
  order by ru.branch_id nulls first
  limit 1;
  if v_role is null and not private.is_platform_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select b.id into v_main from public.branches b
  where b.restaurant_id = p_restaurant and b.is_main;

  return (
    select jsonb_build_object(
      'restaurant', jsonb_build_object(
        'id', r.id, 'slug', r.slug::text, 'name', r.name, 'description', r.description,
        'default_locale', r.default_locale, 'enabled_locales', to_jsonb(r.enabled_locales),
        'currency', r.currency,
        -- the main branch's time zone: "today" of the statistics
        'timezone', (select b.timezone from public.branches b where b.id = v_main),
        'seo', jsonb_build_object('title', coalesce(r.seo -> 'title', '{}'::jsonb),
                                  'description', coalesce(r.seo -> 'description', '{}'::jsonb))),
      'public_mode', private.restaurant_public_mode(r.id),
      'role', v_role,
      'can', jsonb_build_object(
        'menu_read', private.can_read_menu(r.id),
        'menu_write', private.can_restaurant(r.id, 'menu.write'),
        'branding_write', private.can_restaurant(r.id, 'branding.write'),
        'restaurant_update', private.can_restaurant(r.id, 'restaurant.update'),
        'orders', private.can_any_branch(r.id, 'orders.read'),
        'block', private.can_restaurant(r.id, 'customers.block'),
        'stats', case when private.can_any_branch(r.id, 'analytics.read') then 'full'
                      when r.id in (select private.restaurant_ids_any_scope_with('analytics.products')) then 'products' end,
        'billing', private.can_restaurant(r.id, 'billing.read'),
        'support', private.can_restaurant(r.id, 'support.use')),
      -- the subscription's state for the dashboard banner, for those who see billing
      'billing', case when private.can_restaurant(r.id, 'billing.read') then (
        select jsonb_build_object(
                 'status', s.status, 'trial_ends_on', s.trial_ends_on, 'period_end', s.current_period_end,
                 'overdue_since', s.overdue_since,
                 'grace_starts_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days end,
                 'suspends_on', case when s.overdue_since is not null then s.overdue_since + s.overdue_days + s.grace_days end)
        from public.subscriptions s where s.restaurant_id = r.id) end,
      -- orders nobody has looked at yet (the badge on the orders tab)
      'new_orders', (
        select count(*) from public.orders o
        where o.restaurant_id = r.id and o.status = 'new'
          and private.can_branch(r.id, o.branch_id, 'orders.read')),
      'branding', (
        select jsonb_build_object(
          'template', b.template, 'colors', b.colors, 'font', b.font, 'button_style', b.button_style,
          'card_style', b.card_style, 'image_size', b.image_size,
          'logo_path', b.logo_path, 'cover_path', b.cover_path)
        from public.restaurant_branding b where b.restaurant_id = r.id),
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', b.id, 'name', b.name, 'is_main', b.is_main,
                 'open_now', private.is_branch_open(b.id, now()),
                 'orders_paused_until', case when b.orders_paused_until > now() then b.orders_paused_until end,
                 'temp_closed_until', case when b.temp_closed_until > now() then b.temp_closed_until end,
                 'accepts_delivery', b.accepts_delivery,
                 'can_update', private.can_branch(r.id, b.id, 'branch.update'),
                 'can_hours', private.can_branch(r.id, b.id, 'hours.write'),
                 'can_zones', private.can_branch(r.id, b.id, 'zones.write'),
                 'can_pause', private.can_branch(r.id, b.id, 'orders.pause'))
               order by b.is_main desc, b.created_at)
        from public.branches b
        where b.restaurant_id = r.id and private.can_branch(r.id, b.id, 'branch.read')), '[]'::jsonb),
      -- what the "getting started" checklist needs
      'stats', jsonb_build_object(
        'categories', (select count(*) from public.categories c where c.restaurant_id = r.id and c.deleted_at is null),
        'products', (select count(*) from public.products p where p.restaurant_id = r.id and p.deleted_at is null),
        'products_with_images', (
          select count(*) from public.products p
          where p.restaurant_id = r.id and p.deleted_at is null
            and exists (select 1 from public.product_images i where i.product_id = p.id)),
        'addon_groups', (select count(*) from public.addon_groups g where g.restaurant_id = r.id and g.deleted_at is null),
        'hours_days', (select count(distinct h.day_of_week) from public.opening_hours h where h.branch_id = v_main),
        'active_zones', (select count(*) from public.delivery_zones z where z.branch_id = v_main and z.is_active)))
    from public.restaurants r
    where r.id = p_restaurant);
end
$$;

------------------------------------------------------------------------------
-- Support (MVP): an owner's help request reaches the platform team by email and keeps a status
------------------------------------------------------------------------------

-- p: {subject (3 to 150 characters), body (1 to 5000)}. At most 10 requests waiting at once.
create or replace function public.support_open_ticket(p_restaurant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_subject text := btrim(coalesce(p ->> 'subject', ''));
  v_body text := btrim(coalesce(p ->> 'body', ''));
  v_errors jsonb := '[]'::jsonb;
  v_ticket uuid;
  v_payload jsonb;
begin
  perform private.assert_can_restaurant(p_restaurant, 'support.use');
  if length(v_subject) not between 3 and 150 then
    v_errors := private.field_error(v_errors, 'subject', 'INVALID_SUBJECT');
  end if;
  if v_body = '' then
    v_errors := private.field_error(v_errors, 'body', 'REQUIRED');
  elsif length(v_body) > 5000 then
    v_errors := private.field_error(v_errors, 'body', 'TEXT_TOO_LONG');
  end if;
  perform private.raise_if_errors(v_errors);
  if (select count(*) from public.support_tickets t
      where t.restaurant_id = p_restaurant and t.status in ('open', 'in_progress')) >= 10 then
    perform private.validation_error('TOO_MANY_OPEN_TICKETS');
  end if;

  insert into public.support_tickets (restaurant_id, created_by, subject, body)
  values (p_restaurant, (select auth.uid()), v_subject, v_body)
  returning id into v_ticket;

  select jsonb_build_object(
           'restaurant', jsonb_build_object('id', r.id, 'name', r.name, 'slug', r.slug::text,
                                            'default_locale', r.default_locale),
           'ticket', jsonb_build_object('id', v_ticket, 'subject', v_subject, 'body', v_body,
                                        'from_name', p.full_name, 'from_email', u.email))
    into v_payload
  from public.restaurants r
  left join public.profiles p on p.id = (select auth.uid())
  left join auth.users u on u.id = (select auth.uid())
  where r.id = p_restaurant;
  insert into public.notification_logs (restaurant_id, channel, template, recipient, locale, payload, dedup_key)
  select p_restaurant, 'email', 'support_ticket', a.email, a.locale, v_payload || jsonb_build_object('audience', 'admin'),
         'support:' || v_ticket || ':' || a.email
  from private.admin_recipients() a
  on conflict (dedup_key) do nothing;
  return v_ticket;
end
$$;

-- The restaurant's requests, newest first.
create or replace function public.support_list_tickets(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'support.use');
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'subject', t.subject, 'body', t.body, 'status', t.status,
                                        'created_at', t.created_at, 'updated_at', t.updated_at)
                     order by t.created_at desc, t.id)
    from (select * from public.support_tickets x where x.restaurant_id = p_restaurant
          order by x.created_at desc, x.id limit 50) t), '[]'::jsonb);
end
$$;

-- Every restaurant's requests for the platform team: waiting ones first (p_status filters).
create or replace function public.admin_list_tickets(p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_status is not null and p_status not in ('open', 'in_progress', 'resolved', 'closed') then
    perform private.validation_error('INVALID_OPTION', 'status');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', t.id, 'subject', t.subject, 'body', t.body, 'status', t.status, 'priority', t.priority,
             'created_at', t.created_at, 'updated_at', t.updated_at,
             'restaurant', jsonb_build_object('id', r.id, 'name', r.name, 'slug', r.slug::text,
                                              'default_locale', r.default_locale),
             'from_name', p.full_name, 'from_email', u.email)
           order by t.status in ('resolved', 'closed'), t.created_at desc, t.id)
    from (select * from public.support_tickets x
          where p_status is null or x.status = p_status
          order by x.status in ('resolved', 'closed'), x.created_at desc, x.id
          limit 200) t
    join public.restaurants r on r.id = t.restaurant_id
    left join public.profiles p on p.id = t.created_by
    left join auth.users u on u.id = t.created_by), '[]'::jsonb);
end
$$;

create or replace function public.admin_set_ticket_status(p_ticket uuid, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_admin();
  if p_status is null or p_status not in ('open', 'in_progress', 'resolved', 'closed') then
    perform private.validation_error('INVALID_OPTION', 'status');
  end if;
  if not exists (select 1 from public.support_tickets where id = p_ticket) then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  update public.support_tickets set status = p_status where id = p_ticket and status <> p_status;
end
$$;

------------------------------------------------------------------------------
-- Grants
------------------------------------------------------------------------------

revoke all on function
  private.field_error(jsonb, text, text), private.try_date(text),
  private.period_discount(public.subscriptions, numeric, date), private.next_period_start(public.subscriptions, date),
  private.due_status(public.subscriptions, date), private.status_rank(text), private.evaluate_subscription(uuid, date),
  private.settle_subscription(uuid, date, date, text, jsonb), private.apply_paid_invoice(uuid, text, jsonb),
  private.issue_invoice(uuid, jsonb, uuid), private.issue_period_invoice(uuid, date, boolean, date, uuid),
  private.issue_renewal_invoices(date), private.is_payment_proof_path(uuid, text),
  private.billing_mail_payload(uuid), private.admin_recipients(), private.billing_recipients(uuid, boolean),
  private.queue_billing_email(uuid, text, boolean, text, jsonb), private.notify_billing_event(),
  private.queue_renewal_reminders(date), private.billing_daily(date)
from public;
grant execute on function private.billing_daily(date), private.subscriptions_tick(date) to service_role;

revoke all on function
  public.admin_issue_period_invoice(uuid, jsonb), public.admin_plans_overview(), public.admin_save_plan(jsonb),
  public.admin_update_subscription(uuid, jsonb), public.admin_get_billing_settings(),
  public.admin_save_billing_settings(jsonb), public.admin_get_billing(uuid), public.admin_payment_proof(uuid),
  public.admin_finance_report(date, date, text), public.admin_add_expense(jsonb), public.admin_delete_expense(uuid),
  public.dashboard_get_billing(uuid), public.notifications_claim(int),
  public.notifications_finish(uuid, boolean, text, text, boolean),
  public.support_open_ticket(uuid, jsonb), public.support_list_tickets(uuid), public.admin_list_tickets(text),
  public.admin_set_ticket_status(uuid, text), public.admin_set_invoice_document(uuid, jsonb)
from public, anon, authenticated;

grant execute on function
  public.admin_issue_period_invoice(uuid, jsonb), public.admin_plans_overview(), public.admin_save_plan(jsonb),
  public.admin_update_subscription(uuid, jsonb), public.admin_get_billing_settings(),
  public.admin_save_billing_settings(jsonb), public.admin_get_billing(uuid), public.admin_payment_proof(uuid),
  public.admin_finance_report(date, date, text), public.admin_add_expense(jsonb), public.admin_delete_expense(uuid),
  public.dashboard_get_billing(uuid), public.support_open_ticket(uuid, jsonb), public.support_list_tickets(uuid),
  public.admin_list_tickets(text), public.admin_set_ticket_status(uuid, text),
  public.admin_set_invoice_document(uuid, jsonb)
to authenticated, service_role;

grant execute on function public.notifications_claim(int), public.notifications_finish(uuid, boolean, text, text, boolean)
to service_role;
