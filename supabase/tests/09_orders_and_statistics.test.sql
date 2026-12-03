-- Milestone 6: the orders board, an order's page, blocked numbers, the auto-cancel window, and the
-- statistics with the visitor events that feed them.

select tests.as_service();
create temp table o on commit drop as
select (public.place_order(tests.order_json()) ->> 'order_id')::uuid as a1_done,
       (public.place_order(tests.order_json(jsonb_build_object(
          'customer_phone', '+972502222222', 'customer_name', 'سارة'))) ->> 'order_id')::uuid as a1_cancel,
       (public.place_order(tests.order_json(jsonb_build_object(
          'customer_phone', '+972503333333',
          'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 2)))))
        ->> 'order_id')::uuid as a1_new,
       (public.place_order(tests.order_json(jsonb_build_object(
          'branch_id', tests.id('branch_a2'), 'customer_phone', '+972504444444',
          'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 1)))))
        ->> 'order_id')::uuid as a2_new,
       (public.place_order(tests.order_json(jsonb_build_object(
          'restaurant_slug', 'rest-b', 'branch_id', tests.id('branch_b1'), 'customer_phone', '+972505555555',
          'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_b'), 'quantity', 1)))))
        ->> 'order_id')::uuid as b1;
grant select on o to authenticated, anon;

select tests.as_superuser();
create temp table saved (name text primary key, value text) on commit drop;
grant all on saved to authenticated, anon, service_role;
-- the restaurants' "today", in their time zone, and the customers' confirmation links
insert into saved values ('today', (now() at time zone 'Asia/Jerusalem')::date::text);
insert into saved select 'token_' || n, public_token
from o cross join lateral (values ('a1_cancel', a1_cancel), ('a1_new', a1_new), ('a2_new', a2_new)) v(n, id)
join public.orders on orders.id = v.id;

------------------------------------------------------------------------------
-- The board: who sees which orders
------------------------------------------------------------------------------

select tests.as_anon();
select tests.throws(format('select public.orders_board(%L)', tests.id('rest_a')), '42501', null,
  'visitors cannot open an orders board');
select tests.throws(format('select public.orders_board_version(%L)', tests.id('rest_a')), '42501', null,
  'nor poll one');

select tests.as_user(tests.id('owner_a'));
select tests.eq(
  (select array_agg(x ->> 'id' order by n)
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') with ordinality t(x, n)),
  (select array[a1_done, a1_cancel, a1_new, a2_new]::text[] from o),
  'the owner sees the open orders of both branches, oldest first');
select tests.eq(public.orders_board(tests.id('rest_a')) -> 'counts',
  '{"new": 4, "pending_confirmation": 0, "accepted": 0, "preparing": 0, "ready": 0, "active": 4}'::jsonb,
  'with a count per status');
select tests.eq(
  (select x - 'id' - 'order_no' - 'placed_at' - 'status_changed_at' - 'auto_cancel_at'
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') x
   where x ->> 'id' = (select a1_done::text from o)),
  jsonb_build_object(
    'branch_id', tests.id('branch_a1'), 'status', 'new', 'type', 'pickup', 'is_demo', false, 'locale', 'ar',
    'customer_name', 'أحمد', 'customer_phone', '+972501234567', 'zone_name', null, 'address', null,
    'notes', null, 'subtotal', 64.00, 'delivery_fee', 0.00, 'total', 64.00, 'payment_method', 'cash_at_pickup',
    'cancel_reason', null, 'cancelled_by', null,
    'lines', jsonb_build_array(jsonb_build_object(
      'line_no', 1, 'quantity', 1, 'product_name', '{"ar": "برغر"}'::jsonb, 'variant_name', '{"ar": "دبل"}'::jsonb,
      'options', '[{"ar": "جبنة"}, {"ar": "كولا"}]'::jsonb, 'note', null, 'line_total', 64.00))),
  'a card holds the customer, the lines with their options, and the money');
select tests.eq(
  (select (x ->> 'auto_cancel_at')::timestamptz
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') x
   where x ->> 'id' = (select a1_done::text from o)),
  now() + interval '360 minutes',
  'a new order shows when it would be cancelled if nobody confirms it');
select tests.eq(
  (select jsonb_agg(jsonb_build_object('id', b ->> 'id', 'status', b -> 'can_update_status', 'pause', b -> 'can_pause',
                                       'settings', b -> 'can_settings', 'auto', b -> 'auto_cancel_new_minutes'))
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'branches') b),
  jsonb_build_array(
    jsonb_build_object('id', tests.id('branch_a1'), 'status', true, 'pause', true, 'settings', true, 'auto', 360),
    jsonb_build_object('id', tests.id('branch_a2'), 'status', true, 'pause', true, 'settings', true, 'auto', 360)),
  'the board says what the owner may do in each branch');
select tests.eq(public.orders_board(tests.id('rest_a')) -> 'can_block', 'true'::jsonb, 'the owner may block numbers');
select tests.eq(public.orders_board(tests.id('rest_a'), null, 'done') -> 'new_numbers',
  (select jsonb_agg(order_no order by order_no) from public.orders where restaurant_id = tests.id('rest_a')),
  'every view lists the numbers of the new orders (the board rings for them)');
select tests.eq(public.orders_board_version(tests.id('rest_a')), public.orders_board(tests.id('rest_a')) ->> 'version',
  'the poll and the board agree on the version');
select tests.eq((public.dashboard_get_restaurant(tests.id('rest_a')) -> 'new_orders')::int, 4,
  'the dashboard counts the new orders');
select tests.throws(format('select public.orders_board(%L)', tests.id('rest_b')), '42501', 'FORBIDDEN',
  'an owner cannot open another restaurant''s board');
select tests.throws(format($$select public.orders_board(%L, null, 'all')$$, tests.id('rest_a')), 'RV001', 'INVALID_OPTION',
  'an unknown view is refused');
select tests.throws(format('select public.orders_board(%L, null, %L, null, %L)', tests.id('rest_a'), 'done', repeat('x', 61)),
  'RV001', 'TEXT_TOO_LONG', 'a search longer than 60 characters is refused');

select tests.as_user(tests.id('manager_a1'));
select tests.eq(
  (select array_agg(x ->> 'id' order by n)
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') with ordinality t(x, n)),
  (select array[a1_done, a1_cancel, a1_new]::text[] from o),
  'a branch manager sees the orders of its branch only');
select tests.throws(format('select public.orders_board(%L, %L)', tests.id('rest_a'), tests.id('branch_a2')),
  '42501', 'FORBIDDEN', 'and cannot ask for another branch');
select tests.eq(public.orders_board(tests.id('rest_a')) -> 'can_block', 'false'::jsonb, 'nor block numbers');
select tests.eq((public.dashboard_get_restaurant(tests.id('rest_a')) -> 'new_orders')::int, 3,
  'its badge counts its own branch');

select tests.as_user(tests.id('staff_a2'));
select tests.eq(
  (select array_agg(x ->> 'id') from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') x),
  (select array[a2_new]::text[] from o),
  'order staff see the orders of their branch');
select tests.eq(
  (select jsonb_build_object('status', b -> 'can_update_status', 'pause', b -> 'can_pause', 'settings', b -> 'can_settings')
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'branches') b),
  '{"status": true, "pause": true, "settings": false}'::jsonb,
  'they handle orders and pause them, but do not change the branch settings');
select tests.eq(public.orders_board(tests.id('rest_a'), tests.id('branch_a2')) -> 'counts' -> 'new', '1'::jsonb,
  'their own branch can be asked for by name');

select tests.as_user(tests.id('menu_a'));
select tests.throws(format('select public.orders_board(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'a menu manager does not see orders');
select tests.as_user(tests.id('stranger'));
select tests.throws(format('select public.orders_board(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'a user of no restaurant is refused');
select tests.throws(format('select public.orders_board_version(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'also when polling');
select tests.as_user(tests.id('owner_b'));
select tests.eq(
  (select array_agg(x ->> 'id') from jsonb_array_elements(public.orders_board(tests.id('rest_b')) -> 'orders') x),
  (select array[b1]::text[] from o),
  'the other restaurant sees only its own order');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq(jsonb_array_length(public.orders_board(tests.id('rest_a')) -> 'orders'), 4,
  'a platform admin (with the second factor) can look at any board');

------------------------------------------------------------------------------
-- Status changes move orders across the board; the version tells the open board
------------------------------------------------------------------------------

select tests.as_user(tests.id('owner_a'));
insert into saved values ('all_before', public.orders_board_version(tests.id('rest_a'))),
                         ('a2_before', public.orders_board_version(tests.id('rest_a'), tests.id('branch_a2')));
select tests.eq(public.orders_board_version(tests.id('rest_a')), (select value from saved where name = 'all_before'),
  'the version stays the same while nothing changes');

select public.set_order_status((select a1_done from o), 'new', 'accepted');
select tests.ok(public.orders_board_version(tests.id('rest_a')) <> (select value from saved where name = 'all_before'),
  'accepting an order changes the version');
select tests.eq(public.orders_board_version(tests.id('rest_a'), tests.id('branch_a2')),
  (select value from saved where name = 'a2_before'),
  'but not the version of the other branch''s board');
select public.set_order_status((select a1_done from o), 'accepted', 'preparing');
select public.set_order_status((select a1_done from o), 'preparing', 'ready');
select public.set_order_status((select a1_done from o), 'ready', 'completed');
select public.set_order_status((select a1_cancel from o), 'new', 'cancelled', 'item_unavailable');

select tests.eq(
  (select array_agg(x ->> 'id' order by n)
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') with ordinality t(x, n)),
  (select array[a1_new, a2_new]::text[] from o),
  'finished orders leave the board');
select tests.eq(
  (select array_agg((x ->> 'id') || ':' || (x ->> 'status') || ':' || coalesce(x ->> 'cancel_reason', '-')
                    || ':' || coalesce(x ->> 'cancelled_by', '-') order by n)
   from jsonb_array_elements(public.orders_board(tests.id('rest_a'), null, 'done') -> 'orders') with ordinality t(x, n)),
  (select array[a1_cancel || ':cancelled:item_unavailable:staff', a1_done || ':completed:-:-'] from o),
  'the finished list shows them newest first, with the reason of a cancellation');
select tests.eq(public.orders_board(tests.id('rest_a'), null, 'done') -> 'has_more', 'false'::jsonb,
  'and says when there is nothing more');
select tests.eq(
  (select array_agg(x ->> 'id')
   from jsonb_array_elements(public.orders_board(tests.id('rest_a'), null, 'done',
          (select order_no from public.orders where id = (select a1_cancel from o))) -> 'orders') x),
  (select array[a1_done]::text[] from o),
  'the next page starts after the last order shown');
select tests.eq(
  (select array_agg(x ->> 'id')
   from jsonb_array_elements(public.orders_board(tests.id('rest_a'), null, 'done', null,
          '#' || (select order_no from public.orders where id = (select a1_new from o))) -> 'orders') x),
  (select array[a1_new]::text[] from o),
  'searching by number finds an order still on the board too');
select tests.eq(
  (select array_agg(x ->> 'id')
   from jsonb_array_elements(public.orders_board(tests.id('rest_a'), null, 'done', null, '050-222 2222') -> 'orders') x),
  (select array[a1_cancel]::text[] from o),
  'searching by a local phone number finds the customer''s orders');
select tests.eq(
  (select array_agg(x ->> 'id')
   from jsonb_array_elements(public.orders_board(tests.id('rest_a'), null, 'done', null, 'سار') -> 'orders') x),
  (select array[a1_cancel]::text[] from o),
  'and by part of the name');
select tests.eq(public.orders_board(tests.id('rest_a'), null, 'done', null, '%') -> 'orders', '[]'::jsonb,
  'a search for % is a search for that character, not for everything');

------------------------------------------------------------------------------
-- One order's page
------------------------------------------------------------------------------

select tests.eq(
  (select jsonb_agg(jsonb_build_object('to', h ->> 'to', 'actor', h ->> 'actor', 'name', h ->> 'actor_name'))
   from jsonb_array_elements(public.order_get((select a1_done from o)) -> 'history') h),
  '[{"to": "new", "actor": "customer", "name": null},
    {"to": "accepted", "actor": "member", "name": "owner.a@test.local"},
    {"to": "preparing", "actor": "member", "name": "owner.a@test.local"},
    {"to": "ready", "actor": "member", "name": "owner.a@test.local"},
    {"to": "completed", "actor": "member", "name": "owner.a@test.local"}]'::jsonb,
  'an order''s page shows every step and who took it');
select tests.eq(
  (select jsonb_build_object('status', d ->> 'status', 'next', d -> 'next', 'phone', d -> 'customer' ->> 'phone',
                             'orders', d -> 'customer_orders' -> 'total', 'completed', d -> 'customer_orders' -> 'completed',
                             'blocked', d -> 'blocked', 'auto', d -> 'auto_cancel_at')
   from public.order_get((select a1_done from o)) d),
  '{"status": "completed", "next": [], "phone": "+972501234567", "orders": 1, "completed": 1,
    "blocked": false, "auto": null}'::jsonb,
  'with the customer''s number, their earlier orders, and nothing left to do once completed');
select tests.eq(public.order_get((select a1_new from o)) -> 'next', '["pending_confirmation", "accepted", "cancelled"]'::jsonb,
  'a new order can be confirmed, accepted or cancelled');
select tests.eq(public.order_get((select a1_new from o)) -> 'can', '{"block": true, "update_status": true}'::jsonb,
  'the owner may move it and block its number');
select tests.eq(public.order_get((select a1_cancel from o)) ->> 'cancel_reason', 'item_unavailable',
  'a cancelled order keeps its reason');
select tests.throws(format('select public.order_get(%L)', (select b1 from o)), '42501', 'FORBIDDEN',
  'an owner cannot open another restaurant''s order');
select tests.throws(format('select public.order_get(%L)', gen_random_uuid()), '42501', 'FORBIDDEN',
  'an unknown order looks the same as a forbidden one');

select tests.as_user(tests.id('manager_a1'));
select tests.throws(format('select public.order_get(%L)', (select a2_new from o)), '42501', 'FORBIDDEN',
  'a branch manager cannot open another branch''s order');
select tests.eq(public.order_get((select a1_new from o)) -> 'can', '{"block": false, "update_status": true}'::jsonb,
  'and handles its own orders without blocking numbers');
select tests.as_user(tests.id('menu_a'));
select tests.throws(format('select public.order_get(%L)', (select a1_new from o)), '42501', 'FORBIDDEN',
  'a menu manager cannot open orders');

-- a platform admin's step is shown as the platform's; free words of the staff stay private
select tests.as_user(tests.id('admin'), 'aal2');
select public.set_order_status((select a2_new from o), 'new', 'accepted');
select tests.as_user(tests.id('staff_a2'));
select public.set_order_status((select a2_new from o), 'accepted', 'cancelled', 'الزبون لا يرد على الهاتف');
select tests.eq(
  (select jsonb_agg(jsonb_build_object('to', h ->> 'to', 'actor', h ->> 'actor', 'reason', h ->> 'reason'))
   from jsonb_array_elements(public.order_get((select a2_new from o)) -> 'history') h),
  '[{"to": "new", "actor": "customer", "reason": null},
    {"to": "accepted", "actor": "platform", "reason": null},
    {"to": "cancelled", "actor": "member", "reason": "الزبون لا يرد على الهاتف"}]'::jsonb,
  'the platform''s step and the staff''s own reason are on the order''s page');
select tests.as_anon();
select tests.eq(
  (select jsonb_build_object('status', c ->> 'status', 'reason', c -> 'cancel_reason')
   from public.get_order_confirmation((select value from saved where name = 'token_a2_new')) c),
  '{"status": "cancelled", "reason": null}'::jsonb,
  'the customer sees the cancellation, not the staff''s own words');
select tests.eq(
  public.get_order_confirmation((select value from saved where name = 'token_a1_cancel')) ->> 'cancel_reason',
  'item_unavailable', 'but sees a listed reason');

------------------------------------------------------------------------------
-- Blocked numbers
------------------------------------------------------------------------------

select tests.as_user(tests.id('owner_a'));
select tests.lives(format($$select public.customers_block(%L, '+972503333333', 'طلبات وهمية')$$, tests.id('rest_a')),
  'the owner blocks a number');
select tests.lives(format($$select public.customers_block(%L, '+972503333333')$$, tests.id('rest_a')),
  'blocking it again changes nothing');
select tests.eq(
  (select jsonb_agg(x - 'created_at') from jsonb_array_elements(public.customers_list_blocked(tests.id('rest_a'))) x),
  '[{"phone": "+972503333333", "reason": "طلبات وهمية", "created_by": "owner.a@test.local"}]'::jsonb,
  'the list keeps the first reason and who blocked it');
select tests.eq(public.order_get((select a1_new from o)) -> 'blocked', 'true'::jsonb,
  'the order''s page says the number is blocked');
select tests.throws(format($$select public.customers_block(%L, '0591234567')$$, tests.id('rest_a')),
  'RV001', 'INVALID_PHONE', 'a number must be in international form');
select tests.throws(format($$select public.customers_block(%L, '+972501111111', %L)$$, tests.id('rest_a'), repeat('x', 201)),
  'RV001', 'TEXT_TOO_LONG', 'a reason is at most 200 characters');
select tests.throws(format($$select public.customers_block(%L, '+972501111111')$$, tests.id('rest_b')),
  '42501', 'FORBIDDEN', 'an owner cannot block numbers for another restaurant');

select tests.as_service();
select tests.throws(format('select public.place_order(%L)', tests.order_json(jsonb_build_object('customer_phone', '+972503333333'))),
  'RO001', 'ORDERING_BLOCKED', 'a blocked number cannot order');

select tests.as_user(tests.id('owner_a'));
select public.customers_block(tests.id('rest_a'), '+972505555555');
select tests.as_service();
select tests.lives(format('select public.place_order(%L)', tests.order_json(jsonb_build_object(
    'restaurant_slug', 'rest-b', 'branch_id', tests.id('branch_b1'), 'customer_phone', '+972505555555',
    'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_b'), 'quantity', 1))))),
  'a number blocked by one restaurant can still order from another');

select tests.as_user(tests.id('manager_a1'));
select tests.throws(format($$select public.customers_block(%L, '+972501111111')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'a branch manager cannot block numbers');
select tests.throws(format($$select public.customers_unblock(%L, '+972503333333')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'nor unblock them');
select tests.throws(format('select public.customers_list_blocked(%L)', tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'nor read the list');

select tests.as_user(tests.id('owner_a'));
select public.customers_unblock(tests.id('rest_a'), '+972503333333');
select public.customers_unblock(tests.id('rest_a'), '+972505555555');
select tests.eq(public.customers_list_blocked(tests.id('rest_a')), '[]'::jsonb, 'unblocking empties the list');
select tests.as_service();
insert into saved
select 'a1_again', public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972503333333'))) ->> 'order_id';
select tests.ok((select value from saved where name = 'a1_again') is not null, 'an unblocked number can order again');

------------------------------------------------------------------------------
-- The auto-cancel window
------------------------------------------------------------------------------

select tests.as_user(tests.id('owner_a'));
select tests.lives(format('select public.branch_set_auto_cancel(%L, 30)', tests.id('branch_a1')),
  'the owner sets 30 minutes for the main branch');
select tests.eq(
  (select (x ->> 'auto_cancel_at')::timestamptz
   from jsonb_array_elements(public.orders_board(tests.id('rest_a')) -> 'orders') x
   where x ->> 'id' = (select a1_new::text from o)),
  now() + interval '30 minutes',
  'the board shows the new moment at once');
select tests.throws(format('select public.branch_set_auto_cancel(%L, 10)', tests.id('branch_a1')),
  'RV001', 'INVALID_NUMBER', 'less than 15 minutes is refused');
select tests.throws(format('select public.branch_set_auto_cancel(%L, 2881)', tests.id('branch_a1')),
  'RV001', 'INVALID_NUMBER', 'more than two days is refused');
select tests.throws(format('select public.branch_set_auto_cancel(%L, null)', tests.id('branch_a1')),
  'RV001', 'INVALID_NUMBER', 'an empty value is refused');
select tests.as_user(tests.id('manager_a1'));
select tests.lives(format('select public.branch_set_auto_cancel(%L, 30)', tests.id('branch_a1')),
  'a branch manager sets it for its branch');
select tests.throws(format('select public.branch_set_auto_cancel(%L, 30)', tests.id('branch_a2')),
  '42501', 'FORBIDDEN', 'but not for another branch');
select tests.as_user(tests.id('staff_a2'));
select tests.throws(format('select public.branch_set_auto_cancel(%L, 30)', tests.id('branch_a2')),
  '42501', 'FORBIDDEN', 'order staff cannot change it');

select tests.as_service();
select tests.eq(private.auto_cancel_orders(now() + interval '31 minutes'), 2,
  'after 31 minutes the two unconfirmed orders of the main branch are cancelled, the others wait');
select tests.as_user(tests.id('owner_a'));
select tests.eq(
  (select jsonb_build_object('status', d ->> 'status', 'reason', d ->> 'cancel_reason', 'by', d ->> 'cancelled_by')
   from public.order_get((select a1_new from o)) d),
  '{"status": "cancelled", "reason": "not_confirmed", "by": "system"}'::jsonb,
  'the order''s page says the system cancelled it because nobody confirmed it');
select tests.as_anon();
select tests.eq(
  public.get_order_confirmation((select value from saved where name = 'token_a1_new')) ->> 'cancel_reason',
  'not_confirmed', 'and so does the customer''s page');

------------------------------------------------------------------------------
-- Visitor events
------------------------------------------------------------------------------

select tests.as_user(tests.id('owner_a'));
select tests.throws(
  format('select public.record_storefront_events(%L)', jsonb_build_object('restaurant_id', tests.id('rest_a'))),
  '42501', null, 'signed-in users cannot write visitor events');

select tests.as_service();
select tests.eq(public.record_storefront_events(jsonb_build_object(
    'restaurant_id', tests.id('rest_a'), 'session_hash', repeat('a', 32), 'limit_key', 'ip-1',
    'events', jsonb_build_array(
      jsonb_build_object('event', 'menu_view', 'source', 'qr-table', 'locale', 'ar'),
      jsonb_build_object('event', 'product_view', 'product_id', tests.id('burger_a')),
      jsonb_build_object('event', 'add_to_cart', 'product_id', tests.id('burger_a')),
      jsonb_build_object('event', 'checkout_start'),
      jsonb_build_object('event', 'whatsapp_open'),
      jsonb_build_object('event', 'order_placed'),
      jsonb_build_object('event', 'hack'),
      '"menu_view"'::jsonb))),
  5, 'a visit''s events are kept; unknown ones (and placed orders, which the orders already tell) are dropped');
select tests.eq(public.record_storefront_events(jsonb_build_object(
    'restaurant_id', tests.id('rest_a'), 'session_hash', repeat('b', 32), 'limit_key', 'ip-1',
    'events', jsonb_build_array(
      jsonb_build_object('event', 'menu_view', 'source', 'QR Table!', 'locale', 'fr'),
      jsonb_build_object('event', 'product_view', 'product_id', tests.id('burger_b'))))),
  2, 'a second visitor');
select tests.eq(public.record_storefront_events(jsonb_build_object(
    'restaurant_id', tests.id('rest_a'), 'branch_id', tests.id('branch_a2'), 'session_hash', repeat('c', 32),
    'limit_key', 'ip-2', 'events', jsonb_build_array(jsonb_build_object('event', 'menu_view')))),
  1, 'a visitor of the second branch');

select tests.as_superuser();
select tests.eq(
  (select jsonb_build_object('source', source, 'locale', locale, 'branch', branch_id)
   from public.analytics_events where session_hash = repeat('b', 32) and event = 'menu_view'),
  jsonb_build_object('source', null, 'locale', null, 'branch', tests.id('branch_a1')),
  'a malformed source or language is dropped, and a visit without a branch goes to the main one');
select tests.eq(
  (select product_id from public.analytics_events where session_hash = repeat('b', 32) and event = 'product_view'),
  null::uuid, 'a product of another restaurant is not recorded');
select tests.eq(
  (select count(*)::int from public.analytics_events
   where session_hash = repeat('a', 32) and product_id = tests.id('burger_a')),
  2, 'products of the restaurant are');

select tests.as_service();
select tests.eq(public.record_storefront_events(jsonb_build_object(
    'restaurant_id', tests.id('rest_a'), 'session_hash', 'not-a-hash', 'limit_key', 'ip-1',
    'events', jsonb_build_array(jsonb_build_object('event', 'menu_view')))),
  0, 'a malformed visit is ignored');
select tests.eq(public.record_storefront_events(jsonb_build_object(
    'restaurant_id', tests.id('rest_a'), 'session_hash', repeat('d', 32), 'limit_key', 'ip-1',
    'events', (select jsonb_agg(jsonb_build_object('event', 'menu_view')) from generate_series(1, 21)))),
  0, 'so is a batch of more than 20 events');
select tests.eq(
  (select count(*) filter (where r = -1)::int
   from (select public.record_storefront_events(jsonb_build_object(
           'restaurant_id', tests.id('rest_b'), 'session_hash', repeat('e', 32), 'limit_key', 'ip-busy',
           'events', jsonb_build_array(jsonb_build_object('event', 'menu_view')))) as r
         from generate_series(1, 121)) x),
  1, 'an address sending more than 120 batches in 10 minutes is cut off');

select tests.as_superuser();
update public.restaurants set archived_at = now() where id = tests.id('rest_b');
select tests.as_service();
select tests.eq(public.record_storefront_events(jsonb_build_object(
    'restaurant_id', tests.id('rest_b'), 'session_hash', repeat('f', 32), 'limit_key', 'ip-3',
    'events', jsonb_build_array(jsonb_build_object('event', 'menu_view')))),
  0, 'a closed restaurant records nothing');
select tests.as_superuser();
update public.restaurants set archived_at = null where id = tests.id('rest_b');

------------------------------------------------------------------------------
-- Statistics
------------------------------------------------------------------------------

-- one more order, accepted and still open; a demonstration order; and an order of ten days ago
select tests.as_service();
insert into saved
select 'a1_open', public.place_order(tests.order_json(jsonb_build_object(
  'customer_phone', '+972506666666',
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 2))))) ->> 'order_id';
insert into saved
select 'a1_demo', public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972507777777'))) ->> 'order_id';
insert into saved
select 'a1_old', public.place_order(tests.order_json(jsonb_build_object('customer_phone', '+972508888888'))) ->> 'order_id';
select tests.as_user(tests.id('owner_a'));
select public.set_order_status((select value::uuid from saved where name = 'a1_open'), 'new', 'accepted');
select public.set_order_status((select value::uuid from saved where name = 'a1_old'), 'new', 'accepted');
select public.set_order_status((select value::uuid from saved where name = 'a1_old'), 'accepted', 'preparing');
select public.set_order_status((select value::uuid from saved where name = 'a1_old'), 'preparing', 'ready');
select public.set_order_status((select value::uuid from saved where name = 'a1_old'), 'ready', 'completed');
-- (tests only: orders are frozen, so the triggers are switched off to fake the demo and the date)
select tests.as_superuser();
set local session_replication_role = replica;
update public.orders set is_demo = true where id = (select value::uuid from saved where name = 'a1_demo');
update public.orders set placed_at = placed_at - interval '10 days'
where id = (select value::uuid from saved where name = 'a1_old');
set local session_replication_role = origin;

select tests.as_user(tests.id('owner_a'));
select tests.eq(
  public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                         (select value::date from saved where name = 'today')) -> 'orders',
  '{"placed": 6, "confirmed": 2, "completed": 1, "cancelled": 4, "auto_cancelled": 2, "open": 1,
    "delivery": 0, "pickup": 2, "sales": 100.00, "average": 50.00,
    "by_status": {"accepted": 1, "cancelled": 4, "completed": 1}}'::jsonb,
  'today: placed orders, confirmed ones (accepted and not cancelled), sales and the average of the confirmed');
select tests.eq(
  public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                         (select value::date from saved where name = 'today')) -> 'visits',
  '{"visitors": 3, "menu_views": 3, "product_views": 2, "add_to_cart": 1, "checkout_visitors": 1, "whatsapp_opens": 1}'::jsonb,
  'visits of both branches');
select tests.eq(
  public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                         (select value::date from saved where name = 'today')) -> 'sources',
  '[{"source": "direct", "visitors": 2}, {"source": "qr-table", "visitors": 1}]'::jsonb,
  'where visitors came from');
select tests.eq(
  (select jsonb_agg(jsonb_build_object('name', t -> 'name' ->> 'ar', 'quantity', t -> 'quantity',
                                       'sales', t -> 'sales', 'orders', t -> 'orders'))
   from jsonb_array_elements(public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                             (select value::date from saved where name = 'today')) -> 'top_products') t),
  '[{"name": "بطاطا كبيرة", "quantity": 2, "sales": 36.00, "orders": 1},
    {"name": "برغر", "quantity": 1, "sales": 64.00, "orders": 1}]'::jsonb,
  'the most ordered products, from confirmed orders only');
