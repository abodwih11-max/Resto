-- Milestone 6: the restaurant's orders board, an order's full page, blocked phone numbers, the
-- auto-cancel window, statistics, and the visitor events that feed them.
--
-- Dashboard reads check the caller's permission per branch (orders.read, analytics.read) or per
-- restaurant (customers.block). Status changes stay in public.set_order_status (milestone 2), which
-- records every step in order_status_history.

------------------------------------------------------------------------------
-- Indexes
------------------------------------------------------------------------------

-- Orders still being handled: a handful per restaurant. The board and its polling read only these.
create index orders_active on public.orders (restaurant_id, branch_id, placed_at)
  where status in ('new', 'pending_confirmation', 'accepted', 'preparing', 'ready');
-- A period of orders: statistics, and finished orders newest first.
create index orders_by_time on public.orders (restaurant_id, placed_at desc);

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------

-- The branches of a restaurant where the caller holds perm (only p_branch when it is given).
-- Raises FORBIDDEN when there is none, so nobody learns which restaurants exist; an archived
-- restaurant is closed to everyone but platform admins.
create or replace function private.assert_branches(p_restaurant uuid, p_branch uuid, p_perm text) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  v uuid[];
begin
  select array_agg(b.id order by b.is_main desc, b.created_at) into v
  from public.branches b
  join public.restaurants r on r.id = b.restaurant_id
  where b.restaurant_id = p_restaurant
    and (p_branch is null or b.id = p_branch)
    and (r.archived_at is null or private.is_platform_admin())
    and private.can_branch(p_restaurant, b.id, p_perm);
  if v is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v;
end
$$;

-- True when the caller holds perm on at least one branch of the restaurant.
create or replace function private.can_any_branch(p_restaurant uuid, p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.branches b
                 where b.restaurant_id = p_restaurant and private.can_branch(p_restaurant, b.id, p_perm))
$$;

-- Reasons a restaurant picks when it cancels (stored as these codes; any other text is the staff's
-- own words) and the system's 'not_confirmed'. Customers see only these, never free text.
create or replace function private.cancel_reason_codes() returns text[]
language sql immutable set search_path = '' as $$
  select array['not_confirmed', 'customer_request', 'no_answer', 'item_unavailable', 'too_busy', 'duplicate']
$$;

-- An order's lines as the board shows them: quantity, name, size, chosen options, note, total.
create or replace function private.order_lines(p_order uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'line_no', i.line_no,
           'quantity', i.quantity,
           'product_name', i.product_name,
           'variant_name', i.variant_name,
           'options', coalesce((select jsonb_agg(x.addon_name order by x.position)
                                from public.order_item_options x where x.order_item_id = i.id), '[]'::jsonb),
           'note', i.note,
           'line_total', i.line_total)
         order by i.line_no), '[]'::jsonb)
  from public.order_items i
  where i.order_id = p_order
$$;

-- One order on the board (everything the staff needs to prepare and deliver it).
create or replace function private.order_card(o public.orders, p_auto_cancel_minutes int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', o.id,
    'order_no', o.order_no,
    'branch_id', o.branch_id,
    'status', o.status,
    'type', o.type,
    'is_demo', o.is_demo,
    'locale', o.locale,
    'customer_name', o.customer_name,
    'customer_phone', o.customer_phone,
    'zone_name', (select z.name from public.delivery_zones z where z.id = o.zone_id),
    'address', o.address,
    'notes', o.notes,
    'subtotal', o.subtotal,
    'delivery_fee', o.delivery_fee,
    'total', o.total,
    'payment_method', o.payment_method,
    'placed_at', o.placed_at,
    'status_changed_at', o.status_changed_at,
    'auto_cancel_at', case when o.status = 'new'
                           then o.placed_at + make_interval(mins => p_auto_cancel_minutes) end,
    'cancel_reason', o.cancel_reason,
    'cancelled_by', o.cancelled_by,
    'lines', private.order_lines(o.id))
$$;

-- Changes whenever the board would look different: an order arrives, changes status or leaves
-- the board, or orders are paused or resumed. Finished orders never change, so they are left out.
create or replace function private.board_version(p_restaurant uuid, p_branches uuid[]) returns text
language sql stable security definer set search_path = '' as $$
  select md5(
    coalesce((select string_agg(o.id::text || ':' || o.status, ',' order by o.id)
              from public.orders o
              where o.restaurant_id = p_restaurant and o.branch_id = any (p_branches)
                and o.status in ('new', 'pending_confirmation', 'accepted', 'preparing', 'ready')), '')
    || '|' ||
    coalesce((select string_agg(b.id::text || ':' || b.orders_paused_until::text, ',' order by b.id)
              from public.branches b
              where b.id = any (p_branches) and b.orders_paused_until > now()), ''))
