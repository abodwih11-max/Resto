-- The restaurant's own dashboard (milestone 4): who may do what, input checks, sections,
-- products with sizes and add-ons, ordering, photos and their storage folder, branding,
-- restaurant settings, branch contact, opening hours, closures and delivery zones.

-- Returns the RV001 problems of a statement as 'field:KEY,field:KEY' (fails on anything else).
create or replace function tests.rv_fields(sql text) returns text
language plpgsql as $$
declare
  v_state text;
  v_message text;
  v_detail text;
  v_json jsonb;
begin
  begin
    execute sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text, v_detail = pg_exception_detail;
    if v_state <> 'RV001' then
      raise exception 'not ok - expected RV001, got % "%"', v_state, v_message using errcode = 'TT001';
    end if;
    v_json := coalesce(nullif(v_detail, ''), '{}')::jsonb;
    if v_json ? 'errors' then
      return (select string_agg((e ->> 'field') || ':' || (e ->> 'key'), ',' order by n)
              from jsonb_array_elements(v_json -> 'errors') with ordinality t(e, n));
    end if;
    return coalesce(v_json ->> 'field', '') || ':' || v_message;
  end;
  raise exception 'not ok - no error raised by %', sql using errcode = 'TT001';
end
$$;
grant execute on function tests.rv_fields(text) to anon, authenticated, service_role;

-- A media path inside restaurant A's folder.
create or replace function tests.media(folder text, name text) returns text
language sql immutable as $$
  select tests.id('rest_a')::text || '/' || folder || '/' || name || '.webp'
$$;
grant execute on function tests.media(text, text) to anon, authenticated, service_role;

-- Who may open the dashboard ----------------------------------------------------
select tests.as_anon();
select tests.throws(format('select public.dashboard_get_restaurant(%L)', tests.id('rest_a')), '42501', null,
  'visitors cannot open a dashboard');
select tests.throws(format('select public.menu_get_editor(%L)', tests.id('rest_a')), '42501', null,
  'visitors cannot read the menu editor');
select tests.throws(format($$select public.menu_save_category(%L, '{"name": {"ar": "x"}}')$$, tests.id('rest_a')),
  '42501', null, 'visitors cannot change a menu');

select tests.as_user(tests.id('owner_a'));
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) ->> 'role', 'owner', 'the owner opens its dashboard');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'can',
  '{"menu_read": true, "menu_write": true, "branding_write": true, "restaurant_update": true,
    "orders": true, "block": true, "stats": "full", "billing": true, "support": true}'::jsonb,
  'the owner may change the menu, the branding and the restaurant, and sees orders and statistics');
select tests.eq(jsonb_array_length(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches'), 2,
  'the owner sees both branches');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'stats',
  '{"categories": 2, "products": 4, "products_with_images": 0, "addon_groups": 2, "hours_days": 7, "active_zones": 1}'::jsonb,
  'the getting-started numbers count the live menu');
select tests.throws(format('select public.dashboard_get_restaurant(%L)', tests.id('rest_b')), '42501', 'FORBIDDEN',
  'an owner cannot open another restaurant');

select tests.as_user(tests.id('manager_a1'));
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'can' -> 'menu_write', 'false'::jsonb,
  'a branch manager cannot change the menu');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches' -> 0 ->> 'id', tests.id('branch_a1')::text,
  'a branch manager sees its branch');
select tests.eq(jsonb_array_length(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches'), 1, 'and only it');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches' -> 0 -> 'can_hours', 'true'::jsonb,
  'and may set its hours');

select tests.as_user(tests.id('staff_a2'));
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'can' -> 'menu_read', 'false'::jsonb,
  'order staff do not work on the menu');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches' -> 0 -> 'can_pause', 'true'::jsonb,
  'order staff may pause orders on their branch');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches' -> 0 -> 'can_hours', 'false'::jsonb,
  'but not change its hours');
select tests.throws(format('select public.menu_get_editor(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'order staff cannot open the menu editor');

select tests.as_user(tests.id('menu_a'));
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'can',
  '{"menu_read": true, "menu_write": true, "branding_write": true, "restaurant_update": false,
    "orders": false, "block": false, "stats": "products", "billing": false, "support": false}'::jsonb,
  'a menu manager works on the menu and the branding only (and sees the products statistics)');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) -> 'branches', '[]'::jsonb,
  'a menu manager sees no branch');

