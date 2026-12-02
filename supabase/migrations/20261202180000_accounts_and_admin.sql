-- Accounts and the platform admin dashboard (milestone 3).
--
-- public.get_my_context()                     any signed-in user: profile, admin role, memberships
-- public.resolve_login_email(identifier)      server only (service_role): username -> email at login
-- public.admin_list_plans()                   admin: active plans for the "new restaurant" form
-- public.admin_validate_new_restaurant(p)     admin: every field error at once, checked BEFORE the
--                                             owner's auth account is created
-- public.admin_create_restaurant(p)           admin: replaced; validates every input (RV001) and
--                                             also stores the owner's username and phone
-- public.admin_list_restaurants(...)          admin: search, filter by status, paginate
-- public.admin_get_restaurant(id)             admin: the full restaurant profile
-- public.admin_update_restaurant(id, p)       admin: names, languages, link, main branch contact
-- public.admin_add_restaurant_note(id, body)  admin: internal notes the restaurant never sees
-- public.admin_find_user(email)               admin: find an existing account to link as owner
-- public.admin_authorize_account_action(...)  admin: checks and audits an account change (password
--                                             reset, account created or rolled back) that the
--                                             server then performs with the Auth admin API
-- public.service_bootstrap_admin(...)         server only: makes an existing auth user an admin
--
-- New error code RV001: input validation. message = key (SLUG_TAKEN, INVALID_WHATSAPP, ...),
-- detail = json {"field": "...", "errors": [{"field": "...", "key": "..."}]}.

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------

