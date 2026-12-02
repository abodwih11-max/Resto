-- place_order: server-side pricing, validation, snapshots, idempotency and numbering.
-- Menu of A (fixtures): burger regular 45 / double 59, extras (0..2): cheese +5, bacon +7,
-- drink (exactly 1): cola +0, juice +3; fries 18; branch A1 minimum 30; zone A1 fee 15.

select tests.as_service();

-- The example from the plan: 2 x double burger with cheese = 128, 1 x fries = 18, delivery 15 -> 161
create temp table r on commit drop as
select public.place_order(tests.order_json(jsonb_build_object(
  'type', 'delivery', 'payment_method', 'cash_on_delivery', 'zone_id', tests.id('zone_a1'),
  'address', 'القدس، شارع صلاح الدين 10',
  'items', jsonb_build_array(
    jsonb_build_object('product_id', tests.id('burger_a'), 'variant_id', tests.id('double_a'), 'quantity', 2,
                       'addon_ids', jsonb_build_array(tests.id('cheese_a'), tests.id('cola_a')),
                       'unit_price', 1, 'price', 1, 'total', 1),
    jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 1))))) as receipt;

select tests.eq((select (receipt ->> 'subtotal')::numeric from r), 146.00, 'subtotal computed from the database (128 + 18)');
select tests.eq((select (receipt ->> 'delivery_fee')::numeric from r), 15.00, 'delivery fee comes from the zone');
select tests.eq((select (receipt ->> 'total')::numeric from r), 161.00, 'total 161 matches the plan example');
select tests.eq((select (receipt -> 'lines' -> 0 ->> 'unit_price')::numeric from r), 59.00,
  'prices sent by the browser are ignored (unit price = double size 59)');
select tests.eq((select (receipt -> 'lines' -> 0 ->> 'line_total')::numeric from r), 128.00, 'line total (59 + 5) x 2');
select tests.eq((select receipt ->> 'order_no' from r), '1001', 'first order of a restaurant is number 1001');
select tests.eq((select receipt ->> 'status' from r), 'new', 'a new order starts as new');
select tests.eq((select length(receipt ->> 'public_token') from r), 36, 'confirmation token is 144 random bits');
select tests.eq((select receipt -> 'branch' ->> 'whatsapp_e164' from r), '+972500000001', 'the WhatsApp number comes from the chosen branch');
select tests.eq((select count(*)::int from public.order_item_options), 2, 'both options were stored');
select tests.eq((select to_status from public.order_status_history), 'new', 'history starts with the customer placing the order');

-- Numbering is per restaurant
select tests.eq((public.place_order(tests.order_json()) ->> 'order_no'), '1002', 'second order of A is 1002');
select tests.eq((public.place_order(tests.order_json(jsonb_build_object(
  'restaurant_slug', 'rest-b', 'branch_id', tests.id('branch_b1'), 'customer_phone', '+972502222222',
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_b'), 'quantity', 1)))))
  ->> 'order_no'), '1001', 'restaurant B has its own numbering');

-- Idempotency: the same checkout retried returns the same order
create temp table again on commit drop as select tests.order_json(jsonb_build_object(
  'customer_phone', '+972503333333', 'client_request_id', gen_random_uuid())) as body;
select tests.eq(
  (select public.place_order(body) ->> 'order_id' from again),
  (select public.place_order(body) ->> 'order_id' from again),
  'a retried checkout returns the same order');
select tests.eq((select count(*)::int from public.orders where customer_phone = '+972503333333'), 1,
  'the retry did not create a second order');

-- Validation errors
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_a'), 'quantity', 1,
    'addon_ids', jsonb_build_array(tests.id('cola_a'))))))),
  'RO001', 'VARIANT_REQUIRED', 'a product with sizes requires a size');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_a'), 'variant_id', tests.id('double_a'),
    'quantity', 1))))),
  'RO001', 'INVALID_OPTIONS', 'a required group (drink) must be chosen');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_a'), 'variant_id', tests.id('double_a'),
    'quantity', 1, 'addon_ids', jsonb_build_array(tests.id('cola_a'), tests.id('juice_a'))))))),
  'RO001', 'INVALID_OPTIONS', 'no more than the group maximum (one drink)');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 2,
    'addon_ids', jsonb_build_array(tests.id('cheese_a'))))))),
  'RO001', 'INVALID_OPTIONS', 'an add-on must belong to a group linked to this product');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 2,
    'variant_id', tests.id('double_a')))))),
  'RO001', 'INVALID_VARIANT', 'a size of another product is refused');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('soldout_a'), 'quantity', 3))))),
  'RO001', 'ITEM_UNAVAILABLE', 'a sold-out product is refused');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('hidden_a'), 'quantity', 3))))),
  'RO001', 'ITEM_UNAVAILABLE', 'a product in a hidden category is refused');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_b'), 'quantity', 1))))),
  'RO001', 'ITEM_UNAVAILABLE', 'a product of another restaurant is refused');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 21))))),
  'RO001', 'INVALID_QUANTITY', 'quantity is limited to 20 per line');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 1))))),
  'RO001', 'BELOW_MINIMUM', 'subtotal 18 is below the branch minimum 30');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'type', 'delivery', 'payment_method', 'cash_on_delivery', 'zone_id', tests.id('zone_a2'), 'address', 'عنوان كامل'))),
  'RO001', 'ZONE_NOT_SERVED', 'a zone of another branch is refused');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'type', 'delivery', 'payment_method', 'cash_on_delivery', 'zone_id', tests.id('zone_a1')))),
  'RO001', 'ADDRESS_REQUIRED', 'delivery needs an address');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'payment_method', 'cash_on_delivery'))),
  'RO001', 'INVALID_PAYMENT_METHOD', 'pickup is paid at the restaurant');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'customer_phone', '0501234567'))),
  'RO001', 'INVALID_PHONE', 'phone must be in international format');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'branch_id', tests.id('branch_b1')))),
  'RO001', 'BRANCH_NOT_FOUND', 'a branch of another restaurant is refused');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object('items', '[]'::jsonb))),
  'RO001', 'EMPTY_CART', 'an empty cart is refused');