select tests.as_user(tests.id('stranger'));
select tests.throws(format('select public.dashboard_get_restaurant(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'a user of no restaurant is refused');
select tests.as_user(tests.id('admin'), 'aal1');
select tests.throws(format('select public.dashboard_get_restaurant(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'an admin without the second factor is refused');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq(public.dashboard_get_restaurant(tests.id('rest_a')) ->> 'role', null, 'an admin with MFA may open any dashboard');

select tests.as_superuser();
update public.restaurants set archived_at = now() where id = tests.id('rest_a');
select tests.as_user(tests.id('owner_a'));
select tests.throws(format('select public.dashboard_get_restaurant(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'an archived restaurant has no dashboard');
select tests.throws(format($$select public.menu_save_category(%L, '{"name": {"ar": "x"}}')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'and its menu cannot change');
select tests.as_superuser();
update public.restaurants set archived_at = null where id = tests.id('rest_a');

-- The menu editor --------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.eq(jsonb_array_length(public.menu_get_editor(tests.id('rest_a')) -> 'categories'), 2,
  'the editor lists hidden sections too');
select tests.eq((select count(*)::int from jsonb_array_elements(public.menu_get_editor(tests.id('rest_a')) -> 'categories') c,
                 jsonb_array_elements(c -> 'products') p),
  4, 'and hidden and sold-out products');
select tests.eq((select p -> 'variants' from jsonb_array_elements(public.menu_get_editor(tests.id('rest_a')) -> 'categories') c,
                 jsonb_array_elements(c -> 'products') p where p ->> 'id' = tests.id('burger_a')::text) -> 1 ->> 'price',
  '59.00', 'sizes come with their full prices');
select tests.eq((select g ->> 'product_count' from jsonb_array_elements(public.menu_get_editor(tests.id('rest_a')) -> 'addon_groups') g
                 where g ->> 'id' = tests.id('extras_a')::text), '1', 'add-on groups say how many products use them');
select tests.throws(format('select public.menu_get_editor(%L)', tests.id('rest_b')), '42501', 'FORBIDDEN',
  'an owner cannot read another restaurant''s menu editor');
select tests.as_user(tests.id('manager_a1'));
select tests.eq((public.menu_get_editor(tests.id('rest_a')) ->> 'can_write')::boolean, false,
  'a branch manager reads the menu without changing it');

-- Sections ---------------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
create temporary table ids (name text primary key, id uuid) on commit drop;
grant all on ids to authenticated;

insert into ids values ('drinks', public.menu_save_category(tests.id('rest_a'),
  '{"name": {"ar": "  مشروبات ", "en": "Drinks", "fr": "Boissons"}, "slug": "drinks"}'));
select tests.eq((select c.slug::text from public.categories c where c.id = (select id from ids where name = 'drinks')),
  'drinks', 'a new section gets the suggested link name');
select tests.eq((select c.name from public.categories c where c.id = (select id from ids where name = 'drinks')),
  '{"ar": "مشروبات", "en": "Drinks"}'::jsonb, 'names are trimmed and other languages dropped');
select tests.eq((public.menu_get_editor(tests.id('rest_a')) -> 'categories' -> 2 ->> 'id')::uuid,
  (select id from ids where name = 'drinks'), 'a new section goes to the end');
insert into ids values ('drinks2', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "عصائر"}, "slug": "Drinks!"}'));
select tests.eq((select c.slug::text from public.categories c where c.id = (select id from ids where name = 'drinks2')),
  'drinks-2', 'a taken link name gets a number');
insert into ids values ('plain', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "حلويات"}}'));
select tests.eq((select c.slug::text from public.categories c where c.id = (select id from ids where name = 'plain')),
  'section', 'without a suggestion the link name is generic');

select tests.eq(tests.rv_fields(format($$select public.menu_save_category(%L, '{"name": {"en": "Only English"}}')$$,
  tests.id('rest_a'))), 'name:DEFAULT_TEXT_REQUIRED', 'a section needs a name in the restaurant''s main language');
select tests.eq(tests.rv_fields(format('select public.menu_save_category(%L, %L)', tests.id('rest_a'),
  jsonb_build_object('name', jsonb_build_object('ar', repeat('ب', 81))))), 'name:TEXT_TOO_LONG', 'names are short');

select tests.lives(format($$select public.menu_save_category(%L, %L)$$, tests.id('rest_a'),
  jsonb_build_object('id', (select id from ids where name = 'drinks'), 'name', '{"ar": "مشروبات باردة"}'::jsonb,
                     'is_visible', false)), 'a section can be renamed and hidden');
select tests.eq((select c.is_visible from public.categories c where c.id = (select id from ids where name = 'drinks')),
  false, 'the change is saved');
select tests.eq((select c.slug::text from public.categories c where c.id = (select id from ids where name = 'drinks')),
  'drinks', 'its link stays the same');
select tests.eq(tests.rv_fields(format('select public.menu_save_category(%L, %L)', tests.id('rest_a'),
  jsonb_build_object('id', tests.id('cat_b'), 'name', '{"ar": "x"}'::jsonb))), 'id:NOT_FOUND',
  'another restaurant''s section cannot be edited through mine');

select tests.as_user(tests.id('manager_a1'));
select tests.throws(format($$select public.menu_save_category(%L, '{"name": {"ar": "x"}}')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'a branch manager cannot add sections');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format($$select public.menu_save_category(%L, '{"name": {"ar": "x"}}')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'another owner cannot add sections to my menu');
select tests.as_user(tests.id('menu_a'));
select tests.lives(format($$select public.menu_save_category(%L, '{"name": {"ar": "من مسؤول المنيو"}}')$$, tests.id('rest_a')),
  'a menu manager can add sections');

select tests.as_user(tests.id('owner_a'));
select tests.eq(tests.rv_fields(format('select public.menu_delete_category(%L, %L)', tests.id('rest_a'), tests.id('cat_a'))),
  'id:CATEGORY_NOT_EMPTY', 'a section with products cannot be deleted');
select tests.lives(format('select public.menu_delete_category(%L, %L)', tests.id('rest_a'),
  (select id from ids where name = 'drinks2')), 'an empty section can be deleted');
select tests.ok((select c.deleted_at is not null from public.categories c where c.id = (select id from ids where name = 'drinks2')),
  'deleting keeps the row (soft delete)');
select tests.ok(not exists (select 1 from jsonb_array_elements(public.menu_get_editor(tests.id('rest_a')) -> 'categories') c
                            where c ->> 'id' = (select id from ids where name = 'drinks2')::text),
  'a deleted section leaves the editor');
select tests.eq(tests.rv_fields(format('select public.menu_delete_category(%L, %L)', tests.id('rest_a'),
  (select id from ids where name = 'drinks2'))), 'id:NOT_FOUND', 'it cannot be deleted twice');
insert into ids values ('drinks3', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "مشروبات ٣"}, "slug": "drinks"}'));
select tests.eq((select c.slug::text from public.categories c where c.id = (select id from ids where name = 'drinks3')),
  'drinks-2', 'the link of a deleted section can be used again');

-- Ordering ---------------------------------------------------------------------
select tests.lives(format('select public.menu_move_item(%L, %L, %L, -1)', tests.id('rest_a'), 'category',
  (select id from ids where name = 'plain')), 'a section moves one step up');
select tests.eq((select array_agg(c ->> 'slug' order by n) from jsonb_array_elements(
                   public.menu_get_editor(tests.id('rest_a')) -> 'categories') with ordinality t(c, n)),
  array['burgers', 'hidden', 'section', 'drinks', 'section-2', 'drinks-2'],
  'and swaps places with the one above');
select tests.lives(format('select public.menu_move_item(%L, %L, %L, -1)', tests.id('rest_a'), 'category', tests.id('cat_a')),
  'moving the first one up changes nothing');
select tests.eq((public.menu_get_editor(tests.id('rest_a')) -> 'categories' -> 0 ->> 'slug'), 'burgers', 'it stays first');
select tests.lives(format('select public.menu_move_item(%L, %L, %L, 1)', tests.id('rest_a'), 'product', tests.id('burger_a')),
  'a product moves down inside its section');
select tests.eq((select array_agg(p ->> 'slug' order by n) from jsonb_array_elements(
                   public.menu_get_editor(tests.id('rest_a')) -> 'categories' -> 0 -> 'products') with ordinality t(p, n)),
  array['fries', 'burger', 'soldout'], 'products keep their own order');
select tests.eq(tests.rv_fields(format('select public.menu_move_item(%L, %L, %L, 1)', tests.id('rest_a'), 'branch',
  tests.id('cat_a'))), 'kind:INVALID_ACTION', 'only menu items move');
select tests.eq(tests.rv_fields(format('select public.menu_move_item(%L, %L, %L, 1)', tests.id('rest_a'), 'category',
  tests.id('cat_b'))), 'id:NOT_FOUND', 'another restaurant''s section cannot be moved');

-- Products with sizes and add-ons ------------------------------------------------
insert into ids values ('shawarma', public.menu_save_product(tests.id('rest_a'), jsonb_build_object(
  'category_id', (select id from ids where name = 'plain'),
  'name', '{"ar": "شاورما", "en": "Shawarma"}'::jsonb,
  'description', '{"ar": "خبز صاج"}'::jsonb,
  'slug', 'shawarma',
  'price', 99,
  'variants', jsonb_build_array(
    jsonb_build_object('name', '{"ar": "عادي"}'::jsonb, 'price', 25),
    jsonb_build_object('name', '{"ar": "كبير"}'::jsonb, 'price', '32.5', 'is_default', true)),
  'addon_group_ids', jsonb_build_array(tests.id('drink_a'), tests.id('extras_a')),
  'is_new', true)));
select tests.eq((select row(p.slug::text, p.base_price, p.is_new, p.is_available)::text from public.products p
                 where p.id = (select id from ids where name = 'shawarma')),
  '(shawarma,,t,t)', 'a product with sizes has no single price');
select tests.eq((select array_agg(v.price::text || ':' || v.is_default order by v.sort_order) from public.product_variants v
                 where v.product_id = (select id from ids where name = 'shawarma') and v.deleted_at is null),
  array['25.00:false', '32.50:true'], 'its sizes are saved in order, with the chosen default');
select tests.eq((select array_agg(pag.group_id order by pag.sort_order) from public.product_addon_groups pag
                 where pag.product_id = (select id from ids where name = 'shawarma')),
  array[tests.id('drink_a'), tests.id('extras_a')], 'its add-on groups are linked in order');

-- edit: keep the first size with a new price, drop the second, add a third
select tests.lives(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'id', (select id from ids where name = 'shawarma'),
  'category_id', (select id from ids where name = 'plain'),
  'name', '{"ar": "شاورما دجاج"}'::jsonb,
  'variants', jsonb_build_array(
    jsonb_build_object('id', (select v.id from public.product_variants v
                              where v.product_id = (select id from ids where name = 'shawarma') and v.price = 25),
                       'name', '{"ar": "عادي"}'::jsonb, 'price', 26),
    jsonb_build_object('name', '{"ar": "عائلي"}'::jsonb, 'price', 70)),
  'addon_group_ids', jsonb_build_array(tests.id('extras_a')))), 'a product is edited with its sizes in one go');
select tests.eq((select array_agg(v.price::text || ':' || v.is_default order by v.sort_order) from public.product_variants v
                 where v.product_id = (select id from ids where name = 'shawarma') and v.deleted_at is null),
  array['26.00:true', '70.00:false'], 'sizes are updated, added, and the first becomes the default');
select tests.eq((select count(*)::int from public.product_variants v
                 where v.product_id = (select id from ids where name = 'shawarma') and v.deleted_at is not null),
  1, 'a removed size is kept for old orders (soft delete)');
select tests.eq((select array_agg(pag.group_id) from public.product_addon_groups pag
                 where pag.product_id = (select id from ids where name = 'shawarma')),
  array[tests.id('extras_a')], 'unticked add-on groups are unlinked');
select tests.eq((select p.slug::text from public.products p where p.id = (select id from ids where name = 'shawarma')),
  'shawarma', 'renaming keeps the product link');
select tests.as_superuser();
select tests.ok(exists (select 1 from public.admin_audit_logs l
                        where l.entity = 'product_variants' and l.actor_id = tests.id('owner_a')
                          and l.before ->> 'price' = '25.00' and l.after ->> 'price' = '26.00'),
  'a price change is written to the audit log');
select tests.as_user(tests.id('owner_a'));

select tests.lives(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'id', (select id from ids where name = 'shawarma'), 'category_id', tests.id('cat_a'),
  'name', '{"ar": "شاورما"}'::jsonb, 'price', '28.5', 'variants', '[]'::jsonb, 'is_available', false)),
  'a product can go back to one price and move to another section');
select tests.eq((select row(p.base_price, p.category_id = tests.id('cat_a'), p.is_available)::text from public.products p
                 where p.id = (select id from ids where name = 'shawarma')), '(28.50,t,f)', 'price, section and availability saved');
select tests.eq((select count(*)::int from public.product_variants v
                 where v.product_id = (select id from ids where name = 'shawarma') and v.deleted_at is null),
  0, 'its sizes are retired');
select tests.eq((public.menu_get_editor(tests.id('rest_a')) -> 'categories' -> 0 -> 'products' -> 3 ->> 'slug'),
  'shawarma', 'a product moved to another section goes to its end');

insert into ids values ('falafel', public.menu_save_product(tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_a'), 'name', '{"ar": "فلافل"}'::jsonb, 'price', 0, 'slug', 'burger')));
select tests.eq((select p.slug::text from public.products p where p.id = (select id from ids where name = 'falafel')),
  'burger-2', 'product links are unique within the restaurant');

select tests.eq(tests.rv_fields(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_b'), 'name', '{"en": "x"}'::jsonb, 'description', jsonb_build_object('ar', repeat('و', 1001)),
  'addon_group_ids', jsonb_build_array(tests.id('extras_a'), gen_random_uuid())))),
  'category_id:CATEGORY_NOT_FOUND,name:DEFAULT_TEXT_REQUIRED,description:TEXT_TOO_LONG,price:INVALID_PRICE,addon_group_ids:ADDON_GROUP_NOT_FOUND',
  'every problem of a product is reported at once');
select tests.eq(tests.rv_fields(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_a'), 'name', '{"ar": "x"}'::jsonb, 'price', -1))), 'price:INVALID_PRICE', 'prices are not negative');
select tests.eq(tests.rv_fields(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_a'), 'name', '{"ar": "x"}'::jsonb, 'price', 1.005))), 'price:INVALID_PRICE',
  'prices have at most two decimals');
select tests.eq(tests.rv_fields(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_a'), 'name', '{"ar": "x"}'::jsonb, 'price', 100000))), 'price:INVALID_PRICE',
  'prices have an upper limit');
select tests.eq(tests.rv_fields(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_a'), 'name', '{"ar": "x"}'::jsonb,
  'variants', jsonb_build_array(jsonb_build_object('name', '{"ar": "صغير"}'::jsonb, 'price', 'abc'),
                                jsonb_build_object('name', '{}'::jsonb, 'price', 5),
                                jsonb_build_object('id', tests.id('regular_a'), 'name', '{"ar": "مسروق"}'::jsonb, 'price', 5))))),
  'variants.0.price:INVALID_PRICE,variants.1.name:DEFAULT_TEXT_REQUIRED,variants.2.name:NOT_FOUND',
  'each size is checked, and a size of another product cannot be taken over');
select tests.eq(tests.rv_fields(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'id', tests.id('burger_b'), 'category_id', tests.id('cat_a'), 'name', '{"ar": "x"}'::jsonb, 'price', 1))),
  'id:NOT_FOUND', 'another restaurant''s product cannot be edited through mine');
select tests.eq((select count(*)::int from public.products p where p.restaurant_id = tests.id('rest_a') and p.deleted_at is null),
  6, 'a refused product leaves nothing behind');

select tests.as_user(tests.id('manager_a1'));
select tests.throws(format('select public.menu_save_product(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'category_id', tests.id('cat_a'), 'name', '{"ar": "x"}'::jsonb, 'price', 1)), '42501', 'FORBIDDEN',
  'a branch manager cannot add products');

-- Quick switches and deleting ------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.lives(format('select public.menu_set_product_flag(%L, %L, %L, false)', tests.id('rest_a'),
  tests.id('fries_a'), 'is_available'), 'a product is marked sold out in one tap');
select tests.eq((select p.is_available from public.products p where p.id = tests.id('fries_a')), false, 'it is sold out');
select tests.lives(format('select public.menu_set_product_flag(%L, %L, %L, true)', tests.id('rest_a'),
  tests.id('fries_a'), 'is_featured'), 'and can be featured');
select tests.eq((select row(p.is_available, p.is_featured)::text from public.products p where p.id = tests.id('fries_a')),
  '(f,t)', 'each switch changes only its own flag');
select tests.eq(tests.rv_fields(format('select public.menu_set_product_flag(%L, %L, %L, true)', tests.id('rest_a'),
  tests.id('fries_a'), 'deleted_at')), 'flag:INVALID_ACTION', 'only the four switches exist');
select tests.eq(tests.rv_fields(format('select public.menu_set_product_flag(%L, %L, %L, true)', tests.id('rest_a'),
  tests.id('burger_b'), 'is_new')), 'id:NOT_FOUND', 'another restaurant''s product cannot be switched');

select tests.lives(format('select public.menu_delete_product(%L, %L)', tests.id('rest_a'), (select id from ids where name = 'falafel')),
  'a product can be deleted');
select tests.ok((select p.deleted_at is not null from public.products p where p.id = (select id from ids where name = 'falafel')),
  'deleting keeps the row (soft delete)');
select tests.eq(tests.rv_fields(format('select public.menu_delete_product(%L, %L)', tests.id('rest_a'),
  (select id from ids where name = 'falafel'))), 'id:NOT_FOUND', 'and it is gone for the editor');

-- Photos ---------------------------------------------------------------------------
insert into ids values ('photo1', public.menu_add_product_image(tests.id('rest_a'), tests.id('fries_a'),
  tests.media('products', 'aaaa1111-photo')));
insert into ids values ('photo2', public.menu_add_product_image(tests.id('rest_a'), tests.id('fries_a'),
  tests.media('products', 'bbbb2222-photo')));
select tests.eq((select array_agg(i.storage_path order by i.sort_order) from public.product_images i
                 where i.product_id = tests.id('fries_a')),
  array[tests.media('products', 'aaaa1111-photo'), tests.media('products', 'bbbb2222-photo')],
  'photos are added after the server stored them');
select tests.lives(format('select public.menu_move_item(%L, %L, %L, -1)', tests.id('rest_a'), 'image',
  (select id from ids where name = 'photo2')), 'a photo can become the main one');
select tests.eq((public.get_storefront('rest-a') -> 'categories' -> 0 -> 'products' -> 0 -> 'images' -> 0 ->> 'path'),
  tests.media('products', 'bbbb2222-photo'), 'visitors see the main photo first');
select tests.eq(tests.rv_fields(format('select public.menu_add_product_image(%L, %L, %L)', tests.id('rest_a'),
  tests.id('fries_a'), tests.id('rest_b')::text || '/products/cccc3333-photo.webp')), 'image:INVALID_IMAGE',
  'a photo from another restaurant''s folder is refused');
select tests.eq(tests.rv_fields(format('select public.menu_add_product_image(%L, %L, %L)', tests.id('rest_a'),
  tests.id('fries_a'), tests.media('branding', 'cccc3333-photo'))), 'image:INVALID_IMAGE', 'and one from another folder');
select tests.eq(tests.rv_fields(format('select public.menu_add_product_image(%L, %L, %L)', tests.id('rest_a'),
  tests.id('fries_a'), tests.id('rest_a')::text || '/products/../cccc3333.webp')), 'image:INVALID_IMAGE',
  'paths cannot climb out of the folder');
select public.menu_add_product_image(tests.id('rest_a'), tests.id('fries_a'), tests.media('products', 'photo-' || n || '-abcd'))
from generate_series(3, 5) n;
select tests.eq(tests.rv_fields(format('select public.menu_add_product_image(%L, %L, %L)', tests.id('rest_a'),
  tests.id('fries_a'), tests.media('products', 'photo-6-abcd'))), 'image:TOO_MANY_IMAGES', 'a product has at most five photos');
select tests.eq(public.menu_remove_product_image(tests.id('rest_a'), (select id from ids where name = 'photo1')),
  tests.media('products', 'aaaa1111-photo'), 'removing a photo returns its file, for the server to delete');
select tests.eq(tests.rv_fields(format('select public.menu_remove_product_image(%L, %L)', tests.id('rest_a'),
  (select id from ids where name = 'photo1'))), 'id:NOT_FOUND', 'a photo is removed once');
select tests.as_user(tests.id('owner_b'));
select tests.eq(tests.rv_fields(format('select public.menu_remove_product_image(%L, %L)', tests.id('rest_b'),
  (select id from ids where name = 'photo2'))), 'id:NOT_FOUND', 'another owner cannot remove my photos');

-- Storage: each restaurant writes only into its own folders ---------------------------
select tests.as_superuser();
select tests.ok((select b.public and b.allowed_mime_types = array['image/webp'] from storage.buckets b where b.id = 'media'),
  'the media bucket is public and takes WebP files only');

select tests.as_user(tests.id('owner_a'));
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.media('products', 'dddd4444-photo')), 'an owner stores a product photo in its folder');
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.media('branding', 'eeee5555-logo')), 'and a logo');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.id('rest_b')::text || '/products/ffff6666-photo.webp'), '42501', null,
  'but not into another restaurant''s folder');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.media('invoices', 'ffff6666-file')), '42501', null, 'nor into an unknown folder');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.id('rest_a')::text || '/products/ffff6666-photo.html'), '42501', null, 'nor a file that is not WebP');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('other', %L)$$,
  tests.media('products', 'ffff6666-photo')), '42501', null, 'nor into another bucket');