create or replace function private.validation_error(p_key text, p_field text default null,
                                                    p_detail jsonb default '{}'::jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', p_key using errcode = 'RV001',
    detail = (coalesce(p_detail, '{}'::jsonb)
              || case when p_field is null then '{}'::jsonb else jsonb_build_object('field', p_field) end)::text;
end
$$;

create or replace function private.try_numeric(v text) returns numeric
language plpgsql immutable set search_path = '' as $$
begin
  return v::numeric;
exception when others then
  return null;
end
$$;

-- Same rule as the profiles.username check: lower-case latin letters, digits, dot and underscore.
create or replace function private.is_username(v text) returns boolean
language sql immutable set search_path = '' as $$
  select v ~ '^[a-z0-9_.]{3,30}$'
$$;

-- null when the restaurant link can be used, otherwise the reason. p_slug must be lower case.
create or replace function private.slug_problem(p_slug text, p_except uuid default null) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_slug is null or not private.is_slug(p_slug) or length(p_slug) not between 3 and 40 then 'INVALID_SLUG'
    when private.is_reserved_slug(p_slug) then 'RESERVED_SLUG'
    when exists (select 1 from public.restaurants r
                 where r.slug = p_slug::extensions.citext and r.id is distinct from p_except) then 'SLUG_TAKEN'
  end
$$;

-- null when the username can be used by p_except (its current owner may keep it).
create or replace function private.username_problem(p_username text, p_except uuid default null) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when p_username is null or not private.is_username(p_username) then 'INVALID_USERNAME'
    when exists (select 1 from public.profiles p
                 where p.username = p_username::extensions.citext and p.id is distinct from p_except) then 'USERNAME_TAKEN'
  end
$$;

create or replace function private.locales_problem(p_default text, p_enabled jsonb) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_default is null or p_default not in ('ar', 'he', 'en') then 'INVALID_LOCALE'
    when p_enabled is null then null
    when jsonb_typeof(p_enabled) <> 'array'
      or jsonb_array_length(p_enabled) = 0
      or exists (select 1 from jsonb_array_elements(p_enabled) e
                 where jsonb_typeof(e) <> 'string' or (e #>> '{}') not in ('ar', 'he', 'en'))
      or not (p_enabled ? p_default) then 'INVALID_LOCALES'
  end
$$;

-- jsonb array of distinct locale codes, in the order given
create or replace function private.locale_array(p_enabled jsonb, p_default text) returns text[]
language sql immutable set search_path = '' as $$
  select case
    when jsonb_typeof(p_enabled) = 'array' then
      array(select x from jsonb_array_elements_text(p_enabled) with ordinality t(x, n)
            group by x order by min(n))
    else array[p_default]
  end
$$;

-- Every problem of a "new restaurant" request, as [{"field": "...", "key": "..."}].
create or replace function private.new_restaurant_errors(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_errors jsonb := '[]'::jsonb;
  v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
  v_locale text := coalesce(p ->> 'default_locale', 'ar');
  v_owner uuid := private.try_uuid(nullif(p ->> 'owner_user_id', ''));
  v_username text := nullif(lower(btrim(coalesce(p ->> 'owner_username', ''))), '');
  v_phone text := nullif(btrim(coalesce(p ->> 'owner_phone', '')), '');
  v_discount numeric;
  v_problem text;
begin
  if not private.is_localized(p -> 'name') then
    v_errors := v_errors || jsonb_build_object('field', 'name', 'key', 'INVALID_NAME');
  end if;
  if p ? 'branch_name' and jsonb_typeof(p -> 'branch_name') <> 'null'
     and not private.is_localized(p -> 'branch_name') then
    v_errors := v_errors || jsonb_build_object('field', 'branch_name', 'key', 'INVALID_NAME');
  end if;
  if p ? 'description' and not private.is_localized_or_empty(coalesce(p -> 'description', '{}'::jsonb)) then
    v_errors := v_errors || jsonb_build_object('field', 'description', 'key', 'INVALID_TEXT');
  end if;
  if p ? 'address' and not private.is_localized_or_empty(coalesce(p -> 'address', '{}'::jsonb)) then
    v_errors := v_errors || jsonb_build_object('field', 'address', 'key', 'INVALID_TEXT');
  end if;

  v_problem := private.slug_problem(v_slug);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'slug', 'key', v_problem);
  end if;

  v_problem := private.locales_problem(v_locale, p -> 'enabled_locales');
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object(
      'field', case when v_problem = 'INVALID_LOCALE' then 'default_locale' else 'enabled_locales' end,
      'key', v_problem);
  end if;

  if not private.is_e164(coalesce(p ->> 'whatsapp_e164', '')) then
    v_errors := v_errors || jsonb_build_object('field', 'whatsapp_e164', 'key', 'INVALID_WHATSAPP');
  end if;
  if not private.is_valid_timezone(coalesce(p ->> 'timezone', 'Asia/Jerusalem')) then
    v_errors := v_errors || jsonb_build_object('field', 'timezone', 'key', 'INVALID_TIMEZONE');
  end if;
  if coalesce(p ->> 'template', 'modern') not in ('modern', 'fast_food') then
    v_errors := v_errors || jsonb_build_object('field', 'template', 'key', 'INVALID_TEMPLATE');
  end if;
  if nullif(p ->> 'discount_percent', '') is not null then
    v_discount := private.try_numeric(p ->> 'discount_percent');
    if v_discount is null or v_discount not between 0 and 100 then
      v_errors := v_errors || jsonb_build_object('field', 'discount_percent', 'key', 'INVALID_DISCOUNT');
    end if;
  end if;
  if not exists (select 1 from public.subscription_plans sp
                 where sp.code = lower(coalesce(p ->> 'plan_code', ''))::extensions.citext and sp.is_active) then
    v_errors := v_errors || jsonb_build_object('field', 'plan_code', 'key', 'PLAN_NOT_FOUND');
  end if;

  -- owner account (created by the server with the Auth admin API, or an existing one)
  if nullif(p ->> 'owner_user_id', '') is not null then
    if v_owner is null or not exists (select 1 from auth.users u where u.id = v_owner) then
      v_errors := v_errors || jsonb_build_object('field', 'owner_user_id', 'key', 'OWNER_NOT_FOUND');
    elsif exists (select 1 from public.platform_admins pa where pa.user_id = v_owner and pa.revoked_at is null) then
      v_errors := v_errors || jsonb_build_object('field', 'owner_user_id', 'key', 'OWNER_IS_ADMIN');
    end if;
  end if;
  if v_username is not null then
    v_problem := private.username_problem(v_username, v_owner);
    if v_problem is not null then
      v_errors := v_errors || jsonb_build_object('field', 'owner_username', 'key', v_problem);
    end if;
  end if;
  if v_phone is not null and not private.is_e164(v_phone) then
    v_errors := v_errors || jsonb_build_object('field', 'owner_phone', 'key', 'INVALID_PHONE');
  end if;
  if length(btrim(coalesce(p ->> 'owner_name', ''))) > 100 then
    v_errors := v_errors || jsonb_build_object('field', 'owner_name', 'key', 'INVALID_OWNER_NAME');
  end if;

  return v_errors;
end
$$;

------------------------------------------------------------------------------
-- Who am I (every signed-in user)
------------------------------------------------------------------------------

-- Only the caller's own data. is_platform_admin is true only with MFA (aal2); admin_role tells the
-- app that an admin still has to pass the second factor.
create or replace function public.get_my_context() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'user_id', u.id,
    'email', u.email,
    'aal', coalesce((select auth.jwt()) ->> 'aal', 'aal1'),
    'profile', (
      select jsonb_build_object('full_name', p.full_name, 'username', p.username::text, 'phone', p.phone,
                                'locale', p.locale)
      from public.profiles p where p.id = u.id),
    'admin_role', (
      select pa.role from public.platform_admins pa
      where pa.user_id = u.id and pa.revoked_at is null),
    'is_platform_admin', private.is_platform_admin(),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
               'restaurant_id', r.id,
               'slug', r.slug::text,
               'name', r.name,
               'default_locale', r.default_locale,
               'role', ru.role,
               'branch_id', ru.branch_id,
               'public_mode', private.restaurant_public_mode(r.id),
               -- the subscription is shown only to roles that may read billing, restaurant-wide
               'subscription_status', case
                 when ru.branch_id is null and exists (
                   select 1 from public.role_permissions rp
                   where rp.role = ru.role and rp.permission = 'billing.read')
                 then (select s.status from public.subscriptions s where s.restaurant_id = r.id)
               end)
             order by r.created_at, r.id)
      from public.restaurant_users ru
      join public.restaurants r on r.id = ru.restaurant_id
      where ru.user_id = u.id and ru.status = 'active' and r.archived_at is null), '[]'::jsonb))
  from auth.users u
  where u.id = (select auth.uid())
