-- The restaurant page (milestone 5): reopening information, links that never clash with the
-- page's own words, and the search-engine title and description.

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

-- Reopening information --------------------------------------------------------------------

select tests.as_anon();
create temp table s1 on commit drop as select public.get_storefront('rest-a') -> 'branches' -> 0 as b;
select tests.eq((select b -> 'orders_paused_until' from s1), 'null'::jsonb, 'orders are not paused');
select tests.eq((select b -> 'temp_closed_until' from s1), 'null'::jsonb, 'no temporary closure');
select tests.eq((select b -> 'closures' from s1), '[]'::jsonb, 'no closure periods');

select tests.as_superuser();
update public.branches set orders_paused_until = now() + interval '30 minutes',
                           temp_closed_until = now() + interval '2 hours'
  where id = tests.id('branch_a1');
insert into public.branch_closures (restaurant_id, branch_id, starts_at, ends_at) values
  (tests.id('rest_a'), tests.id('branch_a1'), now() - interval '3 days', now() - interval '2 days'),   -- over
  (tests.id('rest_a'), tests.id('branch_a1'), now() + interval '1 day',  now() + interval '2 days'),    -- soon
  (tests.id('rest_a'), tests.id('branch_a1'), now() + interval '20 days', now() + interval '21 days');  -- far away

select tests.as_anon();
create temp table s2 on commit drop as select public.get_storefront('rest-a') -> 'branches' -> 0 as b;
select tests.ok((select (b ->> 'orders_paused_until')::timestamptz > now() from s2), 'paused orders say until when');
select tests.eq((select b ->> 'orders_paused' from s2), 'true', 'and are flagged as paused');
select tests.ok((select (b ->> 'temp_closed_until')::timestamptz > now() + interval '1 hour' from s2),
  'a temporary closure says when the branch reopens');
select tests.eq((select b ->> 'open_now' from s2), 'false', 'a temporarily closed branch is not open');
select tests.eq((select jsonb_array_length(b -> 'closures') from s2), 1,
  'only closure periods of the coming week are listed (past and far ones are left out)');
select tests.ok((select (b -> 'closures' -> 0 ->> 'starts_at')::timestamptz > now() from s2),
  'with their start');
select tests.ok((select not (b::text like '%reason%' or b::text like '%created_by%') from s2),
  'closure reasons and authors stay private');

select tests.as_superuser();
update public.branches set orders_paused_until = now() - interval '1 minute', temp_closed_until = now() - interval '1 minute'
  where id = tests.id('branch_a1');
select tests.as_anon();
select tests.eq(public.get_storefront('rest-a') -> 'branches' -> 0 -> 'orders_paused_until', 'null'::jsonb,
  'a pause that is over is not shown');

-- Menu links never take the page's own words ----------------------------------------------

select tests.as_user(tests.id('owner_a'));
create temp table ids (k text primary key, id uuid) on commit drop;
grant all on ids to authenticated;
insert into ids values ('en', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "إنجليزي"}, "slug": "en"}'));
insert into ids values ('order', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "اطلب"}, "slug": "Order"}'));
insert into ids values ('he', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "عبري"}, "slug": "he"}'));
insert into ids values ('menu', public.menu_save_category(tests.id('rest_a'), '{"name": {"ar": "قائمة"}, "slug": "menu"}'));

select tests.as_superuser();
select tests.eq((select slug::text from public.categories where id = (select id from ids where k = 'en')), 'en-2',
  'a section cannot take a language code as its link');
select tests.eq((select slug::text from public.categories where id = (select id from ids where k = 'order')), 'order-2',
  'nor the word of the order page');
select tests.eq((select slug::text from public.categories where id = (select id from ids where k = 'he')), 'he-2',
  'every language code is reserved');
select tests.eq((select slug::text from public.categories where id = (select id from ids where k = 'menu')), 'menu',
  'ordinary words stay as they are');
select tests.ok(private.is_reserved_menu_slug('AR') and private.is_reserved_menu_slug('table')
                and not private.is_reserved_menu_slug('arabic'), 'reserved words are matched exactly, in any case');
select tests.ok(not has_function_privilege('anon', 'private.is_reserved_menu_slug(text)', 'EXECUTE')
                and not has_function_privilege('authenticated', 'private.is_reserved_menu_slug(text)', 'EXECUTE'),
  'the reserved-word check is internal');

-- Search-engine title and description -------------------------------------------------------