select tests.as_user(tests.id('menu_a'));
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.media('products', 'gggg7777-photo')), 'a menu manager stores product photos');
select tests.as_user(tests.id('manager_a1'));
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.media('products', 'hhhh8888-photo')), '42501', null, 'a branch manager cannot');
select tests.as_anon();
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.media('products', 'hhhh8888-photo')), '42501', null, 'visitors cannot upload');

select tests.as_user(tests.id('owner_b'));
select tests.eq((select count(*)::int from storage.objects where bucket_id = 'media'), 0,
  'another owner does not see my files');
select tests.eq(tests.affected(format($$delete from storage.objects where name = %L$$, tests.media('products', 'dddd4444-photo'))),
  0, 'and cannot delete them');
select tests.as_user(tests.id('owner_a'));
select tests.eq(tests.affected(format($$delete from storage.objects where name = %L$$, tests.media('products', 'dddd4444-photo'))),
  1, 'the owner can delete its own file');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('media', %L)$$,
  tests.id('rest_b')::text || '/branding/iiii9999-logo.webp'), 'an admin with MFA may store files for any restaurant');

-- Add-on groups --------------------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
insert into ids values ('sauce', public.menu_save_addon_group(tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "الصوص"}'::jsonb, 'min_select', 1, 'max_select', 1,
  'addons', jsonb_build_array(jsonb_build_object('name', '{"ar": "ثوم"}'::jsonb, 'price', 0),
                              jsonb_build_object('name', '{"ar": "حار"}'::jsonb, 'price', '2.5'),
                              jsonb_build_object('name', '{"ar": "باربكيو"}'::jsonb)))));