select tests.eq(
  public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                         (select value::date from saved where name = 'today')) -> 'daily',
  jsonb_build_array(jsonb_build_object('day', (select value from saved where name = 'today'),
                                       'visitors', 3, 'placed', 6, 'confirmed', 2, 'sales', 100.00)),
  'one row per day');
select tests.eq(
  (select jsonb_build_object('placed', s -> 'orders' -> 'placed', 'completed', s -> 'orders' -> 'completed',
                             'sales', s -> 'orders' -> 'sales', 'days', jsonb_array_length(s -> 'daily'),
                             'old_day', (select d -> 'placed' from jsonb_array_elements(s -> 'daily') d
                                         where d ->> 'day' = ((select value::date from saved where name = 'today') - 10)::text))
   from public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today') - 29,
                               (select value::date from saved where name = 'today')) s),
  '{"placed": 7, "completed": 2, "sales": 164.00, "days": 30, "old_day": 1}'::jsonb,
  'thirty days include the order of ten days ago, on its own day');

select tests.throws(format('select public.dashboard_stats(%L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today'), (select value::date from saved where name = 'today') - 1),
  'RV001', 'INVALID_PERIOD', 'a period that ends before it starts is refused');
select tests.throws(format('select public.dashboard_stats(%L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today') - 400, (select value::date from saved where name = 'today')),
  'RV001', 'INVALID_PERIOD', 'a period longer than a year is refused');