$$;

------------------------------------------------------------------------------
-- The orders board
------------------------------------------------------------------------------

-- p_view 'active': every order still being handled, oldest first (the kitchen works in order).
-- p_view 'done': finished orders, newest first, 30 at a time (p_before = the number of the last
-- order shown: numbers grow with time); with p_query (order number, part of a phone number, or
-- name) it searches every order instead.
create or replace function public.orders_board(
  p_restaurant uuid,
  p_branch uuid default null,
  p_view text default 'active',
  p_before bigint default null,
  p_query text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_branches uuid[] := private.assert_branches(p_restaurant, p_branch, 'orders.read');
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_digits text;
  v_number bigint;
  v_like text;
  v_orders jsonb;
  v_more boolean := false;
  v_page constant int := 30;
begin
  if p_view is null or p_view not in ('active', 'done') then
    perform private.validation_error('INVALID_OPTION', 'view');
  end if;
  if length(v_query) > 60 then
    perform private.validation_error('TEXT_TOO_LONG', 'query');
  end if;
  v_digits := regexp_replace(coalesce(v_query, ''), '[^0-9]', '', 'g');
  if v_query ~ '^#?[0-9]{1,12}$' then
    v_number := v_digits::bigint;
  end if;
  -- phone numbers are stored as +970591234567: "0591234567" matches without its leading zero
  v_digits := ltrim(v_digits, '0');
  v_like := '%' || replace(replace(replace(coalesce(v_query, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  if p_view = 'active' then
    select coalesce(jsonb_agg(private.order_card(o, b.auto_cancel_new_minutes) order by o.placed_at, o.order_no),
                    '[]'::jsonb)
    into v_orders
    from public.orders o
    join public.branches b on b.id = o.branch_id
    where o.restaurant_id = p_restaurant
      and o.branch_id = any (v_branches)
      and o.status in ('new', 'pending_confirmation', 'accepted', 'preparing', 'ready');
  else
    with page as (
      select o as rec, b.auto_cancel_new_minutes as auto_minutes,
             row_number() over (order by o.order_no desc) as n
      from public.orders o
      join public.branches b on b.id = o.branch_id
      where o.restaurant_id = p_restaurant
        and o.branch_id = any (v_branches)
        and (p_before is null or o.order_no < p_before)
        and (case when v_query is null then o.status in ('completed', 'cancelled')
                  else o.order_no = v_number
                       or (length(v_digits) >= 4 and o.customer_phone like '%' || v_digits || '%')
                       or o.customer_name ilike v_like end)
      order by o.order_no desc
      limit v_page + 1
    )
    select coalesce(jsonb_agg(private.order_card(p.rec, p.auto_minutes) order by p.n)
                      filter (where p.n <= v_page), '[]'::jsonb),
           count(*) > v_page
    into v_orders, v_more
    from page p;
  end if;

  return jsonb_build_object(
    'view', p_view,
    'currency', (select r.currency from public.restaurants r where r.id = p_restaurant),
    'branches', (
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'name', b.name, 'is_main', b.is_main, 'timezone', b.timezone,
               'orders_paused_until', case when b.orders_paused_until > now() then b.orders_paused_until end,
               'auto_cancel_new_minutes', b.auto_cancel_new_minutes,
               'can_update_status', private.can_branch(b.restaurant_id, b.id, 'orders.update_status'),
               'can_pause', private.can_branch(b.restaurant_id, b.id, 'orders.pause'),
               'can_settings', private.can_branch(b.restaurant_id, b.id, 'branch.update'))
             order by b.is_main desc, b.created_at)
      from public.branches b where b.id = any (v_branches)),
    'can_block', private.can_restaurant(p_restaurant, 'customers.block'),
    'counts', (
      select jsonb_build_object(
               'new', count(*) filter (where o.status = 'new'),
               'pending_confirmation', count(*) filter (where o.status = 'pending_confirmation'),
               'accepted', count(*) filter (where o.status = 'accepted'),
               'preparing', count(*) filter (where o.status = 'preparing'),
               'ready', count(*) filter (where o.status = 'ready'),
               'active', count(*))
      from public.orders o
      where o.restaurant_id = p_restaurant and o.branch_id = any (v_branches)
        and o.status in ('new', 'pending_confirmation', 'accepted', 'preparing', 'ready')),
    -- numbers of the orders nobody has answered yet: the open board rings when one appears
    'new_numbers', (
      select coalesce(jsonb_agg(o.order_no order by o.order_no), '[]'::jsonb)
      from public.orders o
      where o.restaurant_id = p_restaurant and o.branch_id = any (v_branches) and o.status = 'new'),
    'version', private.board_version(p_restaurant, v_branches),
    'orders', v_orders,
    'has_more', v_more,
    'now', now());
end
$$;

-- What the open board polls every few seconds: a fingerprint, compared with the one it shows.
create or replace function public.orders_board_version(p_restaurant uuid, p_branch uuid default null) returns text
language sql stable security definer set search_path = '' as $$
  select private.board_version(p_restaurant, private.assert_branches(p_restaurant, p_branch, 'orders.read'))
$$;

-- One order with everything: the receipt with the customer's details, the steps so far (and who
-- took them), what can happen next, and how often this phone number ordered before.
create or replace function public.order_get(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  o public.orders%rowtype;
  b public.branches%rowtype;
begin
  select * into o from public.orders where id = p_order;
  if not found
     or not private.can_branch(o.restaurant_id, o.branch_id, 'orders.read')
     or (not private.is_platform_admin()
         and exists (select 1 from public.restaurants r where r.id = o.restaurant_id and r.archived_at is not null)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into b from public.branches where id = o.branch_id;

  return private.order_receipt(o.id, true) || jsonb_build_object(
    'restaurant_id', o.restaurant_id,
    'status_changed_at', o.status_changed_at,
    'accepted_at', o.accepted_at,
    'ready_at', o.ready_at,
    'completed_at', o.completed_at,
    'cancelled_at', o.cancelled_at,
    'cancel_reason', o.cancel_reason,
    'cancelled_by', o.cancelled_by,
    'anonymized', o.anonymized_at is not null,
    'timezone', b.timezone,
    'auto_cancel_at', case when o.status = 'new'
                           then o.placed_at + make_interval(mins => b.auto_cancel_new_minutes) end,
    'next', (select coalesce(jsonb_agg(t.s order by t.n), '[]'::jsonb)
             from unnest(array['pending_confirmation', 'accepted', 'preparing', 'ready', 'completed', 'cancelled'])
                  with ordinality t(s, n)
             where private.order_transition_allowed(o.status, t.s)),
    'can', jsonb_build_object(
      'update_status', private.can_branch(o.restaurant_id, o.branch_id, 'orders.update_status'),
      'block', private.can_restaurant(o.restaurant_id, 'customers.block')),
    'blocked', o.customer_phone is not null and exists (
      select 1 from public.blocked_customers bc
      where bc.restaurant_id = o.restaurant_id and bc.phone = o.customer_phone),
    -- orders from the same number, in the branches this user may see (demonstrations left out)
    'customer_orders', case when o.customer_phone is not null then (
      select jsonb_build_object(
               'total', count(*),
               'completed', count(*) filter (where x.status = 'completed'),
               'cancelled', count(*) filter (where x.status = 'cancelled'),
               'first_at', min(x.placed_at))
      from public.orders x
      where x.restaurant_id = o.restaurant_id and x.customer_phone = o.customer_phone and not x.is_demo
        and (private.is_platform_admin() or x.branch_id in (select private.branch_ids_with('orders.read')))) end,
    'history', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'from', h.from_status,
               'to', h.to_status,
               'at', h.changed_at,
               'reason', h.reason,
               'actor', case when h.actor_kind <> 'staff' then h.actor_kind
                             when m.user_id is not null then 'member'
                             else 'platform' end,
               'actor_name', case when h.actor_kind = 'staff' and m.user_id is not null then p.full_name end)
             order by h.changed_at, h.id), '[]'::jsonb)
      from public.order_status_history h
      left join lateral (select ru.user_id from public.restaurant_users ru
                         where ru.restaurant_id = o.restaurant_id and ru.user_id = h.actor_id
                         limit 1) m on true
      left join public.profiles p on p.id = m.user_id
      where h.order_id = o.id));