select tests.eq((select row(g.min_select, g.max_select)::text from public.addon_groups g where g.id = (select id from ids where name = 'sauce')),
  '(1,1)', 'a required single choice is saved');
select tests.eq((select array_agg(a.price::text order by a.sort_order) from public.addons a
                 where a.group_id = (select id from ids where name = 'sauce')),
  array['0.00', '2.50', '0.00'], 'options are free unless priced');
select tests.lives(format('select public.menu_save_addon_group(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'id', (select id from ids where name = 'sauce'), 'name', '{"ar": "الصوص"}'::jsonb, 'min_select', 0, 'max_select', null,
  'addons', jsonb_build_array(
    jsonb_build_object('id', (select a.id from public.addons a where a.group_id = (select id from ids where name = 'sauce')
                                and a.name ->> 'ar' = 'حار'), 'name', '{"ar": "حار جداً"}'::jsonb, 'price', 3),
    jsonb_build_object('name', '{"ar": "خردل"}'::jsonb, 'price', 1)))), 'a group is edited with its options in one go');
select tests.eq((select array_agg((a.name ->> 'ar') || ':' || a.price order by a.sort_order) from public.addons a
                 where a.group_id = (select id from ids where name = 'sauce') and a.deleted_at is null),
  array['حار جداً:3.00', 'خردل:1.00'], 'options are updated, added and removed');
