-- Storefront and confirmation page, as an anonymous visitor.

select tests.as_service();
create temp table r on commit drop as select public.place_order(tests.order_json()) as receipt;
grant select on r to anon;

select tests.as_anon();
create temp table s on commit drop as select public.get_storefront('REST-A') as page;
select tests.eq((select page ->> 'mode' from s), 'live', 'the link works in any letter case');
select tests.eq((select page -> 'restaurant' ->> 'slug' from s), 'rest-a', 'restaurant data is returned');
select tests.eq((select jsonb_array_length(page -> 'categories') from s), 1, 'the hidden category is not published');
select tests.eq(
  (select array_agg(pr ->> 'slug' order by pr ->> 'slug')
   from s, jsonb_array_elements(page -> 'categories' -> 0 -> 'products') pr),
  array['burger', 'fries', 'soldout'], 'visible products only, sold-out ones flagged instead of hidden');
select tests.eq(
  (select pr ->> 'is_available' from s, jsonb_array_elements(page -> 'categories' -> 0 -> 'products') pr
   where pr ->> 'slug' = 'soldout'), 'false', 'a sold-out product is marked unavailable');
select tests.eq(
  (select jsonb_array_length(pr -> 'addon_groups') from s, jsonb_array_elements(page -> 'categories' -> 0 -> 'products') pr
   where pr ->> 'slug' = 'burger'), 2, 'the burger carries its two option groups');
select tests.eq((select jsonb_array_length(page -> 'branches') from s), 2, 'both branches are listed');
select tests.eq((select page -> 'branches' -> 0 ->> 'is_main' from s), 'true', 'the main branch comes first');
select tests.ok((select (page -> 'branches' -> 0 ->> 'open_now')::boolean from s), 'opening status is computed');
select tests.ok((select not (page::text like '%created_by%' or page::text like '%archived_at%'
                             or page::text like '%auto_cancel%') from s), 'no internal fields are published');

select tests.eq(public.get_storefront('no-such-place'), null::jsonb, 'an unknown link returns nothing');

-- Confirmation page through the unguessable token
create temp table conf on commit drop as
  select public.get_order_confirmation((select receipt ->> 'public_token' from r)) as page;
select tests.eq((select page ->> 'order_no' from conf), (select receipt ->> 'order_no' from r),
  'the customer sees the confirmation with the token');
select tests.ok((select not (page::text like '%972501234567%') from conf), 'the confirmation page hides the phone number');
select tests.eq(public.get_order_confirmation('0000000000000000000000000000000000'), null::jsonb,
  'a wrong token reveals nothing');
select tests.eq(public.get_order_confirmation('short'), null::jsonb, 'a short token is refused');

-- Visitors cannot reach anything else
select tests.throws($$select public.set_order_status(gen_random_uuid(), 'new', 'accepted')$$, '42501', null,
  'visitors cannot change orders');
select tests.throws($$select public.admin_create_restaurant('{}'::jsonb)$$, '42501', null,
  'visitors cannot call admin functions');
select tests.throws($$select private.restaurant_public_mode(gen_random_uuid())$$, '42501', null,
  'visitors cannot call internal functions');

-- Suspended or demo restaurants
select tests.as_superuser();
update public.subscriptions set status = 'suspended', overdue_since = current_date - 15
  where restaurant_id = tests.id('rest_b');
update public.subscriptions set status = 'pending_payment', current_period_start = null, current_period_end = null
  where restaurant_id = tests.id('rest_a');
select tests.as_anon();
select tests.eq(public.get_storefront('rest-b'), null::jsonb, 'a suspended restaurant has no public page');
select tests.eq(public.get_storefront('rest-a') ->> 'mode', 'demo', 'a Pending Payment restaurant shows a demonstration');