$$;

-- Login by username: the server turns it into the account's email before calling Supabase Auth.
-- service_role only, so visitors cannot learn emails from usernames.
create or replace function public.resolve_login_email(p_identifier text) returns text
language sql stable security definer set search_path = '' as $$
  select u.email
  from public.profiles p
  join auth.users u on u.id = p.id
  where private.is_username(lower(btrim(coalesce(p_identifier, ''))))
    and p.username = lower(btrim(p_identifier))::extensions.citext
$$;

------------------------------------------------------------------------------
-- Admin: plans and the "new restaurant" form
------------------------------------------------------------------------------

create or replace function public.admin_list_plans() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', sp.id, 'code', sp.code::text, 'name', sp.name, 'currency', sp.currency,
             'setup_fee', sp.setup_fee, 'monthly_price', sp.monthly_price, 'yearly_price', sp.yearly_price,
             'trial_days', sp.trial_days, 'is_public', sp.is_public)
           order by sp.monthly_price, sp.code)
    from public.subscription_plans sp
    where sp.is_active), '[]'::jsonb);
end
$$;

create or replace function public.admin_validate_new_restaurant(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object('errors', private.new_restaurant_errors(coalesce(p, '{}'::jsonb)));
end
$$;

-- Replaces the milestone 2 version. Same contract, plus: every input is validated first and the
-- first problem is raised as RV001 (all problems in detail.errors); owner_username, owner_phone
-- and owner_locale are stored on the owner's profile. An existing profile keeps its values and
-- only gets the missing ones.
create or replace function public.admin_create_restaurant(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_restaurant uuid;
  v_subscription uuid;
  v_owner uuid := private.try_uuid(nullif(p ->> 'owner_user_id', ''));
  v_locale text := coalesce(p ->> 'default_locale', 'ar');
  v_errors jsonb;
begin
  perform private.require_admin();
  v_errors := private.new_restaurant_errors(coalesce(p, '{}'::jsonb));
  if jsonb_array_length(v_errors) > 0 then
    perform private.validation_error(v_errors -> 0 ->> 'key', v_errors -> 0 ->> 'field',
                                     jsonb_build_object('errors', v_errors));
  end if;

  select * into v_plan from public.subscription_plans
  where code = lower(p ->> 'plan_code')::extensions.citext and is_active;

  insert into public.restaurants (slug, name, description, default_locale, enabled_locales, currency, created_by)
  values (
    lower(btrim(p ->> 'slug')),
    p -> 'name',
    coalesce(p -> 'description', '{}'::jsonb),
    v_locale,
    private.locale_array(p -> 'enabled_locales', v_locale),
    v_plan.currency,
    auth.uid())
  returning id into v_restaurant;

  insert into public.branches (restaurant_id, name, is_main, whatsapp_e164, address, timezone)
  values (v_restaurant,
          case when jsonb_typeof(p -> 'branch_name') = 'object' then p -> 'branch_name' else p -> 'name' end,
          true, p ->> 'whatsapp_e164', coalesce(p -> 'address', '{}'::jsonb),
          coalesce(p ->> 'timezone', 'Asia/Jerusalem'));

  insert into public.restaurant_branding (restaurant_id, template)
  values (v_restaurant, coalesce(p ->> 'template', 'modern'));

  insert into public.subscriptions (restaurant_id, plan_id, status, currency, setup_fee, monthly_price,
                                    yearly_price, overdue_days, grace_days, discount_percent)
  values (v_restaurant, v_plan.id, 'pending_payment', v_plan.currency, v_plan.setup_fee, v_plan.monthly_price,
          v_plan.yearly_price, v_plan.overdue_days, v_plan.grace_days,
          coalesce(private.try_numeric(nullif(p ->> 'discount_percent', '')), 0))
  returning id into v_subscription;

  insert into public.billing_events (restaurant_id, subscription_id, event, from_status, to_status, as_of,
                                     actor_kind, actor_id, data)
  values (v_restaurant, v_subscription, 'created', null, 'pending_payment', current_date,
          'user', auth.uid(), jsonb_build_object('plan', v_plan.code::text));

  if v_owner is not null then
    insert into public.profiles as pr (id, full_name, username, phone, locale)
    values (v_owner,
            left(btrim(coalesce(p ->> 'owner_name', '')), 100),
            nullif(lower(btrim(coalesce(p ->> 'owner_username', ''))), ''),
            nullif(btrim(coalesce(p ->> 'owner_phone', '')), ''),
            case when p ->> 'owner_locale' in ('ar', 'he', 'en') then p ->> 'owner_locale' else v_locale end)
    on conflict (id) do update set
      full_name = case when pr.full_name = '' then excluded.full_name else pr.full_name end,
      username = coalesce(pr.username, excluded.username),
      phone = coalesce(pr.phone, excluded.phone);
    insert into public.restaurant_users (restaurant_id, user_id, role, created_by)
    values (v_restaurant, v_owner, 'owner', auth.uid());
  end if;

  return v_restaurant;
end
$$;

------------------------------------------------------------------------------
-- Admin: restaurants list and profile
------------------------------------------------------------------------------

create or replace function public.admin_list_restaurants(
  p_search text default null, p_status text default null, p_limit int default 20, p_offset int default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_q text := nullif(btrim(coalesce(p_search, '')), '');
  v_pattern text;
  v_digits text;
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_result jsonb;
begin
  perform private.require_admin();
  if p_status is not null and p_status not in ('pending_payment', 'trial', 'active', 'payment_overdue',
                                                'grace_period', 'suspended', 'cancelled') then
    perform private.validation_error('INVALID_STATUS', 'status');
  end if;
  if v_q is not null then
    v_pattern := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    -- phone numbers are stored as +972..., people type 052...: compare the significant digits
    v_digits := ltrim(regexp_replace(v_q, '\D', '', 'g'), '0');
    if length(v_digits) < 6 then
      v_digits := null;
    end if;
  end if;

  with base as (
    select r.id, r.slug, r.name, r.created_at, r.archived_at, s.status, s.current_period_end, s.trial_ends_on,
           sp.code as plan_code, sp.name as plan_name
    from public.restaurants r
    left join public.subscriptions s on s.restaurant_id = r.id
    left join public.subscription_plans sp on sp.id = s.plan_id
    where v_pattern is null
       or r.slug::text ilike v_pattern
       or exists (select 1 from jsonb_each_text(r.name) e where e.value ilike v_pattern)
       or exists (
         select 1
         from public.restaurant_users ru
         join public.profiles p on p.id = ru.user_id
         left join auth.users u on u.id = ru.user_id
         where ru.restaurant_id = r.id
           and (p.full_name ilike v_pattern or p.username::text ilike v_pattern or u.email ilike v_pattern
                or (v_digits is not null and regexp_replace(coalesce(p.phone, ''), '\D', '', 'g') like '%' || v_digits || '%')))
       or (v_digits is not null and exists (
         select 1 from public.branches b
         where b.restaurant_id = r.id and regexp_replace(b.whatsapp_e164, '\D', '', 'g') like '%' || v_digits || '%'))
  ), filtered as (
    select * from base where p_status is null or status = p_status
  ), page as (
    select * from filtered order by created_at desc, id limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'counts', coalesce((select jsonb_object_agg(k, n)
                        from (select coalesce(status, 'none') as k, count(*) as n from base group by 1) c),
                       '{}'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', pg.id, 'slug', pg.slug::text, 'name', pg.name, 'created_at', pg.created_at,
               'archived_at', pg.archived_at, 'status', pg.status, 'public_mode', private.restaurant_public_mode(pg.id),
               'plan_code', pg.plan_code::text, 'plan_name', pg.plan_name,
               'current_period_end', pg.current_period_end, 'trial_ends_on', pg.trial_ends_on,
               'owner', (
                 select jsonb_build_object('user_id', ru.user_id, 'full_name', p.full_name,
                                           'username', p.username::text, 'phone', p.phone, 'email', u.email)
                 from public.restaurant_users ru
                 join public.profiles p on p.id = ru.user_id
                 left join auth.users u on u.id = ru.user_id
                 where ru.restaurant_id = pg.id and ru.role = 'owner'
                 order by ru.created_at, ru.id
                 limit 1))
             order by pg.created_at desc, pg.id)
      from page pg), '[]'::jsonb))
  into v_result;
  return v_result;