select tests.eq((select row(g.min_select, g.max_select)::text from public.addon_groups g where g.id = (select id from ids where name = 'sauce')),
  '(0,)', 'the choice can become optional without a limit');

select tests.eq(tests.rv_fields(format('select public.menu_save_addon_group(%L, %L)', tests.id('rest_a'),
  '{"name": {"ar": "فارغ"}, "addons": []}')), 'addons:ADDONS_REQUIRED', 'a group needs options');
select tests.eq(tests.rv_fields(format('select public.menu_save_addon_group(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "x"}'::jsonb, 'min_select', 3, 'max_select', 0,
  'addons', jsonb_build_array(jsonb_build_object('name', '{"ar": "أ"}'::jsonb),
                              jsonb_build_object('name', '{"ar": "ب"}'::jsonb, 'price', 'free'))))),
  'min_select:INVALID_SELECTION,max_select:INVALID_SELECTION,addons.1.price:INVALID_PRICE',
  'impossible limits and bad prices are reported together');
select tests.eq(tests.rv_fields(format('select public.menu_save_addon_group(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "x"}'::jsonb, 'addons', jsonb_build_array(jsonb_build_object('id', tests.id('cheese_a'), 'name', '{"ar": "x"}'::jsonb))))),
  'addons.0.name:NOT_FOUND', 'an option of another group cannot be taken over');

select tests.lives(format('select public.menu_delete_addon_group(%L, %L)', tests.id('rest_a'), tests.id('extras_a')),
  'a group can be deleted');
select tests.eq((select count(*)::int from public.product_addon_groups pag where pag.group_id = tests.id('extras_a')),
  0, 'and is unlinked from every product');
select tests.eq((select jsonb_agg(g -> 'id') from jsonb_array_elements(
                   public.get_storefront('rest-a') -> 'categories' -> 0 -> 'products') p,
                   jsonb_array_elements(p -> 'addon_groups') g),
  jsonb_build_array(tests.id('drink_a')), 'visitors no longer see it');
select tests.lives(format('select public.menu_move_item(%L, %L, %L, -1)', tests.id('rest_a'), 'addon_group',
  (select id from ids where name = 'sauce')), 'add-on groups can be reordered');
select tests.eq((public.menu_get_editor(tests.id('rest_a')) -> 'addon_groups' -> 0 ->> 'id')::uuid,
  (select id from ids where name = 'sauce'), 'the moved group is first');

