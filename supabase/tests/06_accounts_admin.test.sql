-- Accounts and the admin dashboard (milestone 3): who-am-I, login by username, the admin
-- functions behind the restaurants list, the "new restaurant" form, the profile and its notes,
-- and the audited account actions.

-- get_my_context -------------------------------------------------------------
select tests.as_anon();
select tests.throws('select public.get_my_context()', '42501', null, 'visitors cannot call get_my_context');

select tests.as_user(tests.id('owner_a'));
select tests.eq(public.get_my_context() ->> 'user_id', tests.id('owner_a')::text, 'the context belongs to the caller');
select tests.eq(public.get_my_context() ->> 'email', 'owner.a@test.local', 'it carries the account email');
select tests.eq(jsonb_array_length(public.get_my_context() -> 'memberships'), 1, 'owner A has one membership');
select tests.eq(public.get_my_context() -> 'memberships' -> 0 ->> 'slug', 'rest-a', 'the membership names the restaurant');
select tests.eq(public.get_my_context() -> 'memberships' -> 0 ->> 'subscription_status', 'active',
  'the owner sees its subscription status');
select tests.eq(public.get_my_context() -> 'memberships' -> 0 ->> 'public_mode', 'live', 'and whether its page is live');
select tests.eq(public.get_my_context() ->> 'admin_role', null, 'an owner has no admin role');
select tests.eq((public.get_my_context() ->> 'is_platform_admin')::boolean, false, 'an owner is not an admin');

select tests.as_user(tests.id('manager_a1'));
select tests.eq(public.get_my_context() -> 'memberships' -> 0 ->> 'role', 'branch_manager', 'a branch manager sees its role');
select tests.ok(public.get_my_context() -> 'memberships' -> 0 -> 'subscription_status' = 'null'::jsonb,
  'a branch manager does not see the billing status');

select tests.as_user(tests.id('stranger'));
select tests.eq(public.get_my_context() -> 'memberships', '[]'::jsonb, 'a user without restaurants has no memberships');

select tests.as_user(tests.id('admin'), 'aal1');
select tests.eq(public.get_my_context() ->> 'admin_role', 'admin', 'an admin before MFA is told it is an admin');
select tests.eq((public.get_my_context() ->> 'is_platform_admin')::boolean, false, 'but has no admin rights before MFA');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((public.get_my_context() ->> 'is_platform_admin')::boolean, true, 'and has them after MFA');
select tests.eq(public.get_my_context() ->> 'aal', 'aal2', 'the assurance level is reported');

select tests.as_superuser();
update public.restaurants set archived_at = now() where id = tests.id('rest_b');
select tests.as_user(tests.id('owner_b'));
select tests.eq(public.get_my_context() -> 'memberships', '[]'::jsonb, 'an archived restaurant is not offered');
select tests.as_superuser();
update public.restaurants set archived_at = null where id = tests.id('rest_b');

-- Login by username ----------------------------------------------------------
update public.profiles set username = 'abu.ali' where id = tests.id('owner_a');
select tests.as_service();
select tests.eq(public.resolve_login_email('abu.ali'), 'owner.a@test.local', 'the server resolves a username to its email');
select tests.eq(public.resolve_login_email('  ABU.Ali '), 'owner.a@test.local', 'usernames are case-insensitive and trimmed');
select tests.eq(public.resolve_login_email('nobody'), null::text, 'an unknown username resolves to nothing');
select tests.eq(public.resolve_login_email('owner.a@test.local'), null::text, 'an email is not a username');
select tests.as_user(tests.id('owner_a'));
select tests.throws($$select public.resolve_login_email('abu.ali')$$, '42501', null,
  'signed-in users cannot turn usernames into emails');
select tests.as_anon();
select tests.throws($$select public.resolve_login_email('abu.ali')$$, '42501', null, 'visitors cannot either');

-- Admin functions are admin-only ---------------------------------------------
select tests.as_user(tests.id('owner_a'));
select tests.throws('select public.admin_list_restaurants()', '42501', 'FORBIDDEN', 'an owner cannot list restaurants');
select tests.throws(format('select public.admin_get_restaurant(%L)', tests.id('rest_a')), '42501', 'FORBIDDEN',
  'an owner cannot open the admin profile, even of its own restaurant');
select tests.throws(format($$select public.admin_add_restaurant_note(%L, 'x')$$, tests.id('rest_a')), '42501', 'FORBIDDEN',
  'an owner cannot write admin notes');