select tests.throws(format('select public.dashboard_stats(%L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today'), (select value::date from saved where name = 'today') + 5),
  'RV001', 'INVALID_PERIOD', 'a period in the future is refused');
select tests.throws(format('select public.dashboard_stats(%L, null, null)', tests.id('rest_a')),
  'RV001', 'INVALID_PERIOD', 'a period needs both ends');

select tests.as_user(tests.id('manager_a1'));
select tests.eq(
  (select jsonb_build_object('placed', s -> 'orders' -> 'placed', 'visitors', s -> 'visits' -> 'visitors')
   from public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                               (select value::date from saved where name = 'today')) s),
  '{"placed": 5, "visitors": 2}'::jsonb,
  'a branch manager sees its branch''s orders and visits');
select tests.throws(format('select public.dashboard_stats(%L, %L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today'), (select value::date from saved where name = 'today'),
    tests.id('branch_a2')),
  '42501', 'FORBIDDEN', 'not another branch''s');

select tests.as_user(tests.id('menu_a'));
select tests.eq(
  (select jsonb_build_object('scope', s -> 'scope', 'keys', (select jsonb_agg(k order by k) from jsonb_object_keys(s) k),
                             'first', (s -> 'top_products' -> 0) - 'product_id' - 'name')
   from public.dashboard_stats(tests.id('rest_a'), (select value::date from saved where name = 'today'),
                               (select value::date from saved where name = 'today')) s),
  '{"scope": "products", "keys": ["currency", "from", "scope", "timezone", "to", "top_products"],
    "first": {"quantity": 2, "orders": 1}}'::jsonb,
  'a menu manager sees the products table only, without money');