-- Branding -----------------------------------------------------------------------------
select tests.lives(format('select public.branding_save(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'template', 'fast_food', 'colors', '{"primary": "#C81E1E", "background": "#ffffff", "text": "#1c1917"}'::jsonb,
  'font', 'plex', 'button_style', 'pill', 'card_style', 'outlined', 'image_size', 'large')), 'the owner saves the branding');
select tests.eq((select row(b.template, b.colors ->> 'primary', b.font, b.button_style, b.updated_by = tests.id('owner_a'))::text
                 from public.restaurant_branding b where b.restaurant_id = tests.id('rest_a')),
  '(fast_food,#c81e1e,plex,pill,t)', 'it is stored, colours in lower case');
select tests.eq((select count(*)::int from public.design_versions d where d.restaurant_id = tests.id('rest_a')), 1,
  'every save keeps a design version');
select tests.eq(tests.rv_fields(format('select public.branding_save(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'template', 'retro', 'colors', '{"primary": "red", "background": "#fff"}'::jsonb, 'font', 'comic',
  'button_style', 'pill', 'card_style', 'outlined', 'image_size', 'huge'))),
  'template:INVALID_TEMPLATE,colors.primary:INVALID_COLOR,colors.background:INVALID_COLOR,colors.text:INVALID_COLOR,font:INVALID_OPTION,image_size:INVALID_OPTION',
  'every branding problem is reported at once');

select tests.eq(public.branding_set_image(tests.id('rest_a'), 'logo', tests.media('branding', 'eeee5555-logo')), null::text,
  'the first logo replaces nothing');
select tests.eq(public.branding_set_image(tests.id('rest_a'), 'logo', tests.media('branding', 'ffff5555-logo')),
  tests.media('branding', 'eeee5555-logo'), 'a new logo returns the old file, for the server to delete');
select tests.eq((public.get_storefront('rest-a') -> 'branding' ->> 'logo_path'), tests.media('branding', 'ffff5555-logo'),
  'visitors get the new logo');
select tests.eq(tests.rv_fields(format('select public.branding_set_image(%L, %L, %L)', tests.id('rest_a'), 'cover',
  tests.media('products', 'eeee5555-cover'))), 'cover:INVALID_IMAGE', 'a cover comes from the branding folder');
select tests.eq(tests.rv_fields(format('select public.branding_set_image(%L, %L, null)', tests.id('rest_a'), 'banner')),
  'kind:INVALID_ACTION', 'only a logo and a cover exist');
select tests.lives(format('select public.branding_set_image(%L, %L, null)', tests.id('rest_a'), 'logo'), 'a logo can be removed');
select tests.eq((select count(*)::int from public.design_versions d where d.restaurant_id = tests.id('rest_a')), 4,
  'logo changes are design versions too');

select tests.as_user(tests.id('menu_a'));
select tests.lives(format('select public.branding_set_image(%L, %L, %L)', tests.id('rest_a'), 'cover',
  tests.media('branding', 'jjjj0000-cover')), 'a menu manager may change the branding');
select tests.as_user(tests.id('manager_a1'));
select tests.throws(format('select public.branding_set_image(%L, %L, null)', tests.id('rest_a'), 'cover'), '42501', 'FORBIDDEN',
  'a branch manager may not');

-- Restaurant settings ---------------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.lives(format('select public.restaurant_save_profile(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "مطعم أ", "en": "Restaurant A"}'::jsonb, 'description', '{"ar": "أطيب مشاوي"}'::jsonb,
  'enabled_locales', '["ar", "en", "ar"]'::jsonb, 'default_locale', 'ar')), 'the owner saves names, description and languages');
select tests.eq((select row(r.enabled_locales, r.description ->> 'ar')::text from public.restaurants r where r.id = tests.id('rest_a')),
  '("{ar,en}","أطيب مشاوي")', 'languages are saved once each');
select tests.eq(tests.rv_fields(format('select public.restaurant_save_profile(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "مطعم أ"}'::jsonb, 'enabled_locales', '["ar"]'::jsonb, 'default_locale', 'en'))),
  'enabled_locales:INVALID_LOCALES,name:DEFAULT_TEXT_REQUIRED',
  'the main language must be enabled, and the name written in it');
select tests.eq(tests.rv_fields(format('select public.restaurant_save_profile(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "مطعم أ"}'::jsonb, 'default_locale', 'ar'))), 'enabled_locales:INVALID_LOCALES', 'languages are required');
select tests.as_user(tests.id('menu_a'));
select tests.throws(format('select public.restaurant_save_profile(%L, %L)', tests.id('rest_a'), jsonb_build_object(
  'name', '{"ar": "x"}'::jsonb, 'enabled_locales', '["ar"]'::jsonb, 'default_locale', 'ar')), '42501', 'FORBIDDEN',
  'a menu manager cannot rename the restaurant');

-- Branch contact and ordering settings -------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.eq((public.branch_get_settings(tests.id('rest_a')) -> 'branch' ->> 'id')::uuid, tests.id('branch_a1'),
  'the main branch opens by default');
select tests.eq(public.branch_get_settings(tests.id('rest_a')) -> 'can',
  '{"update": true, "hours": true, "zones": true, "pause": true}'::jsonb, 'the owner may change everything');
select tests.eq(jsonb_array_length(public.branch_get_settings(tests.id('rest_a')) -> 'branches'), 2, 'and switch branches');
select tests.eq(jsonb_array_length(public.branch_get_settings(tests.id('rest_a'), tests.id('branch_a2')) -> 'zones'), 1,
  'the second branch has its own zones');
select tests.throws(format('select public.branch_get_settings(%L, %L)', tests.id('rest_a'), tests.id('branch_b1')), '42501',
  'FORBIDDEN', 'a branch of another restaurant cannot be opened');

select tests.lives(format('select public.branch_save_settings(%L, %L)', tests.id('branch_a1'), jsonb_build_object(
  'whatsapp_e164', '+972599111222', 'address', '{"ar": "شارع الإرسال"}'::jsonb, 'prep_minutes', 25, 'min_order', '40',
  'accepts_delivery', true, 'accepts_pickup', false)), 'the owner saves the branch contact and ordering settings');
select tests.eq((select row(b.whatsapp_e164, b.prep_minutes, b.min_order, b.accepts_pickup)::text from public.branches b
                 where b.id = tests.id('branch_a1')), '(+972599111222,25,40.00,f)', 'they are stored');
select tests.as_superuser();
select tests.ok(exists (select 1 from public.admin_audit_logs l where l.entity = 'branches' and l.actor_id = tests.id('owner_a')
                        and l.after ->> 'whatsapp_e164' = '+972599111222'), 'a WhatsApp number change is audited');