select tests.throws('select public.admin_list_plans()', '42501', 'FORBIDDEN', 'an owner cannot call the plans function');
select tests.throws($$select public.admin_find_user('owner.b@test.local')$$, '42501', 'FORBIDDEN',
  'an owner cannot look up accounts');
select tests.throws(format($$select public.admin_authorize_account_action(%L, 'password_set')$$, tests.id('owner_b')),
  '42501', 'FORBIDDEN', 'an owner cannot reset passwords');
select tests.throws(format($$select public.admin_update_restaurant(%L, '{"slug": "mine"}')$$, tests.id('rest_a')),
  '42501', 'FORBIDDEN', 'an owner cannot change its link');
select tests.throws($$select public.admin_validate_new_restaurant('{}')$$, '42501', 'FORBIDDEN',
  'an owner cannot use the new-restaurant validation');
select tests.as_user(tests.id('admin'), 'aal1');
select tests.throws('select public.admin_list_restaurants()', '42501', 'FORBIDDEN', 'an admin without MFA cannot list restaurants');
select tests.as_anon();
select tests.throws('select public.admin_list_restaurants()', '42501', null, 'visitors cannot call admin functions');

-- Validation of a new restaurant ----------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((select jsonb_array_length(public.admin_list_plans())), 1, 'the admin sees the active plans');
create temp table good on commit drop as select jsonb_build_object(
  'slug', 'falafel-house', 'name', '{"ar": "بيت الفلافل", "en": "Falafel House"}'::jsonb, 'plan_code', 'basic',
  'default_locale', 'ar', 'enabled_locales', '["ar", "en"]'::jsonb, 'whatsapp_e164', '+970591234567',
  'timezone', 'Asia/Hebron', 'owner_name', 'سامي', 'owner_username', 'sami', 'owner_phone', '+970599000111') as body;

select tests.eq(public.admin_validate_new_restaurant((select body from good)) -> 'errors', '[]'::jsonb,
  'a valid request has no errors');
select tests.eq(
  (select jsonb_agg((e ->> 'field') || ':' || (e ->> 'key') order by e ->> 'field')
   from jsonb_array_elements(public.admin_validate_new_restaurant(jsonb_build_object(
     'slug', 'admin', 'name', '{"ar": " "}'::jsonb, 'plan_code', 'gold', 'default_locale', 'fr',
     'whatsapp_e164', '0521234567', 'timezone', 'Mars/Base', 'template', 'retro', 'discount_percent', '150',
     'owner_username', 'Bad Name', 'owner_phone', '052')) -> 'errors') e),
  '["default_locale:INVALID_LOCALE", "discount_percent:INVALID_DISCOUNT", "name:INVALID_NAME", "owner_phone:INVALID_PHONE", "owner_username:INVALID_USERNAME", "plan_code:PLAN_NOT_FOUND", "slug:RESERVED_SLUG", "template:INVALID_TEMPLATE", "timezone:INVALID_TIMEZONE", "whatsapp_e164:INVALID_WHATSAPP"]'::jsonb,
  'every problem is reported at once, per field');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || '{"slug": "rest-a"}') -> 'errors' -> 0 ->> 'key',
  'SLUG_TAKEN', 'a link in use is refused');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || '{"slug": " Rest-A "}') -> 'errors' -> 0 ->> 'key',
  'SLUG_TAKEN', 'whatever the letter case or spaces');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || '{"slug": "ab"}') -> 'errors' -> 0 ->> 'key',
  'INVALID_SLUG', 'a link needs at least three characters');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || '{"owner_username": "Abu.Ali"}') -> 'errors' -> 0 ->> 'key',
  'USERNAME_TAKEN', 'a username in use is refused');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || '{"enabled_locales": ["he"]}') -> 'errors' -> 0 ->> 'key',
  'INVALID_LOCALES', 'the default language must be enabled');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || jsonb_build_object('owner_user_id', tests.id('admin')))
                  -> 'errors' -> 0 ->> 'key',
  'OWNER_IS_ADMIN', 'a platform admin cannot be linked as an owner');
select tests.eq(public.admin_validate_new_restaurant((select body from good) || jsonb_build_object('owner_user_id', gen_random_uuid()))
                  -> 'errors' -> 0 ->> 'key',
  'OWNER_NOT_FOUND', 'the owner account must exist');

