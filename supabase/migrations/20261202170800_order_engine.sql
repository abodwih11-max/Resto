-- Order engine.
--
-- public.place_order(p)              service_role only. Our server route calls it after its own
--                                     per-IP limit and bot checks. Prices come ONLY from the
--                                     database; the browser sends ids and quantities.
-- public.set_order_status(...)       staff with orders.update_status on the order's branch.
-- public.set_orders_paused(...)      staff with orders.pause on the branch.
-- public.get_order_confirmation(t)   anyone holding the unguessable token (customer page).
-- public.consume_rate_limit(...)     service_role only (server-side limits that must survive
--                                     a failed request).
-- private.auto_cancel_orders(now)    cron: 'new' orders untouched for the branch's window.

------------------------------------------------------------------------------
-- Small helpers
------------------------------------------------------------------------------

create or replace function private.try_uuid(v text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return v::uuid;
exception when others then
  return null;
end
$$;

create or replace function private.order_error(p_key text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception '%', p_key using errcode = 'RO001', detail = p_detail::text;
end
$$;

-- Fixed-window counter shared by every server instance. Returns false when over the limit.
create or replace function private.hit_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits int;
begin
  insert into private.rate_limits as rl (key, window_start, hits)
  values (p_key, v_start, 1)
  on conflict (key, window_start) do update set hits = rl.hits + 1
  returning rl.hits into v_hits;
  return v_hits <= p_limit;
end
$$;

-- Gap-free per-scope counter: concurrent callers queue on the row lock.
create or replace function private.next_number(p_scope text, p_restaurant uuid, p_first bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v bigint;
begin
  insert into private.number_sequences as s (scope, restaurant_id, next_value)
  values (p_scope, p_restaurant, p_first + 1)
  on conflict on constraint number_sequences_key do update set next_value = s.next_value + 1
  returning s.next_value - 1 into v;
  return v;
end
$$;

-- Open = within a shift of the branch's own time zone, not temporarily closed, not in a closure.
create or replace function private.is_branch_open(p_branch uuid, p_at timestamptz) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz text;
  v_closed_until timestamptz;
  v_local timestamp;
  v_dow int;
  v_time time;
begin
  select b.timezone, b.temp_closed_until into v_tz, v_closed_until
  from public.branches b where b.id = p_branch;
  if not found then
    return false;
  end if;
  if v_closed_until is not null and v_closed_until > p_at then
    return false;
  end if;
  if exists (select 1 from public.branch_closures c
             where c.branch_id = p_branch and p_at >= c.starts_at and p_at < c.ends_at) then
    return false;
  end if;
  v_local := p_at at time zone v_tz;
  v_dow := extract(dow from v_local)::int;
  v_time := v_local::time;
  return exists (
    select 1 from public.opening_hours h
    where h.branch_id = p_branch
      and (
        (h.closes_at > h.opens_at and h.day_of_week = v_dow
           and v_time >= h.opens_at and v_time < h.closes_at)
        or (h.closes_at < h.opens_at and (
             (h.day_of_week = v_dow and v_time >= h.opens_at)
          or (h.day_of_week = (v_dow + 6) % 7 and v_time < h.closes_at)))
      ));
end
$$;

-- Everything the server needs to build the WhatsApp message and the confirmation page.
create or replace function private.order_receipt(p_order uuid, p_include_personal boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'order_id', o.id,
    'order_no', o.order_no,
    'public_token', o.public_token,
    'status', o.status,
    'is_demo', o.is_demo,
    'type', o.type,
    'locale', o.locale,
    'currency', o.currency,
    'subtotal', o.subtotal,
    'discount', o.discount,
    'delivery_fee', o.delivery_fee,
    'total', o.total,
    'payment_method', o.payment_method,
    'placed_at', o.placed_at,
    'restaurant', jsonb_build_object('slug', r.slug::text, 'name', r.name),
    'branch', jsonb_build_object('id', b.id, 'name', b.name, 'whatsapp_e164', b.whatsapp_e164,
                                 'prep_minutes', b.prep_minutes),
    'zone', case when z.id is not null then jsonb_build_object('id', z.id, 'name', z.name) end,
    'customer', case when p_include_personal then jsonb_build_object(
                  'name', o.customer_name, 'phone', o.customer_phone,
                  'address', o.address, 'notes', o.notes)
                else jsonb_build_object('name', o.customer_name) end,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
               'line_no', i.line_no,
               'product_name', i.product_name,
               'variant_name', i.variant_name,
               'quantity', i.quantity,
               'unit_price', i.unit_price,
               'options_total', i.options_total,
               'line_total', i.line_total,
               'note', i.note,
               'options', coalesce((
                 select jsonb_agg(jsonb_build_object('group_name', x.group_name, 'addon_name', x.addon_name,
                                                     'price', x.price) order by x.id)
                 from public.order_item_options x where x.order_item_id = i.id), '[]'::jsonb))
             order by i.line_no)
      from public.order_items i where i.order_id = o.id), '[]'::jsonb))
  from public.orders o
  join public.restaurants r on r.id = o.restaurant_id
  join public.branches b on b.id = o.branch_id
  left join public.delivery_zones z on z.id = o.zone_id
  where o.id = p_order
