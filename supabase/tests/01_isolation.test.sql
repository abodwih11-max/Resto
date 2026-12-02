-- Tenant and branch isolation: every role sees exactly its own rows, and nothing else.

-- three orders: A1, A2 (restaurant A) and B1 (restaurant B)
select tests.as_service();
select public.place_order(tests.order_json());
select public.place_order(tests.order_json(jsonb_build_object(
  'branch_id', tests.id('branch_a2'), 'customer_phone', '+972501111111',
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('fries_a'), 'quantity', 1)))));
select public.place_order(tests.order_json(jsonb_build_object(
  'restaurant_slug', 'rest-b', 'branch_id', tests.id('branch_b1'),
  'items', jsonb_build_array(jsonb_build_object('product_id', tests.id('burger_b'), 'quantity', 1)))));
select tests.as_superuser();

-- Owner A ------------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.eq((select count(*)::int from public.restaurants), 1, 'owner A sees only restaurant A');
select tests.eq((select count(*)::int from public.branches), 2, 'owner A sees both branches of A');
select tests.eq((select count(*)::int from public.orders), 2, 'owner A sees the orders of both A branches');
select tests.eq((select count(*)::int from public.order_items where restaurant_id = tests.id('rest_b')), 0,
  'owner A sees no order line of B');
select tests.eq((select count(*)::int from public.products where restaurant_id = tests.id('rest_b')), 0,
  'owner A sees no product of B');
select tests.eq((select count(*)::int from public.subscriptions), 1, 'owner A sees only its own subscription');
select tests.eq((select count(*)::int from public.restaurant_users), 4, 'owner A sees the staff of A only');
select tests.eq((select count(*)::int from public.profiles), 4, 'owner A sees only profiles of A staff');
select tests.throws(
  format($$insert into public.categories (restaurant_id, name, slug) values (%L, '{"ar":"x"}', 'xx')$$, tests.id('rest_b')),
  '42501', null, 'owner A cannot insert into restaurant B');
select tests.eq(
  tests.affected(format('update public.products set is_visible = false where restaurant_id = %L', tests.id('rest_b'))),
  0, 'owner A cannot update products of B (rows are invisible)');
select tests.throws(
  format('update public.products set restaurant_id = %L where id = %L', tests.id('rest_b'), tests.id('fries_a')),
  'RT001', null, 'a row cannot be moved to another restaurant');
select tests.throws(
  format($$update public.restaurants set slug = 'stolen' where id = %L$$, tests.id('rest_a')),
  '42501', null, 'owner cannot change the restaurant link (column not granted)');
select tests.throws(
  format($$insert into public.restaurant_users (restaurant_id, user_id, role) values (%L, %L, 'owner')$$,
         tests.id('rest_a'), tests.id('stranger')),
  '42501', null, 'owner cannot add memberships directly (server-side only)');
select tests.throws(
  format($$update public.subscriptions set status = 'active' where restaurant_id = %L$$, tests.id('rest_a')),
  '42501', null, 'owner cannot change its own subscription');

-- Branch manager of A1 -------------------------------------------------------
select tests.as_user(tests.id('manager_a1'));
select tests.eq((select count(*)::int from public.orders), 1, 'branch manager A1 sees only A1 orders');
select tests.eq((select array_agg(id) from public.branches), array[tests.id('branch_a1')],
  'branch manager sees only its branch');
select tests.eq((select count(*)::int from public.delivery_zones), 1, 'branch manager sees only its zones');
select tests.eq((select count(*)::int from public.products where restaurant_id = tests.id('rest_a')), 4,
  'branch manager reads the shared menu');
select tests.eq((select count(*)::int from public.subscriptions), 0, 'branch manager cannot read billing');
select tests.eq((select count(*)::int from public.restaurant_users), 1, 'branch manager sees only its own membership');
select tests.throws(
  format($$insert into public.categories (restaurant_id, name, slug) values (%L, '{"ar":"x"}', 'xx')$$, tests.id('rest_a')),
  '42501', null, 'branch manager cannot edit the menu');
select tests.lives(
  format('update public.branches set prep_minutes = 25 where id = %L', tests.id('branch_a1')),
  'branch manager updates its own branch');
select tests.eq(
  tests.affected(format('update public.branches set prep_minutes = 25 where id = %L', tests.id('branch_a2'))),
  0, 'branch manager cannot update another branch');

-- Order staff of A2 ----------------------------------------------------------
select tests.as_user(tests.id('staff_a2'));
select tests.eq((select count(*)::int from public.orders), 1, 'order staff A2 sees only A2 orders');
select tests.eq((select count(*)::int from public.products), 0, 'order staff has no menu access');
select tests.eq((select count(*)::int from public.delivery_zones where branch_id = tests.id('branch_a1')), 0,
  'order staff A2 sees nothing of branch A1');

-- Menu manager of A ----------------------------------------------------------
select tests.as_user(tests.id('menu_a'));
select tests.eq((select count(*)::int from public.orders), 0, 'menu manager cannot see orders');
select tests.eq((select count(*)::int from public.products), 4, 'menu manager sees the menu of A');
select tests.lives(
  format($$insert into public.categories (restaurant_id, name, slug) values (%L, '{"ar":"حلويات"}', 'desserts')$$,
         tests.id('rest_a')),
  'menu manager adds a category');
select tests.eq((select count(*)::int from public.subscriptions), 0, 'menu manager cannot read billing');

-- Outsiders ------------------------------------------------------------------
select tests.as_user(tests.id('stranger'));
select tests.eq((select count(*)::int from public.restaurants) + (select count(*)::int from public.orders)
                + (select count(*)::int from public.products), 0, 'a user without membership sees nothing');

select tests.as_user(tests.id('admin'), 'aal1');
select tests.eq((select count(*)::int from public.orders), 0, 'an admin without MFA (aal1) is not an admin');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((select count(*)::int from public.orders), 3, 'an admin with MFA (aal2) sees every order');

select tests.as_anon();
select tests.throws('select count(*) from public.restaurants', '42501', null, 'visitors cannot read any table');
select tests.throws('select count(*) from public.orders', '42501', null, 'visitors cannot read orders');
select tests.throws($$select public.place_order('{}'::jsonb)$$, '42501', null, 'visitors cannot call place_order directly');

-- Database-level tenant integrity (even with full privileges) ---------------
select tests.as_superuser();
select tests.throws(
  format($$insert into public.products (restaurant_id, category_id, slug, name, base_price)
           values (%L, %L, 'xx', '{"ar":"x"}', 10)$$, tests.id('rest_a'), tests.id('cat_b')),
  '23503', null, 'a product cannot use a category of another restaurant');
select tests.throws(
  format($$insert into public.product_addon_groups (restaurant_id, product_id, group_id)
           values (%L, %L, %L)$$, tests.id('rest_b'), tests.id('burger_b'), tests.id('extras_a')),
  '23503', null, 'a product cannot link an add-on group of another restaurant');
select tests.throws(
  format($$insert into public.restaurant_users (restaurant_id, user_id, role, branch_id)
           values (%L, %L, 'order_staff', %L)$$, tests.id('rest_b'), tests.id('stranger'), tests.id('branch_a1')),
  '23503', null, 'a membership cannot point at a branch of another restaurant');