end
$$;

create or replace function public.admin_get_restaurant(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.restaurants%rowtype;
begin
  perform private.require_admin();
  select * into r from public.restaurants where id = p_restaurant;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'restaurant', jsonb_build_object(
      'id', r.id, 'slug', r.slug::text, 'name', r.name, 'description', r.description,
      'default_locale', r.default_locale, 'enabled_locales', to_jsonb(r.enabled_locales), 'currency', r.currency,
      'created_at', r.created_at, 'archived_at', r.archived_at,
      'created_by_name', (select p.full_name from public.profiles p where p.id = r.created_by)),
    'public_mode', private.restaurant_public_mode(r.id),
    'main_branch', (
      select jsonb_build_object('id', b.id, 'name', b.name, 'whatsapp_e164', b.whatsapp_e164, 'timezone', b.timezone,
                                'address', b.address, 'prep_minutes', b.prep_minutes, 'min_order', b.min_order)
      from public.branches b where b.restaurant_id = r.id and b.is_main),
    'branches_count', (select count(*) from public.branches b where b.restaurant_id = r.id),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'membership_id', ru.id, 'user_id', ru.user_id, 'role', ru.role, 'branch_id', ru.branch_id,
               'status', ru.status, 'created_at', ru.created_at, 'full_name', p.full_name,
               'username', p.username::text, 'phone', p.phone, 'email', u.email,
               'last_sign_in_at', u.last_sign_in_at)
             order by (ru.role = 'owner') desc, ru.created_at, ru.id)
      from public.restaurant_users ru
      join public.profiles p on p.id = ru.user_id
      left join auth.users u on u.id = ru.user_id
      where ru.restaurant_id = r.id), '[]'::jsonb),
    'subscription', (
      select jsonb_build_object(
        'id', s.id, 'status', s.status, 'plan_code', sp.code::text, 'plan_name', sp.name,
        'billing_cycle', s.billing_cycle, 'currency', s.currency, 'setup_fee', s.setup_fee,
        'monthly_price', s.monthly_price, 'yearly_price', s.yearly_price, 'discount_percent', s.discount_percent,
        'discount_ends_on', s.discount_ends_on, 'trial_ends_on', s.trial_ends_on,
        'current_period_start', s.current_period_start, 'current_period_end', s.current_period_end,
        'overdue_since', s.overdue_since, 'overdue_days', s.overdue_days, 'grace_days', s.grace_days,
        'status_changed_at', s.status_changed_at, 'created_at', s.created_at)
      from public.subscriptions s
      join public.subscription_plans sp on sp.id = s.plan_id
      where s.restaurant_id = r.id),
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'invoice_no', i.invoice_no, 'status', i.status, 'currency', i.currency,
               'total', i.total, 'paid', private.invoice_paid(i.id), 'issue_date', i.issue_date,
               'due_date', i.due_date, 'period_start', i.period_start, 'period_end', i.period_end)
             order by i.created_at desc, i.id)
      from (select * from public.invoices x where x.restaurant_id = r.id
            order by x.created_at desc, x.id limit 10) i), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', pm.id, 'kind', pm.kind, 'amount', pm.amount, 'currency', pm.currency, 'method', pm.method,
               'paid_at', pm.paid_at, 'reference', pm.reference,
               'invoice_no', (select i.invoice_no from public.invoices i where i.id = pm.invoice_id),
               'recorded_by_name', (select p.full_name from public.profiles p where p.id = pm.recorded_by))
             order by pm.paid_at desc, pm.id)
      from (select * from public.payments x where x.restaurant_id = r.id
            order by x.paid_at desc, x.id limit 10) pm), '[]'::jsonb),
    'billing_events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', be.id, 'event', be.event, 'from_status', be.from_status, 'to_status', be.to_status,
               'as_of', be.as_of, 'created_at', be.created_at, 'actor_kind', be.actor_kind,
               'actor_name', (select p.full_name from public.profiles p where p.id = be.actor_id),
               'data', be.data)
             order by be.id desc)
      from (select * from public.billing_events x where x.restaurant_id = r.id
            order by x.id desc limit 15) be), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', n.id, 'body', n.body, 'created_at', n.created_at,
               'author_name', (select p.full_name from public.profiles p where p.id = n.author_id))
             order by n.created_at desc, n.id)
      from (select * from public.restaurant_notes x where x.restaurant_id = r.id
            order by x.created_at desc, x.id limit 100) n), '[]'::jsonb),
    'stats', jsonb_build_object(
      'categories', (select count(*) from public.categories c where c.restaurant_id = r.id and c.deleted_at is null),
      'products', (select count(*) from public.products pr where pr.restaurant_id = r.id and pr.deleted_at is null),
      'orders_total', (select count(*) from public.orders o where o.restaurant_id = r.id and not o.is_demo),
      'orders_30d', (select count(*) from public.orders o
                     where o.restaurant_id = r.id and not o.is_demo and o.placed_at > now() - interval '30 days'),
      'open_tickets', (select count(*) from public.support_tickets t
                       where t.restaurant_id = r.id and t.status in ('open', 'in_progress')),
      'ai_cost_month_usd', (select coalesce(sum(a.cost_usd), 0) from public.ai_usage a
                            where a.restaurant_id = r.id and a.created_at >= date_trunc('month', now()))));