select tests.as_user(tests.id('owner_a'));
select tests.eq(tests.rv_fields(format('select public.branch_save_settings(%L, %L)', tests.id('branch_a1'), jsonb_build_object(
  'whatsapp_e164', '0599111222', 'prep_minutes', 300, 'min_order', 'x', 'accepts_delivery', false, 'accepts_pickup', false))),
  'whatsapp_e164:INVALID_WHATSAPP,prep_minutes:INVALID_NUMBER,min_order:INVALID_PRICE,order_types:ORDER_TYPE_REQUIRED',
  'every settings problem is reported at once');

select tests.as_user(tests.id('manager_a1'));
select tests.lives(format('select public.branch_save_settings(%L, %L)', tests.id('branch_a1'), jsonb_build_object(
  'whatsapp_e164', '+972599111333', 'prep_minutes', 15, 'min_order', 0, 'accepts_delivery', true, 'accepts_pickup', true)),
  'a branch manager updates its own branch');
select tests.throws(format('select public.branch_save_settings(%L, %L)', tests.id('branch_a2'), jsonb_build_object(
  'whatsapp_e164', '+972599111333', 'prep_minutes', 15, 'min_order', 0, 'accepts_delivery', true, 'accepts_pickup', true)),
  '42501', 'FORBIDDEN', 'but not another branch');
select tests.as_user(tests.id('staff_a2'));
select tests.eq((public.branch_get_settings(tests.id('rest_a')) -> 'branch' ->> 'id')::uuid, tests.id('branch_a2'),
  'order staff open their own branch');
select tests.eq(public.branch_get_settings(tests.id('rest_a')) -> 'can',
  '{"update": false, "hours": false, "zones": false, "pause": true}'::jsonb, 'where they may only pause orders');
select tests.throws(format('select public.branch_save_settings(%L, %L)', tests.id('branch_a2'), jsonb_build_object(
  'whatsapp_e164', '+972599111333', 'prep_minutes', 15, 'min_order', 0, 'accepts_delivery', true, 'accepts_pickup', true)),
  '42501', 'FORBIDDEN', 'and cannot change its settings');

-- Opening hours (2026-12-04 is a Friday; the branch runs on Asia/Jerusalem time) --------------
select tests.as_user(tests.id('owner_a'));
select tests.lives(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'), (
  select jsonb_agg(jsonb_build_object('day', d, 'opens', '10:00', 'closes', '23:00')) from generate_series(0, 4) d)
  || '[{"day": 5, "opens": "18:00", "closes": "02:00"}]'::jsonb), 'the week is saved in one go, Friday as a night shift');
select tests.eq((select count(*)::int from public.opening_hours h where h.branch_id = tests.id('branch_a1')), 6,
  'one row per shift, Saturday closed');
select tests.eq(jsonb_array_length(public.branch_get_settings(tests.id('rest_a')) -> 'hours'), 6, 'the settings show them');
select tests.eq(public.branch_get_settings(tests.id('rest_a')) -> 'hours' -> 5 ->> 'closes', '02:00', 'as HH:MM');
select tests.as_superuser();
select tests.ok(private.is_branch_open(tests.id('branch_a1'), '2026-12-04 23:30'::timestamp at time zone 'Asia/Jerusalem'),
  'open on Friday night');
select tests.ok(private.is_branch_open(tests.id('branch_a1'), '2026-12-05 01:30'::timestamp at time zone 'Asia/Jerusalem'),
  'still open after midnight');
select tests.ok(not private.is_branch_open(tests.id('branch_a1'), '2026-12-05 03:00'::timestamp at time zone 'Asia/Jerusalem'),
  'closed once the night shift ends');
select tests.ok(not private.is_branch_open(tests.id('branch_a1'), '2026-12-05 12:00'::timestamp at time zone 'Asia/Jerusalem'),
  'closed all Saturday');
select tests.as_user(tests.id('owner_a'));

select tests.eq(tests.rv_fields(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 1, "opens": "10:00", "closes": "15:00"}, {"day": 1, "opens": "14:00", "closes": "18:00"}]')),
  'day_1:HOURS_OVERLAP', 'overlapping shifts are refused');
select tests.eq(tests.rv_fields(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 5, "opens": "18:00", "closes": "02:00"}, {"day": 6, "opens": "01:00", "closes": "05:00"}]')),
  'day_6:HOURS_OVERLAP', 'a night shift may not run into the next morning''s');
select tests.eq(tests.rv_fields(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 0, "opens": "02:00", "closes": "06:00"}, {"day": 6, "opens": "20:00", "closes": "03:00"}]')),
  'day_6:HOURS_OVERLAP', 'not even from Saturday into Sunday');
select tests.eq(tests.rv_fields(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 2, "opens": "25:00", "closes": "03:00"}, {"day": 3, "opens": "09:00", "closes": "09:00"}, {"day": 9, "opens": "09:00", "closes": "10:00"}]')),
  'day_2:INVALID_HOURS,day_3:INVALID_HOURS,hours:INVALID_HOURS', 'impossible times and days are refused');
select tests.eq(tests.rv_fields(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 4, "opens": "06:00", "closes": "08:00"}, {"day": 4, "opens": "09:00", "closes": "11:00"},
    {"day": 4, "opens": "12:00", "closes": "14:00"}, {"day": 4, "opens": "15:00", "closes": "17:00"}]')),
  'day_4:TOO_MANY_SHIFTS', 'at most three shifts a day');
select tests.lives(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 0, "opens": "00:00", "closes": "24:00"}, {"day": 1, "opens": "00:00", "closes": "24:00"}]'),
  'a day can be open around the clock');
select tests.lives(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'), '[]'), 'or every day closed');
select tests.eq((select count(*)::int from public.opening_hours h where h.branch_id = tests.id('branch_a1')), 0,
  'which leaves no shift');

select tests.as_user(tests.id('manager_a1'));
select tests.lives(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a1'),
  '[{"day": 3, "opens": "08:00", "closes": "16:00"}]'), 'a branch manager sets its branch''s hours');
select tests.as_user(tests.id('staff_a2'));
select tests.throws(format('select public.branch_set_hours(%L, %L)', tests.id('branch_a2'), '[]'), '42501', 'FORBIDDEN',
  'order staff cannot');