$$;

------------------------------------------------------------------------------
-- place_order
------------------------------------------------------------------------------

create or replace function public.place_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := now();
  v_restaurant public.restaurants%rowtype;
  v_branch public.branches%rowtype;
  v_zone public.delivery_zones%rowtype;
  v_mode text;
  v_type text := p ->> 'type';
  v_locale text := coalesce(p ->> 'locale', 'ar');
  v_name text := btrim(coalesce(p ->> 'customer_name', ''));
  v_phone text := btrim(coalesce(p ->> 'customer_phone', ''));
  v_address text := nullif(btrim(coalesce(p ->> 'address', '')), '');
  v_notes text := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_payment text := p ->> 'payment_method';
  v_request uuid := private.try_uuid(p ->> 'client_request_id');
  v_branch_id uuid := private.try_uuid(p ->> 'branch_id');
  v_zone_id uuid := private.try_uuid(nullif(p ->> 'zone_id', ''));
  v_ip_hash text := nullif(p ->> 'ip_hash', '');
  v_items jsonb := p -> 'items';
  v_item jsonb;
  v_line int := 0;
  v_product record;
  v_variant record;
  v_variant_id uuid;
  v_variant_name jsonb;
  v_unit numeric(10, 2);
  v_options_total numeric(10, 2);
  v_options jsonb;
  v_qty int;
  v_note text;
  v_addon_ids uuid[];
  v_raw_addons jsonb;
  v_group record;
  v_count int;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric(10, 2) := 0;
  v_fee numeric(10, 2) := 0;
  v_min numeric(10, 2);
  v_order_id uuid;