end
$$;

-- Partial update: only the keys present in p change.
--   name, description          localized texts
--   default_locale, enabled_locales
--   slug                       the public link (audited; printed QR codes stop working)
--   whatsapp_e164, timezone    of the main branch
create or replace function public.admin_update_restaurant(p_restaurant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.restaurants%rowtype;
  v_errors jsonb := '[]'::jsonb;
  v_slug text;
  v_problem text;
  v_locale text;
  v_locales jsonb;
begin
  perform private.require_admin();
  select * into r from public.restaurants where id = p_restaurant for update;
  if not found then
    perform private.validation_error('NOT_FOUND');
  end if;
  p := coalesce(p, '{}'::jsonb);

  if p ? 'name' and not private.is_localized(p -> 'name') then
    v_errors := v_errors || jsonb_build_object('field', 'name', 'key', 'INVALID_NAME');
  end if;
  if p ? 'description' and not private.is_localized_or_empty(coalesce(p -> 'description', '{}'::jsonb)) then
    v_errors := v_errors || jsonb_build_object('field', 'description', 'key', 'INVALID_TEXT');
  end if;
  if p ? 'slug' then
    v_slug := lower(btrim(coalesce(p ->> 'slug', '')));
    v_problem := private.slug_problem(v_slug, r.id);
    if v_problem is not null then
      v_errors := v_errors || jsonb_build_object('field', 'slug', 'key', v_problem);
    end if;
  end if;
  v_locale := coalesce(p ->> 'default_locale', r.default_locale);
  v_locales := coalesce(p -> 'enabled_locales', to_jsonb(r.enabled_locales));
  v_problem := private.locales_problem(v_locale, v_locales);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object(
      'field', case when v_problem = 'INVALID_LOCALE' then 'default_locale' else 'enabled_locales' end,
      'key', v_problem);
  end if;
  if p ? 'whatsapp_e164' and not private.is_e164(coalesce(p ->> 'whatsapp_e164', '')) then
    v_errors := v_errors || jsonb_build_object('field', 'whatsapp_e164', 'key', 'INVALID_WHATSAPP');
  end if;
  if p ? 'timezone' and not private.is_valid_timezone(coalesce(p ->> 'timezone', '')) then
    v_errors := v_errors || jsonb_build_object('field', 'timezone', 'key', 'INVALID_TIMEZONE');
  end if;
  if jsonb_array_length(v_errors) > 0 then
    perform private.validation_error(v_errors -> 0 ->> 'key', v_errors -> 0 ->> 'field',
                                     jsonb_build_object('errors', v_errors));
  end if;

  update public.restaurants set
    name = case when p ? 'name' then p -> 'name' else name end,
    description = case when p ? 'description' then coalesce(p -> 'description', '{}'::jsonb) else description end,
    slug = coalesce(v_slug, slug::text),
    default_locale = v_locale,
    enabled_locales = private.locale_array(v_locales, v_locale)
  where id = r.id;

  if p ? 'whatsapp_e164' or p ? 'timezone' then
    update public.branches set
      whatsapp_e164 = coalesce(p ->> 'whatsapp_e164', whatsapp_e164),
      timezone = coalesce(p ->> 'timezone', timezone)
    where restaurant_id = r.id and is_main;
  end if;
end
$$;

create or replace function public.admin_add_restaurant_note(p_restaurant uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
begin
  perform private.require_admin();
  if length(v_body) not between 1 and 5000 then
    perform private.validation_error('INVALID_NOTE', 'body');
  end if;
  if not exists (select 1 from public.restaurants where id = p_restaurant) then
    perform private.validation_error('NOT_FOUND');
  end if;
  insert into public.restaurant_notes (restaurant_id, author_id, body)
  values (p_restaurant, auth.uid(), v_body)
  returning id into v_id;
  return v_id;
end
$$;

------------------------------------------------------------------------------
-- Admin: accounts
------------------------------------------------------------------------------

create or replace function public.admin_find_user(p_email text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  perform private.require_admin();
  select u.id into v_user from auth.users u
  where lower(u.email) = lower(btrim(coalesce(p_email, '')))
  order by u.created_at
  limit 1;
  if v_user is null then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'user_id', u.id, 'email', u.email, 'full_name', p.full_name, 'username', p.username::text, 'phone', p.phone,
      'is_platform_admin', exists (select 1 from public.platform_admins pa
                                   where pa.user_id = u.id and pa.revoked_at is null),
      'restaurants', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'slug', r.slug::text, 'name', r.name, 'role', ru.role)
                         order by r.created_at)
        from public.restaurant_users ru join public.restaurants r on r.id = ru.restaurant_id
        where ru.user_id = u.id), '[]'::jsonb))
    from auth.users u
    left join public.profiles p on p.id = u.id
    where u.id = v_user);