end
$$;

-- The customer's confirmation page also says why an order was cancelled, when the reason is one of
-- the listed ones (never the staff's own words).
create or replace function public.get_order_confirmation(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_receipt(o.id, false)
         || jsonb_build_object('cancel_reason',
              case when o.cancel_reason = any (private.cancel_reason_codes()) then o.cancel_reason end)
  from public.orders o
  where o.public_token = p_token and length(p_token) >= 32
$$;

------------------------------------------------------------------------------
-- Blocked phone numbers (the restaurant's own list; place_order refuses them)
------------------------------------------------------------------------------

create or replace function public.customers_block(p_restaurant uuid, p_phone text, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := btrim(coalesce(p_phone, ''));
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform private.assert_can_restaurant(p_restaurant, 'customers.block');
  if not private.is_e164(v_phone) then
    perform private.validation_error('INVALID_PHONE', 'phone');
  end if;
  if length(v_reason) > 200 then
    perform private.validation_error('TEXT_TOO_LONG', 'reason');
  end if;
  insert into public.blocked_customers (restaurant_id, phone, reason, created_by)
  values (p_restaurant, v_phone, v_reason, (select auth.uid()))
  on conflict (restaurant_id, phone) do update
    set reason = coalesce(excluded.reason, public.blocked_customers.reason);
end
$$;

create or replace function public.customers_unblock(p_restaurant uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'customers.block');
  delete from public.blocked_customers
  where restaurant_id = p_restaurant and phone = btrim(coalesce(p_phone, ''));
end
$$;

create or replace function public.customers_list_blocked(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'customers.block');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'phone', bc.phone,
             'reason', bc.reason,
             'created_at', bc.created_at,
             'created_by', p.full_name)
           order by bc.created_at desc, bc.phone)
    from public.blocked_customers bc
    left join public.profiles p on p.id = bc.created_by
    where bc.restaurant_id = p_restaurant), '[]'::jsonb);