-- Availability of the branch
select tests.as_superuser();
update public.branches set orders_paused_until = now() + interval '30 minutes' where id = tests.id('branch_a1');
select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json()), 'RO001', 'ORDERS_PAUSED',
  'orders paused by the restaurant are refused');
select tests.as_superuser();
update public.branches set orders_paused_until = null, temp_closed_until = now() + interval '1 hour'
  where id = tests.id('branch_a1');
select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json()), 'RO001', 'BRANCH_CLOSED',
  'a temporarily closed branch refuses orders');
select tests.as_superuser();
update public.branches set temp_closed_until = null where id = tests.id('branch_a1');
insert into public.branch_closures (restaurant_id, branch_id, starts_at, ends_at)
  values (tests.id('rest_a'), tests.id('branch_a1'), now() - interval '1 hour', now() + interval '1 day');
select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json()), 'RO001', 'BRANCH_CLOSED',
  'a holiday closure refuses orders');
select tests.as_superuser();
delete from public.branch_closures;
delete from public.opening_hours where branch_id = tests.id('branch_a1');
select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json()), 'RO001', 'BRANCH_CLOSED',
  'outside opening hours orders are refused');
select tests.as_superuser();
insert into public.opening_hours (restaurant_id, branch_id, day_of_week, opens_at, closes_at)
select tests.id('rest_a'), tests.id('branch_a1'), d, '00:00', '24:00' from generate_series(0, 6) d;

-- Overnight shift: 18:00 to 02:00 is one working night
update public.branches set timezone = 'UTC' where id = tests.id('branch_a2');
delete from public.opening_hours where branch_id = tests.id('branch_a2');
insert into public.opening_hours (restaurant_id, branch_id, day_of_week, opens_at, closes_at)
  values (tests.id('rest_a'), tests.id('branch_a2'), 5, '18:00', '02:00');   -- Friday night
select tests.ok(private.is_branch_open(tests.id('branch_a2'), '2026-12-04 23:30+00'), 'open Friday 23:30');
select tests.ok(private.is_branch_open(tests.id('branch_a2'), '2026-12-05 01:30+00'), 'still open Saturday 01:30 (same night)');
select tests.ok(not private.is_branch_open(tests.id('branch_a2'), '2026-12-05 02:00+00'), 'closed at 02:00');
select tests.ok(not private.is_branch_open(tests.id('branch_a2'), '2026-12-04 17:59+00'), 'closed before 18:00');

-- Abuse controls
insert into public.blocked_customers (restaurant_id, phone) values (tests.id('rest_a'), '+972509999999');
select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'customer_phone', '+972509999999'))),
  'RO001', 'ORDERING_BLOCKED', 'a blocked number cannot order');
select public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972507777777')));
select public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972507777777')));
select public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972507777777')));
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'customer_phone', '+972507777777'))),
  'RO001', 'TOO_MANY_OPEN_ORDERS', 'a fourth unconfirmed order from the same phone is refused');

-- Restaurant status
select tests.as_superuser();
update public.subscriptions set status = 'pending_payment', current_period_start = null, current_period_end = null
  where restaurant_id = tests.id('rest_a');
select tests.as_service();
select tests.ok((public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972508888888'))) ->> 'is_demo')::boolean,
  'while Pending Payment, orders are demonstrations');
select tests.as_superuser();
update public.subscriptions set status = 'suspended', overdue_since = current_date - 20
  where restaurant_id = tests.id('rest_a');
select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'customer_phone', '+972508888881'))),
  'RO001', 'RESTAURANT_UNAVAILABLE', 'a suspended restaurant takes no orders');
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
  'restaurant_slug', 'no-such-place'))),
  'RO001', 'RESTAURANT_UNAVAILABLE', 'an unknown restaurant takes no orders');

-- Frozen snapshots: even the database owner cannot rewrite an order
select tests.as_superuser();
update public.product_variants set price = 99 where id = tests.id('double_a');
select tests.eq((select (receipt -> 'lines' -> 0 ->> 'unit_price')::numeric from r), 59.00,
  'a later menu price change does not touch the stored order');
select tests.eq((select unit_price from public.order_items where order_id = (select (receipt ->> 'order_id')::uuid from r) and line_no = 1),
  59.00, 'the stored line keeps the price of the moment of ordering');
select tests.throws(format('update public.order_items set unit_price = 1 where order_id = %L', (select receipt ->> 'order_id' from r)),
  'RF001', null, 'order lines cannot be edited');
select tests.throws(format('update public.orders set total = 1 where id = %L', (select receipt ->> 'order_id' from r)),
  'RF001', null, 'order totals cannot be edited');
select tests.throws(format('update public.orders set customer_phone = %L where id = %L', '+972500000000', (select receipt ->> 'order_id' from r)),
  'RF001', null, 'customer data changes only through anonymization');
select tests.throws(format('delete from public.orders where id = %L', (select receipt ->> 'order_id' from r)),
  'RA001', null, 'orders are never deleted');
select tests.throws('delete from public.order_status_history', 'RA001', null, 'order history is append-only');

-- Signed-in users cannot call place_order either (server only)
select tests.as_user(tests.id('owner_a'));
select tests.throws(format('select public.place_order(%L)', tests.order_json()), '42501', null,
  'even the owner cannot bypass the server route');
