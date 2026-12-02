-- Shared fixtures, loaded (as superuser) at the start of every test file, inside a transaction
-- that is rolled back at the end. Two restaurants; A has two branches and one user per role.

insert into auth.users (id, email) values
  (tests.id('admin'),      'admin@test.local'),
  (tests.id('owner_a'),    'owner.a@test.local'),
  (tests.id('manager_a1'), 'manager.a1@test.local'),
  (tests.id('staff_a2'),   'staff.a2@test.local'),
  (tests.id('menu_a'),     'menu.a@test.local'),
  (tests.id('owner_b'),    'owner.b@test.local'),
  (tests.id('stranger'),   'stranger@test.local');
insert into public.profiles (id, full_name) select id, email from auth.users;
insert into public.platform_admins (user_id) values (tests.id('admin'));

insert into public.restaurants (id, slug, name) values
  (tests.id('rest_a'), 'rest-a', '{"ar": "مطعم أ"}'),
  (tests.id('rest_b'), 'rest-b', '{"ar": "مطعم ب"}');

insert into public.branches (id, restaurant_id, name, is_main, whatsapp_e164, min_order) values
  (tests.id('branch_a1'), tests.id('rest_a'), '{"ar": "الفرع الرئيسي"}', true,  '+972500000001', 30),
  (tests.id('branch_a2'), tests.id('rest_a'), '{"ar": "الفرع الثاني"}',  false, '+972500000002', 0),
  (tests.id('branch_b1'), tests.id('rest_b'), '{"ar": "الفرع الرئيسي"}', true,  '+972500000003', 0);

-- open around the clock unless a test says otherwise
insert into public.opening_hours (restaurant_id, branch_id, day_of_week, opens_at, closes_at)
select b.restaurant_id, b.id, d, '00:00', '24:00'
from public.branches b cross join generate_series(0, 6) d;

insert into public.delivery_zones (id, restaurant_id, branch_id, name, fee) values
  (tests.id('zone_a1'), tests.id('rest_a'), tests.id('branch_a1'), '{"ar": "المركز"}', 15),
  (tests.id('zone_a2'), tests.id('rest_a'), tests.id('branch_a2'), '{"ar": "الشمال"}', 10),
  (tests.id('zone_b1'), tests.id('rest_b'), tests.id('branch_b1'), '{"ar": "المركز"}', 12);

insert into public.restaurant_users (restaurant_id, user_id, role, branch_id) values
  (tests.id('rest_a'), tests.id('owner_a'),    'owner',          null),
  (tests.id('rest_a'), tests.id('manager_a1'), 'branch_manager', tests.id('branch_a1')),
  (tests.id('rest_a'), tests.id('staff_a2'),   'order_staff',    tests.id('branch_a2')),
  (tests.id('rest_a'), tests.id('menu_a'),     'menu_manager',   null),
  (tests.id('rest_b'), tests.id('owner_b'),    'owner',          null);

insert into public.restaurant_branding (restaurant_id) values (tests.id('rest_a')), (tests.id('rest_b'));

-- both restaurants are paid up: active, with a period around today
insert into public.subscriptions (restaurant_id, plan_id, status, monthly_price, overdue_days, grace_days,
                                  current_period_start, current_period_end)
select r.id, pl.id, 'active', 39, 3, 7, current_date - 10, current_date + 20
from public.restaurants r cross join public.subscription_plans pl
where pl.code = 'basic';

-- Menu of A: a burger with two sizes, an optional extras group (max 2) and a required drink (exactly 1)
insert into public.categories (id, restaurant_id, name, slug, is_visible) values
  (tests.id('cat_a'),        tests.id('rest_a'), '{"ar": "برغر"}',  'burgers', true),
  (tests.id('cat_a_hidden'), tests.id('rest_a'), '{"ar": "مخفي"}',  'hidden',  false),
  (tests.id('cat_b'),        tests.id('rest_b'), '{"ar": "برغر"}',  'burgers', true);

insert into public.products (id, restaurant_id, category_id, slug, name, base_price, is_available) values
  (tests.id('burger_a'),  tests.id('rest_a'), tests.id('cat_a'),        'burger',   '{"ar": "برغر"}',        null, true),
  (tests.id('fries_a'),   tests.id('rest_a'), tests.id('cat_a'),        'fries',    '{"ar": "بطاطا كبيرة"}', 18,   true),
  (tests.id('soldout_a'), tests.id('rest_a'), tests.id('cat_a'),        'soldout',  '{"ar": "نفد"}',         12,   false),
  (tests.id('hidden_a'),  tests.id('rest_a'), tests.id('cat_a_hidden'), 'secret',   '{"ar": "سري"}',         10,   true),
  (tests.id('burger_b'),  tests.id('rest_b'), tests.id('cat_b'),        'burger',   '{"ar": "برغر ب"}',      40,   true);

insert into public.product_variants (id, restaurant_id, product_id, name, price, is_default, sort_order) values
  (tests.id('regular_a'), tests.id('rest_a'), tests.id('burger_a'), '{"ar": "عادي"}', 45, true,  1),
  (tests.id('double_a'),  tests.id('rest_a'), tests.id('burger_a'), '{"ar": "دبل"}',  59, false, 2);

insert into public.addon_groups (id, restaurant_id, name, min_select, max_select, sort_order) values
  (tests.id('extras_a'), tests.id('rest_a'), '{"ar": "إضافات"}', 0, 2, 1),
  (tests.id('drink_a'),  tests.id('rest_a'), '{"ar": "المشروب"}', 1, 1, 2);

insert into public.addons (id, restaurant_id, group_id, name, price, sort_order) values
  (tests.id('cheese_a'), tests.id('rest_a'), tests.id('extras_a'), '{"ar": "جبنة"}',  5, 1),
  (tests.id('bacon_a'),  tests.id('rest_a'), tests.id('extras_a'), '{"ar": "لحم مقدد"}', 7, 2),
  (tests.id('cola_a'),   tests.id('rest_a'), tests.id('drink_a'),  '{"ar": "كولا"}',   0, 1),
  (tests.id('juice_a'),  tests.id('rest_a'), tests.id('drink_a'),  '{"ar": "عصير"}',   3, 2);

insert into public.product_addon_groups (restaurant_id, product_id, group_id, sort_order) values
  (tests.id('rest_a'), tests.id('burger_a'), tests.id('extras_a'), 1),
  (tests.id('rest_a'), tests.id('burger_a'), tests.id('drink_a'),  2);