-- Creating a restaurant with its owner ----------------------------------------
-- the server creates the owner's auth account first (Auth admin API), then calls the function
select tests.as_superuser();
create temp table new_owner on commit drop as select gen_random_uuid() as id;
insert into auth.users (id, email) select id, 'sami@test.local' from new_owner;
grant select on new_owner to authenticated;

select tests.as_user(tests.id('admin'), 'aal2');
create temp table created on commit drop as
  select public.admin_create_restaurant((select body from good) || jsonb_build_object('owner_user_id', (select id from new_owner))) as rid;

select tests.as_superuser();
select tests.eq((select username::text || '/' || phone || '/' || full_name || '/' || locale
                 from public.profiles where id = (select id from new_owner)),
  'sami/+970599000111/سامي/ar', 'the owner profile stores username, phone, name and language');
select tests.eq((select role from public.restaurant_users where restaurant_id = (select rid from created)), 'owner',
  'the owner is linked');
select tests.eq((select timezone || ' ' || whatsapp_e164 from public.branches
                 where restaurant_id = (select rid from created) and is_main),
  'Asia/Hebron +970591234567', 'the main branch keeps its time zone and WhatsApp number');
select tests.eq((select enabled_locales from public.restaurants where id = (select rid from created)), array['ar', 'en'],
  'the enabled languages are stored in order');
select tests.eq((select status from public.subscriptions where restaurant_id = (select rid from created)), 'pending_payment',
  'the restaurant starts in Pending Payment');

select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format('select public.admin_create_restaurant(%L)', (select body from good)), 'RV001', 'SLUG_TAKEN',
  'the same link twice is refused with a clear reason');
select tests.throws(format('select public.admin_create_restaurant(%L)', (select body from good) || '{"slug": "other-place", "owner_username": "sami"}'),
  'RV001', 'USERNAME_TAKEN', 'a taken username is refused before anything is written');
select tests.eq((select count(*)::int from public.restaurants where slug = 'other-place'), 0, 'nothing was written');

-- an existing account (owner B) becomes the owner of a second restaurant and keeps its data
create temp table second on commit drop as
  select public.admin_create_restaurant((select body from good) || jsonb_build_object(
    'slug', 'second-place', 'name', '{"ar": "المكان الثاني"}'::jsonb, 'enabled_locales', '["ar"]'::jsonb,
    'whatsapp_e164', '+972541234500', 'owner_user_id', tests.id('owner_b'),
    'owner_name', 'Someone Else', 'owner_username', 'owner.b', 'owner_phone', '+972541111111')) as rid;
select tests.as_superuser();
select tests.eq((select full_name || '/' || coalesce(username::text, '-') || '/' || coalesce(phone, '-')
                 from public.profiles where id = tests.id('owner_b')),
  'owner.b@test.local/owner.b/+972541111111', 'an existing account keeps its name and only gains missing fields');
select tests.eq((select count(*)::int from public.restaurant_users where user_id = tests.id('owner_b') and role = 'owner'), 2,
  'one owner can hold two restaurants');

-- Restaurants list -------------------------------------------------------------
-- (everything in a test transaction has the same now(); make the last restaurant visibly newer)
update public.restaurants set created_at = created_at + interval '1 minute' where slug = 'second-place';
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq((public.admin_list_restaurants() ->> 'total')::int, 4, 'the admin lists every restaurant');
select tests.eq(public.admin_list_restaurants('falafel') -> 'rows' -> 0 ->> 'slug', 'falafel-house', 'search by link');
select tests.eq(public.admin_list_restaurants('الفلافل') -> 'rows' -> 0 ->> 'slug', 'falafel-house', 'search by name in any language');
select tests.eq((public.admin_list_restaurants('SAMI@test') ->> 'total')::int, 1, 'search by owner email');
select tests.eq((public.admin_list_restaurants('0599000111') ->> 'total')::int, 1, 'search by owner phone typed in local format');
select tests.eq(public.admin_list_restaurants('059-123-4567') -> 'rows' -> 0 ->> 'slug', 'falafel-house', 'search by WhatsApp number');
select tests.eq((public.admin_list_restaurants('100%') ->> 'total')::int, 0, 'wildcards in the search are taken literally');
select tests.eq((public.admin_list_restaurants(null, 'pending_payment') ->> 'total')::int, 2, 'filter by subscription status');
select tests.eq((public.admin_list_restaurants() -> 'counts' ->> 'active')::int, 2, 'counts per status');
select tests.eq(jsonb_array_length(public.admin_list_restaurants(null, null, 1, 1) -> 'rows'), 1, 'pagination');
select tests.eq(public.admin_list_restaurants() -> 'rows' -> 0 ->> 'slug', 'second-place', 'newest first');
select tests.eq(public.admin_list_restaurants('falafel') -> 'rows' -> 0 -> 'owner' ->> 'email', 'sami@test.local',
  'each row names its owner');