select tests.as_user(tests.id('staff_a2'));
select tests.throws(format('select public.dashboard_stats(%L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today'), (select value::date from saved where name = 'today')),
  '42501', 'FORBIDDEN', 'order staff do not see statistics');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format('select public.dashboard_stats(%L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today'), (select value::date from saved where name = 'today')),
  '42501', 'FORBIDDEN', 'another restaurant''s owner is refused');
select tests.eq(
  (select s -> 'visits' -> 'visitors'
   from public.dashboard_stats(tests.id('rest_b'), (select value::date from saved where name = 'today'),
                               (select value::date from saved where name = 'today')) s),
  '1'::jsonb, 'and sees only its own visits');
select tests.as_anon();
select tests.throws(format('select public.dashboard_stats(%L, %L, %L)', tests.id('rest_a'),
    (select value::date from saved where name = 'today'), (select value::date from saved where name = 'today')),
  '42501', null, 'visitors cannot read statistics');

------------------------------------------------------------------------------
-- Old events are deleted after 400 days
------------------------------------------------------------------------------

select tests.as_service();
select tests.eq(private.purge_analytics_events(now() + interval '399 days'), 0, 'nothing younger than 400 days goes');
select tests.ok(private.purge_analytics_events(now() + interval '401 days') > 0, 'older events go');