-- Closures and closing for a while --------------------------------------------------------------
select tests.as_user(tests.id('owner_a'));
insert into ids values ('holiday', public.branch_add_closure(tests.id('branch_a2'), jsonb_build_object(
  'starts_at', to_char(now() at time zone 'Asia/Jerusalem' - interval '1 hour', 'YYYY-MM-DD"T"HH24:MI'),
  'ends_at', to_char(now() at time zone 'Asia/Jerusalem' + interval '2 days', 'YYYY-MM-DD"T"HH24:MI'),
  'reason', '{"ar": "عطلة العيد"}'::jsonb)));
select tests.eq((public.branch_get_settings(tests.id('rest_a'), tests.id('branch_a2')) -> 'branch' ->> 'open_now')::boolean,
  false, 'a closure closes the branch');
select tests.eq(public.branch_get_settings(tests.id('rest_a'), tests.id('branch_a2')) -> 'closures' -> 0 -> 'reason',
  '{"ar": "عطلة العيد"}'::jsonb, 'and is listed with its reason');
select tests.eq(tests.rv_fields(format('select public.branch_add_closure(%L, %L)', tests.id('branch_a2'), jsonb_build_object(
  'starts_at', '2026-02-30T10:00', 'ends_at', '2026-01-01T10:00'))), 'starts_at:INVALID_DATE,ends_at:PERIOD_IN_PAST',
  'impossible dates and past periods are refused');
select tests.eq(tests.rv_fields(format('select public.branch_add_closure(%L, %L)', tests.id('branch_a2'), jsonb_build_object(
  'starts_at', '2027-03-02T10:00', 'ends_at', '2027-03-01T10:00'))), 'ends_at:INVALID_PERIOD', 'a closure ends after it starts');
select tests.lives(format('select public.branch_delete_closure(%L, %L)', tests.id('branch_a2'), (select id from ids where name = 'holiday')),
  'a closure can be removed');
select tests.eq((public.branch_get_settings(tests.id('rest_a'), tests.id('branch_a2')) -> 'branch' ->> 'open_now')::boolean,
  true, 'and the branch opens again');
select tests.eq(tests.rv_fields(format('select public.branch_delete_closure(%L, %L)', tests.id('branch_a2'),
  (select id from ids where name = 'holiday'))), 'id:NOT_FOUND', 'once');

select tests.lives(format('select public.branch_set_temp_closed(%L, %L)', tests.id('branch_a2'), now() + interval '1 hour'),
  'the branch closes for an hour in one tap');
select tests.eq((public.branch_get_settings(tests.id('rest_a'), tests.id('branch_a2')) -> 'branch' ->> 'open_now')::boolean, false,
  'it shows as closed');
select tests.eq(tests.rv_fields(format('select public.branch_set_temp_closed(%L, %L)', tests.id('branch_a2'),
  now() + interval '31 days')), 'until:INVALID_PERIOD', 'for at most thirty days');
select tests.lives(format('select public.branch_set_temp_closed(%L, null)', tests.id('branch_a2')), 'and opens again in one tap');
select tests.eq((public.branch_get_settings(tests.id('rest_a'), tests.id('branch_a2')) -> 'branch' ->> 'open_now')::boolean, true,
  'it shows as open');

-- Delivery zones ------------------------------------------------------------------------------
insert into ids values ('north', public.branch_save_zone(tests.id('branch_a1'), jsonb_build_object(
  'name', '{"ar": "الشمال"}'::jsonb, 'fee', '15', 'min_order', 60)));
select tests.eq((select row(z.fee, z.min_order, z.is_active)::text from public.delivery_zones z where z.id = (select id from ids where name = 'north')),
  '(15.00,60.00,t)', 'a zone is saved with its fee and minimum');
select tests.lives(format('select public.branch_save_zone(%L, %L)', tests.id('branch_a1'), jsonb_build_object(
  'id', (select id from ids where name = 'north'), 'name', '{"ar": "الشمال"}'::jsonb, 'fee', 12, 'min_order', '')),
  'a zone can be edited');
select tests.eq((select row(z.fee, z.min_order)::text from public.delivery_zones z where z.id = (select id from ids where name = 'north')),
  '(12.00,)', 'an empty minimum means the branch minimum only');
select tests.eq(tests.rv_fields(format('select public.branch_save_zone(%L, %L)', tests.id('branch_a1'), jsonb_build_object(
  'name', '{"en": "North"}'::jsonb, 'fee', 'x', 'min_order', -5))),
  'name:DEFAULT_TEXT_REQUIRED,fee:INVALID_PRICE,min_order:INVALID_PRICE', 'zone problems are reported at once');
select tests.eq(tests.rv_fields(format('select public.branch_save_zone(%L, %L)', tests.id('branch_a1'), jsonb_build_object(
  'id', tests.id('zone_a2'), 'name', '{"ar": "x"}'::jsonb, 'fee', 1))), 'id:NOT_FOUND',
  'a zone of another branch cannot be edited through this one');
select tests.lives(format('select public.branch_set_zone_active(%L, %L, false)', tests.id('branch_a1'), tests.id('zone_a1')),
  'a zone can be switched off');
select tests.eq((select jsonb_agg(z ->> 'id') from jsonb_array_elements(public.get_storefront('rest-a') -> 'branches' -> 0 -> 'zones') z),
  jsonb_build_array((select id from ids where name = 'north')), 'visitors only see active zones');
select tests.as_user(tests.id('staff_a2'));
select tests.throws(format('select public.branch_save_zone(%L, %L)', tests.id('branch_a2'), jsonb_build_object(
  'name', '{"ar": "x"}'::jsonb, 'fee', 1)), '42501', 'FORBIDDEN', 'order staff cannot change zones');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format('select public.branch_set_zone_active(%L, %L, true)', tests.id('branch_a1'), tests.id('zone_a1')),
  '42501', 'FORBIDDEN', 'another owner cannot either');

-- What visitors see after all of this ------------------------------------------------------------
select tests.as_anon();
select tests.eq((select jsonb_agg(c ->> 'slug') from jsonb_array_elements(public.get_storefront('rest-a') -> 'categories') c),
  '["burgers", "section", "section-2", "drinks-2"]'::jsonb, 'visitors see the visible sections in the chosen order');
select tests.eq((select jsonb_agg(p ->> 'slug') from jsonb_array_elements(public.get_storefront('rest-a') -> 'categories' -> 0 -> 'products') p),
  '["fries", "burger", "soldout", "shawarma"]'::jsonb, 'and the products in theirs, without deleted ones');