select tests.throws($$select public.admin_list_restaurants(null, 'deleted')$$, 'RV001', 'INVALID_STATUS',
  'an unknown status filter is refused');

-- Restaurant profile -------------------------------------------------------------
create temp table prof on commit drop as select public.admin_get_restaurant((select rid from created)) as p;
select tests.eq((select p -> 'restaurant' ->> 'slug' from prof), 'falafel-house', 'the profile opens');
select tests.eq((select p -> 'members' -> 0 ->> 'email' from prof), 'sami@test.local', 'it shows the owner email');
select tests.eq((select p -> 'subscription' ->> 'plan_code' from prof), 'basic', 'and the plan');
select tests.eq((select p ->> 'public_mode' from prof), 'demo', 'and how visitors see the page');
select tests.eq((select jsonb_array_length(p -> 'billing_events') from prof), 1, 'with the billing history');
select tests.eq((select p -> 'main_branch' ->> 'whatsapp_e164' from prof), '+970591234567', 'and the main branch contact');
select tests.eq(public.admin_get_restaurant(gen_random_uuid()), null::jsonb, 'an unknown restaurant returns nothing');

-- Internal notes -------------------------------------------------------------------
select tests.throws(format($$select public.admin_add_restaurant_note(%L, '   ')$$, (select rid from created)), 'RV001', 'INVALID_NOTE',
  'an empty note is refused');
select tests.throws(format($$select public.admin_add_restaurant_note(%L, 'x')$$, gen_random_uuid()), 'RV001', 'NOT_FOUND',
  'a note needs an existing restaurant');
select tests.lives(format($$select public.admin_add_restaurant_note(%L, 'وعد بالدفع يوم الأحد')$$, (select rid from created)),
  'the admin writes an internal note');
select tests.eq(public.admin_get_restaurant((select rid from created)) -> 'notes' -> 0 ->> 'body', 'وعد بالدفع يوم الأحد',
  'the note appears in the profile');
select tests.eq(public.admin_get_restaurant((select rid from created)) -> 'notes' -> 0 ->> 'author_name', 'admin@test.local',
  'with its author');
select tests.as_user((select id from new_owner));
select tests.eq((select count(*)::int from public.restaurant_notes), 0, 'the restaurant never sees internal notes');

-- Editing the basics ------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws(format($$select public.admin_update_restaurant(%L, '{"slug": "dashboard"}')$$, (select rid from created)),
  'RV001', 'RESERVED_SLUG', 'a reserved link is refused');
select tests.throws(format($$select public.admin_update_restaurant(%L, '{"slug": "rest-b"}')$$, (select rid from created)),
  'RV001', 'SLUG_TAKEN', 'the link of another restaurant is refused');
select tests.throws(format($$select public.admin_update_restaurant(%L, '{"default_locale": "he"}')$$, (select rid from created)),
  'RV001', 'INVALID_LOCALES', 'the default language must stay enabled');
select tests.throws(format($$select public.admin_update_restaurant(%L, '{"whatsapp_e164": "123"}')$$, (select rid from created)),
  'RV001', 'INVALID_WHATSAPP', 'an invalid WhatsApp number is refused');
select tests.lives(format($$select public.admin_update_restaurant(%L, '{"slug": "falafel-house"}')$$, (select rid from created)),
  'keeping the same link is allowed');
select tests.lives(format($$select public.admin_update_restaurant(%L, '{"slug": "Falafel-Hebron", "name": {"ar": "بيت الفلافل - الخليل"}, "enabled_locales": ["ar", "he", "en"], "whatsapp_e164": "+970592222333"}')$$,
                          (select rid from created)),
  'the admin corrects the link, name, languages and WhatsApp number');
select tests.as_superuser();
select tests.eq((select slug::text || ' ' || array_to_string(enabled_locales, ',') || ' ' || (name ->> 'ar')
                 from public.restaurants where id = (select rid from created)),
  'falafel-hebron ar,he,en بيت الفلافل - الخليل', 'the changes are saved');