end
$$;

-- The server calls this with the admin's own session BEFORE it uses the Auth admin API, so the
-- permission check and the audit row both happen in the database. Platform admins cannot reset
-- each other's passwords from the dashboard.
create or replace function public.admin_authorize_account_action(
  p_user uuid, p_action text, p_restaurant uuid default null, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  perform private.require_admin();
  if p_action is null or p_action not in ('user_created', 'user_creation_rolled_back', 'password_set',
                                          'password_reset_email') then
    perform private.validation_error('INVALID_ACTION', 'action');
  end if;
  if p_restaurant is not null and not exists (select 1 from public.restaurants where id = p_restaurant) then
    perform private.validation_error('NOT_FOUND', 'restaurant');
  end if;
  select u.email into v_email from auth.users u where u.id = p_user;
  if p_action in ('password_set', 'password_reset_email') then
    if v_email is null then
      perform private.validation_error('USER_NOT_FOUND', 'user');
    end if;
    if exists (select 1 from public.platform_admins pa where pa.user_id = p_user and pa.revoked_at is null) then
      raise exception 'FORBIDDEN' using errcode = '42501', detail = '{"reason": "TARGET_IS_ADMIN"}';
    end if;
  end if;

  insert into public.admin_audit_logs (actor_id, actor_kind, restaurant_id, action, entity, entity_id, after)
  values (auth.uid(), 'user', p_restaurant, p_action, 'auth.users', p_user::text,
          jsonb_build_object('email', coalesce(v_email, p_data ->> 'email'))
          || (coalesce(p_data, '{}'::jsonb) - 'email' - 'password'));
  return jsonb_build_object('user_id', p_user, 'email', v_email);
end
$$;

-- Bootstrap: the first admin is created by scripts/create-admin.mjs (auth account through the
-- Auth admin API, then this function). Restores a revoked admin. service_role only.
create or replace function public.service_bootstrap_admin(p_email text, p_full_name text default null,
                                                          p_username text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_name text := left(btrim(coalesce(p_full_name, '')), 100);
  v_username text := nullif(lower(btrim(coalesce(p_username, ''))), '');
  v_problem text;
begin
  select u.id into v_user from auth.users u
  where lower(u.email) = lower(btrim(coalesce(p_email, '')))
  order by u.created_at
  limit 1;
  if v_user is null then
    perform private.validation_error('USER_NOT_FOUND', 'email');
  end if;
  if v_username is not null then
    v_problem := private.username_problem(v_username, v_user);
    if v_problem is not null then
      perform private.validation_error(v_problem, 'username');
    end if;
  end if;

  insert into public.profiles as pr (id, full_name, username)
  values (v_user, v_name, v_username)
  on conflict (id) do update set
    full_name = case when excluded.full_name <> '' then excluded.full_name else pr.full_name end,
    username = coalesce(excluded.username, pr.username);
  insert into public.platform_admins as pa (user_id, role)
  values (v_user, 'admin')
  on conflict (user_id) do update set role = 'admin', revoked_at = null
    where pa.role <> 'admin' or pa.revoked_at is not null;
  return v_user;
end
$$;

------------------------------------------------------------------------------
-- Execute grants
------------------------------------------------------------------------------
revoke all on function
  public.get_my_context(),
  public.resolve_login_email(text),
  public.admin_list_plans(),
  public.admin_validate_new_restaurant(jsonb),
  public.admin_list_restaurants(text, text, int, int),
  public.admin_get_restaurant(uuid),
  public.admin_update_restaurant(uuid, jsonb),
  public.admin_add_restaurant_note(uuid, text),
  public.admin_find_user(text),
  public.admin_authorize_account_action(uuid, text, uuid, jsonb),
  public.service_bootstrap_admin(text, text, text)
from public, anon, authenticated;

grant execute on function
  public.get_my_context(),
  public.admin_list_plans(),
  public.admin_validate_new_restaurant(jsonb),
  public.admin_list_restaurants(text, text, int, int),
  public.admin_get_restaurant(uuid),
  public.admin_update_restaurant(uuid, jsonb),
  public.admin_add_restaurant_note(uuid, text),
  public.admin_find_user(text),
  public.admin_authorize_account_action(uuid, text, uuid, jsonb)
to authenticated;

grant execute on function
  public.resolve_login_email(text),
  public.service_bootstrap_admin(text, text, text)
to service_role;

-- create or replace keeps the existing grants of admin_create_restaurant; restate them anyway
revoke all on function public.admin_create_restaurant(jsonb) from public, anon;
grant execute on function public.admin_create_restaurant(jsonb) to authenticated, service_role;