select tests.as_user(tests.id('owner_a'));
select tests.lives(format($$select public.restaurant_save_profile(%L, %L)$$, tests.id('rest_a'), jsonb_build_object(
  'name', jsonb_build_object('ar', 'مطعم أ'),
  'description', jsonb_build_object('ar', 'أطيب برغر في المدينة'),
  'default_locale', 'ar', 'enabled_locales', jsonb_build_array('ar', 'en'),
  'seo_title', jsonb_build_object('ar', '  برغر مشوي على الفحم  ', 'en', 'Charcoal burgers', 'fr', 'non'),
  'seo_description', jsonb_build_object('ar', 'اطلب برغر مشوياً على الفحم عبر واتساب'))),
  'the owner saves a search title and description');
select tests.eq((public.dashboard_get_restaurant(tests.id('rest_a')) -> 'restaurant' -> 'seo' -> 'title'),
  '{"ar": "برغر مشوي على الفحم", "en": "Charcoal burgers"}'::jsonb,
  'the dashboard reads them back, trimmed and without unknown languages');

select tests.as_anon();
select tests.eq(public.get_storefront('rest-a') -> 'restaurant' -> 'seo' -> 'description' ->> 'ar',
  'اطلب برغر مشوياً على الفحم عبر واتساب', 'the restaurant page gets them');

select tests.as_user(tests.id('owner_a'));
select tests.lives(format($$select public.restaurant_save_profile(%L, %L)$$, tests.id('rest_a'), jsonb_build_object(
  'name', jsonb_build_object('ar', 'مطعم أ الجديد'), 'default_locale', 'ar',
  'enabled_locales', jsonb_build_array('ar', 'en'))),
  'a form without the search fields still saves');
select tests.eq((public.dashboard_get_restaurant(tests.id('rest_a')) -> 'restaurant' -> 'seo' -> 'title' ->> 'en'),
  'Charcoal burgers', 'and keeps the stored search title');

select tests.eq(tests.rv_fields(format($$select public.restaurant_save_profile(%L, %L)$$, tests.id('rest_a'),
  jsonb_build_object('name', jsonb_build_object('ar', 'مطعم أ'), 'default_locale', 'ar',
                     'enabled_locales', jsonb_build_array('ar'),
                     'seo_title', jsonb_build_object('ar', repeat('ب', 71)),
                     'seo_description', jsonb_build_object('en', repeat('x', 161))))),
  'seo_title:TEXT_TOO_LONG,seo_description:TEXT_TOO_LONG', 'search texts that would be cut off are refused');

select tests.lives(format($$select public.restaurant_save_profile(%L, %L)$$, tests.id('rest_a'), jsonb_build_object(
  'name', jsonb_build_object('ar', 'مطعم أ'), 'default_locale', 'ar', 'enabled_locales', jsonb_build_array('ar'),
  'seo_title', '{}'::jsonb, 'seo_description', '{}'::jsonb)),
  'emptying the search fields goes back to the automatic texts');
select tests.eq((public.dashboard_get_restaurant(tests.id('rest_a')) -> 'restaurant' -> 'seo'),
  '{"title": {}, "description": {}}'::jsonb, 'nothing is left of the custom texts');

select tests.as_user(tests.id('menu_a'));
select tests.throws(format($$select public.restaurant_save_profile(%L, %L)$$, tests.id('rest_a'), jsonb_build_object(
  'name', jsonb_build_object('ar', 'x'), 'default_locale', 'ar', 'enabled_locales', jsonb_build_array('ar'),
  'seo_title', jsonb_build_object('ar', 'x'))), '42501', null,
  'the menu manager cannot change the search texts');
select tests.as_user(tests.id('owner_b'));
select tests.throws(format($$select public.dashboard_get_restaurant(%L)$$, tests.id('rest_a')), '42501', null,
  'another restaurant cannot read them');

-- A line's options keep the menu order (group, then option), whatever order the page sent ----

select tests.as_service();
create temp table placed on commit drop as
select public.place_order(tests.order_json(jsonb_build_object(
  'customer_phone', '+972509990001',
  'items', jsonb_build_array(jsonb_build_object(
    'product_id', tests.id('burger_a'), 'variant_id', tests.id('double_a'), 'quantity', 1,
    'addon_ids', jsonb_build_array(tests.id('juice_a'), tests.id('bacon_a'), tests.id('cheese_a')))))))
  as receipt;
grant select on placed to anon;
select tests.eq((select jsonb_path_query_array(receipt, '$.lines[0].options[*].addon_name.ar') from placed),
  '["جبنة", "لحم مقدد", "عصير"]'::jsonb, 'the receipt lists the options as the menu does');
select tests.as_anon();
select tests.eq((select jsonb_path_query_array(public.get_order_confirmation(receipt ->> 'public_token'),
                                               '$.lines[0].options[*].addon_name.ar') from placed),
  '["جبنة", "لحم مقدد", "عصير"]'::jsonb, 'and so does the confirmation page');