select tests.eq((select whatsapp_e164 from public.branches where restaurant_id = (select rid from created) and is_main),
  '+970592222333', 'the main branch number is updated');
select tests.eq((select count(*)::int from public.admin_audit_logs
                 where restaurant_id = (select rid from created) and entity in ('restaurants', 'branches') and action = 'update'),
  2, 'the link and WhatsApp changes are audited');

-- Accounts ---------------------------------------------------------------------------------
select tests.as_user(tests.id('admin'), 'aal2');
select tests.eq(public.admin_find_user('SAMI@test.local') ->> 'user_id', (select id::text from new_owner),
  'an account is found by email in any letter case');
select tests.eq(jsonb_array_length(public.admin_find_user('owner.b@test.local') -> 'restaurants'), 2,
  'with the restaurants it belongs to');
select tests.eq(public.admin_find_user('nobody@test.local'), null::jsonb, 'an unknown email finds nothing');
select tests.ok((public.admin_find_user('admin@test.local') ->> 'is_platform_admin')::boolean, 'admins are flagged');

select tests.lives(format($$select public.admin_authorize_account_action(%L, 'password_set', %L)$$,
                          (select id from new_owner), (select rid from created)),
  'the admin may reset an owner password');
select tests.throws(format($$select public.admin_authorize_account_action(%L, 'password_set')$$, tests.id('admin')),
  '42501', 'FORBIDDEN', 'admins cannot reset another admin''s password from the dashboard');
select tests.throws(format($$select public.admin_authorize_account_action(%L, 'delete_everything')$$, (select id from new_owner)),
  'RV001', 'INVALID_ACTION', 'only known account actions are accepted');
select tests.throws(format($$select public.admin_authorize_account_action(%L, 'password_set')$$, gen_random_uuid()),
  'RV001', 'USER_NOT_FOUND', 'the account must exist');
select tests.lives(format($$select public.admin_authorize_account_action(%L, 'user_creation_rolled_back', null, '{"email": "gone@test.local", "password": "secret"}')$$,
                          gen_random_uuid()),
  'a rolled back account is recorded after it is deleted');
select tests.as_superuser();
select tests.eq((select after ->> 'email' from public.admin_audit_logs
                 where action = 'password_set' and entity_id = (select id::text from new_owner)),
  'sami@test.local', 'the reset is audited with the account email');
select tests.eq((select actor_id from public.admin_audit_logs where action = 'password_set'), tests.id('admin'),
  'and the admin who did it');
select tests.eq((select after ->> 'email' from public.admin_audit_logs where action = 'user_creation_rolled_back'),
  'gone@test.local', 'a deleted account keeps its email in the log');
select tests.ok(not exists (select 1 from public.admin_audit_logs where after ? 'password'),
  'a password never reaches the audit log');

-- Bootstrapping an admin (server only) ---------------------------------------------------------
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000ad02', 'second.admin@test.local');
select tests.as_user(tests.id('admin'), 'aal2');
select tests.throws($$select public.service_bootstrap_admin('second.admin@test.local', 'Second')$$, '42501', null,
  'even an admin cannot call the bootstrap function');
select tests.as_service();
select tests.eq(public.service_bootstrap_admin('Second.Admin@test.local', 'المدير الثاني', 'boss'),
  '00000000-0000-0000-0000-00000000ad02'::uuid, 'the server makes an existing account an admin');
select tests.lives($$select public.service_bootstrap_admin('second.admin@test.local')$$, 'running it again is harmless');
select tests.throws($$select public.service_bootstrap_admin('ghost@test.local')$$, 'RV001', 'USER_NOT_FOUND',
  'the auth account must exist first');
select tests.as_superuser();
select tests.eq((select full_name || '/' || username::text from public.profiles where id = '00000000-0000-0000-0000-00000000ad02'),
  'المدير الثاني/boss', 'the admin profile keeps its name and username');
update public.platform_admins set revoked_at = now() where user_id = '00000000-0000-0000-0000-00000000ad02';
select tests.as_service();
select public.service_bootstrap_admin('second.admin@test.local');
select tests.as_superuser();
select tests.eq((select revoked_at from public.platform_admins where user_id = '00000000-0000-0000-0000-00000000ad02'),
  null::timestamptz, 'a revoked admin can be restored');