begin
  -- 1. request shape
  if v_request is null or v_branch_id is null then
    perform private.order_error('INVALID_REQUEST');
  end if;
  if v_type is null or v_type not in ('delivery', 'pickup') then
    perform private.order_error('INVALID_ORDER_TYPE');
  end if;
  if v_locale not in ('ar', 'he', 'en') then
    v_locale := 'ar';
  end if;
  if length(v_name) not between 2 and 60 then
    perform private.order_error('INVALID_NAME');
  end if;
  if not private.is_e164(v_phone) then
    perform private.order_error('INVALID_PHONE');
  end if;
  if v_notes is not null and length(v_notes) > 500 then
    perform private.order_error('NOTES_TOO_LONG');
  end if;
  if jsonb_typeof(v_items) is distinct from 'array' or jsonb_array_length(v_items) = 0 then
    perform private.order_error('EMPTY_CART');
  end if;
  if jsonb_array_length(v_items) > 50 then
    perform private.order_error('TOO_MANY_ITEMS');
  end if;

  -- 2. restaurant must be live (or demo while Pending Payment)
  select * into v_restaurant from public.restaurants r
  where r.slug = lower(coalesce(p ->> 'restaurant_slug', ''))::extensions.citext;
  if not found then
    perform private.order_error('RESTAURANT_UNAVAILABLE');
  end if;
  v_mode := private.restaurant_public_mode(v_restaurant.id);
  if v_mode = 'off' then
    perform private.order_error('RESTAURANT_UNAVAILABLE');
  end if;

  -- 3. idempotency: the same checkout retried returns the same order
  select o.id into v_order_id from public.orders o
  where o.restaurant_id = v_restaurant.id and o.client_request_id = v_request;
  if found then
    return private.order_receipt(v_order_id, true);
  end if;

  -- 4. abuse controls on persisted orders
  if exists (select 1 from public.blocked_customers bc
             where bc.restaurant_id = v_restaurant.id and bc.phone = v_phone) then
    perform private.order_error('ORDERING_BLOCKED');
  end if;
  select count(*) into v_count from public.orders o
  where o.restaurant_id = v_restaurant.id and o.customer_phone = v_phone
    and o.status in ('new', 'pending_confirmation')
    and o.placed_at > v_now - interval '2 hours';
  if v_count >= 3 then
    perform private.order_error('TOO_MANY_OPEN_ORDERS');
  end if;
  if v_ip_hash is not null and not private.hit_rate_limit('order:ip:' || v_ip_hash, 10, 600) then
    perform private.order_error('RATE_LIMITED');
  end if;

  -- 5. branch must belong to the restaurant and be open now
  select * into v_branch from public.branches b
  where b.id = v_branch_id and b.restaurant_id = v_restaurant.id;
  if not found then
    perform private.order_error('BRANCH_NOT_FOUND');
  end if;
  if v_branch.orders_paused_until is not null and v_branch.orders_paused_until > v_now then
    perform private.order_error('ORDERS_PAUSED', jsonb_build_object('until', v_branch.orders_paused_until));
  end if;
  if not private.is_branch_open(v_branch.id, v_now) then
    perform private.order_error('BRANCH_CLOSED');
  end if;

  -- 6. order type, zone and payment method
  if v_type = 'delivery' then
    if not v_branch.accepts_delivery then
      perform private.order_error('DELIVERY_UNAVAILABLE');
    end if;
    select * into v_zone from public.delivery_zones z
    where z.id = v_zone_id and z.branch_id = v_branch.id
      and z.restaurant_id = v_restaurant.id and z.is_active;
    if not found then
      perform private.order_error('ZONE_NOT_SERVED');
    end if;
    if v_address is null or length(v_address) not between 3 and 300 then
      perform private.order_error('ADDRESS_REQUIRED');
    end if;
    if v_payment is distinct from 'cash_on_delivery' then
      perform private.order_error('INVALID_PAYMENT_METHOD');
    end if;
    v_fee := v_zone.fee;
  else
    if not v_branch.accepts_pickup then
      perform private.order_error('PICKUP_UNAVAILABLE');
    end if;
    if v_payment is distinct from 'cash_at_pickup' then
      perform private.order_error('INVALID_PAYMENT_METHOD');
    end if;
    v_address := null;
  end if;

  -- 7. lines: every price is read from the database, nothing from the request
  for v_item in select value from jsonb_array_elements(v_items) loop
    v_line := v_line + 1;

    v_qty := case when (v_item ->> 'quantity') ~ '^[0-9]{1,3}$' then (v_item ->> 'quantity')::int end;
    if v_qty is null or v_qty not between 1 and 20 then
      perform private.order_error('INVALID_QUANTITY', jsonb_build_object('line', v_line));
    end if;

    select pr.id, pr.name, pr.base_price, pr.is_available into v_product
    from public.products pr
    join public.categories c on c.id = pr.category_id and c.restaurant_id = pr.restaurant_id
    where pr.id = private.try_uuid(v_item ->> 'product_id')
      and pr.restaurant_id = v_restaurant.id
      and pr.deleted_at is null and pr.is_visible
      and c.deleted_at is null and c.is_visible;
    if not found or not v_product.is_available then
      perform private.order_error('ITEM_UNAVAILABLE',
        jsonb_build_object('line', v_line, 'product_id', v_item ->> 'product_id'));
    end if;

    -- size: required when the product has sizes, forbidden otherwise
    if exists (select 1 from public.product_variants v
               where v.product_id = v_product.id and v.deleted_at is null) then
      select v.id, v.name, v.price, v.is_available into v_variant
      from public.product_variants v
      where v.id = private.try_uuid(v_item ->> 'variant_id')
        and v.product_id = v_product.id and v.deleted_at is null;
      if not found then
        perform private.order_error('VARIANT_REQUIRED', jsonb_build_object('line', v_line));
      end if;
      if not v_variant.is_available then
        perform private.order_error('ITEM_UNAVAILABLE', jsonb_build_object('line', v_line));
      end if;
      v_unit := v_variant.price;
      v_variant_id := v_variant.id;
      v_variant_name := v_variant.name;
    else
      if nullif(v_item ->> 'variant_id', '') is not null then
        perform private.order_error('INVALID_VARIANT', jsonb_build_object('line', v_line));
      end if;
      if v_product.base_price is null then
        perform private.order_error('ITEM_UNAVAILABLE', jsonb_build_object('line', v_line));
      end if;
      v_unit := v_product.base_price;
      v_variant_id := null;
      v_variant_name := null;
    end if;

    -- add-ons: distinct, available, from a group linked to THIS product, within min/max
    v_raw_addons := coalesce(v_item -> 'addon_ids', '[]'::jsonb);
    if jsonb_typeof(v_raw_addons) <> 'array' or jsonb_array_length(v_raw_addons) > 30 then
      perform private.order_error('INVALID_OPTIONS', jsonb_build_object('line', v_line));
    end if;
    v_addon_ids := array(select distinct private.try_uuid(x) from jsonb_array_elements_text(v_raw_addons) x);
    if array_position(v_addon_ids, null) is not null
       or cardinality(v_addon_ids) <> jsonb_array_length(v_raw_addons) then
      perform private.order_error('INVALID_OPTIONS', jsonb_build_object('line', v_line));
    end if;
    select count(*) into v_count
    from public.addons a
    join public.addon_groups g on g.id = a.group_id and g.deleted_at is null
    join public.product_addon_groups pag on pag.group_id = g.id and pag.product_id = v_product.id
    where a.id = any (v_addon_ids)
      and a.restaurant_id = v_restaurant.id
      and a.deleted_at is null and a.is_available;
    if v_count <> cardinality(v_addon_ids) then
      perform private.order_error('INVALID_OPTIONS', jsonb_build_object('line', v_line));
    end if;
    for v_group in
      select g.id, g.min_select, g.max_select,
             (select count(*) from public.addons a where a.group_id = g.id and a.id = any (v_addon_ids)) as chosen
      from public.product_addon_groups pag
      join public.addon_groups g on g.id = pag.group_id and g.deleted_at is null
      where pag.product_id = v_product.id
    loop
      if v_group.chosen < v_group.min_select
         or (v_group.max_select is not null and v_group.chosen > v_group.max_select) then
        perform private.order_error('INVALID_OPTIONS', jsonb_build_object(
          'line', v_line, 'group_id', v_group.id, 'min', v_group.min_select, 'max', v_group.max_select));
      end if;
    end loop;
    select coalesce(sum(a.price), 0),
           coalesce(jsonb_agg(jsonb_build_object('addon_id', a.id, 'group_name', g.name,
                                                 'addon_name', a.name, 'price', a.price)
                              order by g.sort_order, a.sort_order), '[]'::jsonb)
      into v_options_total, v_options
    from public.addons a
    join public.addon_groups g on g.id = a.group_id
    where a.id = any (v_addon_ids);

    v_note := nullif(btrim(coalesce(v_item ->> 'note', '')), '');
    if v_note is not null and length(v_note) > 200 then
      perform private.order_error('NOTE_TOO_LONG', jsonb_build_object('line', v_line));
    end if;

    v_lines := v_lines || jsonb_build_object(
      'line_no', v_line, 'product_id', v_product.id, 'product_name', v_product.name,
      'variant_id', v_variant_id, 'variant_name', v_variant_name,
      'unit_price', v_unit, 'options_total', v_options_total, 'quantity', v_qty,
      'line_total', (v_unit + v_options_total) * v_qty, 'note', v_note, 'options', v_options);
    v_subtotal := v_subtotal + (v_unit + v_options_total) * v_qty;
  end loop;

  -- 8. minimum order: the branch minimum and the zone minimum both apply
  v_min := greatest(v_branch.min_order, coalesce(v_zone.min_order, 0));
  if v_subtotal < v_min then
    perform private.order_error('BELOW_MINIMUM', jsonb_build_object('minimum', v_min, 'subtotal', v_subtotal));
  end if;

  -- 9. persist header, lines (snapshots), options and the first history row
  insert into public.orders (
    restaurant_id, branch_id, order_no, client_request_id, type, is_demo,
    customer_name, customer_phone, zone_id, address, payment_method, notes, locale, currency,
    subtotal, discount, delivery_fee, total, placed_at, status_changed_at, ip_hash, ua_hash)
  values (
    v_restaurant.id, v_branch.id, private.next_number('order', v_restaurant.id, 1001), v_request, v_type,
    v_mode = 'demo', v_name, v_phone, case when v_type = 'delivery' then v_zone.id end, v_address,
    v_payment, v_notes, v_locale, v_restaurant.currency,
    v_subtotal, 0, v_fee, v_subtotal + v_fee, v_now, v_now, v_ip_hash, nullif(p ->> 'ua_hash', ''))
  returning id into v_order_id;

  insert into public.order_items (
    restaurant_id, branch_id, order_id, line_no, product_id, product_name, variant_id, variant_name,
    unit_price, options_total, quantity, line_total, note)
  select v_restaurant.id, v_branch.id, v_order_id, (l ->> 'line_no')::smallint, (l ->> 'product_id')::uuid,
         l -> 'product_name', (l ->> 'variant_id')::uuid, nullif(l -> 'variant_name', 'null'::jsonb),
         (l ->> 'unit_price')::numeric, (l ->> 'options_total')::numeric, (l ->> 'quantity')::int,
         (l ->> 'line_total')::numeric, l ->> 'note'
  from jsonb_array_elements(v_lines) l;

  insert into public.order_item_options (
    restaurant_id, branch_id, order_id, order_item_id, addon_id, group_name, addon_name, price)
  select v_restaurant.id, v_branch.id, v_order_id, oi.id, (x ->> 'addon_id')::uuid,
         x -> 'group_name', x -> 'addon_name', (x ->> 'price')::numeric
  from jsonb_array_elements(v_lines) l
  join public.order_items oi on oi.order_id = v_order_id and oi.line_no = (l ->> 'line_no')::smallint
  cross join lateral jsonb_array_elements(l -> 'options') x;

  insert into public.order_status_history (restaurant_id, branch_id, order_id, from_status, to_status, actor_kind)
  values (v_restaurant.id, v_branch.id, v_order_id, null, 'new', 'customer');

  return private.order_receipt(v_order_id, true);