end
$$;

------------------------------------------------------------------------------
-- The auto-cancel window of a branch ('new' orders nobody confirmed)
------------------------------------------------------------------------------

create or replace function public.branch_set_auto_cancel(p_branch uuid, p_minutes int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_branch(p_branch, 'branch.update');
  if p_minutes is null or p_minutes not between 15 and 2880 then
    perform private.validation_error('INVALID_NUMBER', 'auto_cancel_minutes');
  end if;
  update public.branches set auto_cancel_new_minutes = p_minutes where id = p_branch;
end
$$;

------------------------------------------------------------------------------
-- Visitor events (restaurant page -> POST /api/v1/events -> this function, server only)
------------------------------------------------------------------------------

-- p: {restaurant_id, branch_id?, session_hash, limit_key, events: [{event, product_id?, source?, locale?}]}.
-- session_hash is the server's keyed hash of a random id the browser renews every day; limit_key is
-- the keyed hash of the visitor's address. Neither can be turned back into a person. Events that
-- do not fit are dropped rather than refused: statistics must never break the page.
-- Returns the number of events kept, or -1 when the address is over its limit.
create or replace function public.record_storefront_events(p jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := private.try_uuid(p ->> 'restaurant_id');
  v_session text := p ->> 'session_hash';
  v_key text := p ->> 'limit_key';
  v_events jsonb := p -> 'events';
  v_branch uuid;
  v_count int;
begin
  if v_restaurant is null or v_key is null
     or coalesce(v_session, '') !~ '^[0-9a-f]{16,128}$'
     or jsonb_typeof(v_events) is distinct from 'array'
     or jsonb_array_length(v_events) not between 1 and 20 then
    return 0;
  end if;
  if private.restaurant_public_mode(v_restaurant) = 'off' then
    return 0;
  end if;
  if not private.hit_rate_limit('events:' || v_key, 120, 600) then
    return -1;
  end if;

  select b.id into v_branch
  from public.branches b
  where b.restaurant_id = v_restaurant
  order by (b.id = private.try_uuid(p ->> 'branch_id')) desc nulls last, b.is_main desc, b.created_at
  limit 1;

  insert into public.analytics_events (restaurant_id, branch_id, session_hash, event, product_id, source, locale)
  select v_restaurant, v_branch, v_session, e ->> 'event',
         (select pr.id from public.products pr
          where pr.restaurant_id = v_restaurant and pr.id = private.try_uuid(e ->> 'product_id')),
         case when coalesce(e ->> 'source', '') ~ '^[a-z0-9][a-z0-9_-]{0,39}$' then e ->> 'source' end,
         case when e ->> 'locale' in ('ar', 'he', 'en') then e ->> 'locale' end
  from jsonb_array_elements(v_events) e
  where jsonb_typeof(e) = 'object'
    and e ->> 'event' in ('menu_view', 'product_view', 'add_to_cart', 'checkout_start', 'whatsapp_open');
  get diagnostics v_count = row_count;
  return v_count;
end
$$;


------------------------------------------------------------------------------
-- Statistics
------------------------------------------------------------------------------

-- Days p_from..p_to (inclusive) in the branch's time zone. Orders count from the moment they are
-- placed; "confirmed" means the restaurant accepted the order and did not cancel it later, and
-- sales and the average order use confirmed orders only. Demonstration orders never count.
-- analytics.read gives everything for its branches; the menu manager's analytics.products gives
-- the products table only (scope 'products': quantities, no money).
create or replace function public.dashboard_stats(p_restaurant uuid, p_from date, p_to date, p_branch uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_branches uuid[];
  v_scope text := 'full';
  v_every_branch boolean;
  v_tz text;
  v_start timestamptz;
  v_end timestamptz;
  v_result jsonb;
begin
  select array_agg(b.id order by b.is_main desc, b.created_at) into v_branches
  from public.branches b
  join public.restaurants r on r.id = b.restaurant_id
  where b.restaurant_id = p_restaurant
    and (p_branch is null or b.id = p_branch)
    and (r.archived_at is null or private.is_platform_admin())
    and private.can_branch(p_restaurant, b.id, 'analytics.read');
  if v_branches is null then
    if p_branch is null
       and p_restaurant in (select private.restaurant_ids_any_scope_with('analytics.products'))
       and exists (select 1 from public.restaurants r where r.id = p_restaurant and r.archived_at is null) then
      v_scope := 'products';
      select array_agg(b.id order by b.is_main desc, b.created_at) into v_branches
      from public.branches b where b.restaurant_id = p_restaurant;
    end if;
    if v_branches is null then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  -- events recorded without a branch belong to the whole restaurant
  v_every_branch := p_branch is null
    and cardinality(v_branches) = (select count(*) from public.branches b where b.restaurant_id = p_restaurant);

  select b.timezone into v_tz from public.branches b where b.id = v_branches[1];
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 366
     or p_to > (now() at time zone v_tz)::date + 1 then
    perform private.validation_error('INVALID_PERIOD', 'period');
  end if;
  v_start := p_from::timestamp at time zone v_tz;
  v_end := (p_to + 1)::timestamp at time zone v_tz;

  with o as (
    select o.id, o.status, o.type, o.total, o.cancelled_by, o.placed_at,
           (o.accepted_at is not null and o.status <> 'cancelled') as confirmed,
           (o.placed_at at time zone v_tz)::date as day
    from public.orders o
    where o.restaurant_id = p_restaurant
      and o.branch_id = any (v_branches)
      and not o.is_demo
      and o.placed_at >= v_start and o.placed_at < v_end
  ),
  e as (
    select ev.event, ev.session_hash, ev.source, (ev.occurred_at at time zone v_tz)::date as day
    from public.analytics_events ev
    where v_scope = 'full'
      and ev.restaurant_id = p_restaurant
      and (ev.branch_id = any (v_branches) or (v_every_branch and ev.branch_id is null))
      and ev.occurred_at >= v_start and ev.occurred_at < v_end
  ),
  ranked as (
    select i.product_id,
           (array_agg(i.product_name order by o.placed_at desc))[1] as snapshot,
           sum(i.quantity)::int as quantity,
           sum(i.line_total) as sales,
           count(distinct i.order_id)::int as orders
    from public.order_items i
    join o on o.id = i.order_id
    where o.confirmed
    group by i.product_id
    order by sum(i.quantity) desc, sum(i.line_total) desc, i.product_id
    limit 10
  )
  select jsonb_build_object(
      'scope', v_scope,
      'from', p_from,
      'to', p_to,
      'timezone', v_tz,
      'currency', (select r.currency from public.restaurants r where r.id = p_restaurant),
      'top_products', coalesce((
        select jsonb_agg(jsonb_build_object(
                   'product_id', t.product_id,
                   'name', coalesce((select p.name from public.products p where p.id = t.product_id), t.snapshot),
                   'quantity', t.quantity,
                   'orders', t.orders)
                 || case when v_scope = 'full' then jsonb_build_object('sales', t.sales) else '{}'::jsonb end
                 order by t.quantity desc, t.sales desc, t.product_id)
        from ranked t), '[]'::jsonb))
    || case when v_scope <> 'full' then '{}'::jsonb else jsonb_build_object(
      'orders', (
        select jsonb_build_object(
                 'placed', count(*),
                 'confirmed', count(*) filter (where o.confirmed),
                 'completed', count(*) filter (where o.status = 'completed'),
                 'cancelled', count(*) filter (where o.status = 'cancelled'),
                 'auto_cancelled', count(*) filter (where o.cancelled_by = 'system'),
                 'open', count(*) filter (where o.status in ('new', 'pending_confirmation', 'accepted', 'preparing', 'ready')),
                 'delivery', count(*) filter (where o.confirmed and o.type = 'delivery'),
                 'pickup', count(*) filter (where o.confirmed and o.type = 'pickup'),
                 'sales', coalesce(sum(o.total) filter (where o.confirmed), 0),
                 'average', round(avg(o.total) filter (where o.confirmed), 2),
                 'by_status', coalesce((select jsonb_object_agg(s.status, s.n)
                                        from (select o2.status, count(*) as n from o o2 group by o2.status) s),
                                       '{}'::jsonb))
        from o),
      'visits', (
        select jsonb_build_object(
                 'visitors', count(distinct e.session_hash),
                 'menu_views', count(*) filter (where e.event = 'menu_view'),
                 'product_views', count(*) filter (where e.event = 'product_view'),
                 'add_to_cart', count(*) filter (where e.event = 'add_to_cart'),
                 'checkout_visitors', count(distinct e.session_hash) filter (where e.event = 'checkout_start'),
                 'whatsapp_opens', count(*) filter (where e.event = 'whatsapp_open'))
        from e),
      'sources', coalesce((
        select jsonb_agg(jsonb_build_object('source', s.source, 'visitors', s.visitors) order by s.visitors desc, s.source)
        from (select coalesce(e.source, 'direct') as source, count(distinct e.session_hash)::int as visitors
              from e where e.event = 'menu_view'
              group by 1 order by 2 desc, 1 limit 8) s), '[]'::jsonb),
      'daily', (
        select jsonb_agg(jsonb_build_object(
                   'day', d.day,
                   'visitors', coalesce(ev.visitors, 0),
                   'placed', coalesce(od.placed, 0),
                   'confirmed', coalesce(od.confirmed, 0),
                   'sales', coalesce(od.sales, 0))
                 order by d.day)
        from (select g::date as day from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) d
        left join (select o.day, count(*)::int as placed, count(*) filter (where o.confirmed)::int as confirmed,
                          coalesce(sum(o.total) filter (where o.confirmed), 0) as sales
                   from o group by o.day) od on od.day = d.day
        left join (select e.day, count(distinct e.session_hash)::int as visitors
                   from e group by e.day) ev on ev.day = d.day)) end
  into v_result;
  return v_result;
end
$$;

------------------------------------------------------------------------------
-- The dashboard's restaurant: what the orders and statistics sections need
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
                      when r.id in (select private.restaurant_ids_any_scope_with('analytics.products')) then 'products' end),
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
-- Keeping visitor events for 400 days (a year of statistics plus a margin)
------------------------------------------------------------------------------

create or replace function private.purge_analytics_events(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v int;
begin
  delete from public.analytics_events where occurred_at < p_now - interval '400 days';
  get diagnostics v = row_count;
  return v;
end
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('analytics-events-retention', '23 3 * * *', 'select private.purge_analytics_events()');
  end if;
end
$$;

------------------------------------------------------------------------------
-- Grants
------------------------------------------------------------------------------

revoke all on function
  private.assert_branches(uuid, uuid, text), private.can_any_branch(uuid, text), private.cancel_reason_codes(),
  private.order_lines(uuid), private.order_card(public.orders, int), private.board_version(uuid, uuid[]),
  private.purge_analytics_events(timestamptz)
from public;
grant execute on function private.purge_analytics_events(timestamptz) to service_role;

grant execute on function
  public.orders_board(uuid, uuid, text, bigint, text),
  public.orders_board_version(uuid, uuid),
  public.order_get(uuid),
  public.customers_block(uuid, text, text),
  public.customers_unblock(uuid, text),
  public.customers_list_blocked(uuid),
  public.branch_set_auto_cancel(uuid, int),
  public.dashboard_stats(uuid, date, date, uuid)
to authenticated;

-- visitor events arrive through the server's route only (it hashes the visit and the address)
revoke all on function public.record_storefront_events(jsonb) from public, anon, authenticated;
grant execute on function public.record_storefront_events(jsonb) to service_role;