end
$$;

------------------------------------------------------------------------------
-- Status changes
------------------------------------------------------------------------------

create or replace function private.order_transition_allowed(p_from text, p_to text) returns boolean
language sql immutable set search_path = '' as $$
  select (p_from, p_to) in (
    ('new', 'pending_confirmation'), ('new', 'accepted'), ('new', 'cancelled'),
    ('pending_confirmation', 'accepted'), ('pending_confirmation', 'cancelled'),
    ('accepted', 'preparing'), ('accepted', 'cancelled'),
    ('preparing', 'ready'), ('preparing', 'cancelled'),
    ('ready', 'completed'), ('ready', 'cancelled'))
$$;

-- p_expected protects against two staff members acting on the same order at once.
create or replace function public.set_order_status(p_order_id uuid, p_expected text, p_to text, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found or not private.can_branch(o.restaurant_id, o.branch_id, 'orders.update_status') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if o.status <> p_expected then
    raise exception 'STALE_STATUS' using errcode = 'RO003',
      detail = jsonb_build_object('current', o.status)::text;
  end if;
  if not private.order_transition_allowed(o.status, p_to) then
    raise exception 'INVALID_TRANSITION' using errcode = 'RO002',
      detail = jsonb_build_object('from', o.status, 'to', p_to)::text;
  end if;
  if p_to = 'cancelled' and v_reason is null then
    perform private.order_error('REASON_REQUIRED');
  end if;

  update public.orders set
    status = p_to,
    status_changed_at = now(),
    accepted_at = case when p_to = 'accepted' then now() else accepted_at end,
    ready_at = case when p_to = 'ready' then now() else ready_at end,
    completed_at = case when p_to = 'completed' then now() else completed_at end,
    cancelled_at = case when p_to = 'cancelled' then now() else cancelled_at end,
    cancel_reason = case when p_to = 'cancelled' then v_reason else cancel_reason end,
    cancelled_by = case when p_to = 'cancelled' then 'staff' else cancelled_by end
  where id = o.id;

  insert into public.order_status_history (restaurant_id, branch_id, order_id, from_status, to_status,
                                           actor_kind, actor_id, reason)
  values (o.restaurant_id, o.branch_id, o.id, o.status, p_to, 'staff', auth.uid(), v_reason);

  return jsonb_build_object('order_id', o.id, 'status', p_to);
end
$$;

-- Pause new orders on a busy evening (null = resume). The menu stays visible.
create or replace function public.set_orders_paused(p_branch_id uuid, p_until timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid;
begin
  select b.restaurant_id into v_restaurant from public.branches b where b.id = p_branch_id;
  if not found or not private.can_branch(v_restaurant, p_branch_id, 'orders.pause') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_until is not null and p_until > now() + interval '24 hours' then
    perform private.order_error('PAUSE_TOO_LONG');
  end if;
  update public.branches set orders_paused_until = p_until where id = p_branch_id;
end
$$;

create or replace function public.get_order_confirmation(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_receipt(o.id, false)
  from public.orders o
  where o.public_token = p_token and length(p_token) >= 32
$$;

create or replace function public.consume_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean
language sql security definer set search_path = '' as $$
  select private.hit_rate_limit(p_key, p_limit, p_window_seconds)
$$;

------------------------------------------------------------------------------
-- System job: cancel 'new' orders nobody confirmed in time (keeps statistics honest)
------------------------------------------------------------------------------
create or replace function private.auto_cancel_orders(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  with stale as (
    select o.id, o.restaurant_id, o.branch_id
    from public.orders o
    join public.branches b on b.id = o.branch_id
    where o.status = 'new'
      and o.placed_at < p_now - make_interval(mins => b.auto_cancel_new_minutes)
    for update of o skip locked
  ), cancelled as (
    update public.orders o set
      status = 'cancelled', status_changed_at = p_now, cancelled_at = p_now,
      cancel_reason = 'not_confirmed', cancelled_by = 'system'
    from stale s where o.id = s.id
    returning o.id, o.restaurant_id, o.branch_id
  )
  insert into public.order_status_history (restaurant_id, branch_id, order_id, from_status, to_status,
                                           actor_kind, reason, changed_at)
  select c.restaurant_id, c.branch_id, c.id, 'new', 'cancelled', 'system', 'not_confirmed', p_now
  from cancelled c;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

------------------------------------------------------------------------------
-- Execute grants
------------------------------------------------------------------------------
revoke all on function public.place_order(jsonb) from public, anon, authenticated;
revoke all on function public.consume_rate_limit(text, int, int) from public, anon, authenticated;
revoke all on function public.set_order_status(uuid, text, text, text) from public, anon;
revoke all on function public.set_orders_paused(uuid, timestamptz) from public, anon;
revoke all on function public.get_order_confirmation(text) from public;

grant execute on function public.place_order(jsonb) to service_role;
grant execute on function public.consume_rate_limit(text, int, int) to service_role;
grant execute on function public.set_order_status(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.set_orders_paused(uuid, timestamptz) to authenticated, service_role;
grant execute on function public.get_order_confirmation(text) to anon, authenticated, service_role;
revoke all on function private.auto_cancel_orders(timestamptz) from public;
grant execute on function private.auto_cancel_orders(timestamptz) to service_role;
