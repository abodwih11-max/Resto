-- Structural guarantees: if a future migration forgets one of these, CI fails.

select tests.eq(
  (select count(*)::int from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity),
  0, 'RLS is enabled on every table in public');

select tests.eq(
  (select count(*)::int from information_schema.role_table_grants
   where grantee = 'anon' and table_schema in ('public', 'private')),
  0, 'anon has no privilege on any table');

select tests.eq(
  (select count(*)::int from information_schema.role_table_grants
   where grantee = 'authenticated' and table_schema = 'private'),
  0, 'signed-in users cannot touch the private schema tables');

select tests.eq(
  (select count(*)::int from information_schema.role_table_grants
   where grantee = 'authenticated' and table_schema = 'public'
     and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')),
  0, 'authenticated never gets TRUNCATE, REFERENCES or TRIGGER');

select tests.eq(
  (select array_agg(distinct table_name::text order by table_name::text) from information_schema.role_table_grants
   where grantee = 'authenticated' and table_schema = 'public' and privilege_type = 'DELETE'),
  array['blocked_customers', 'branch_closures', 'opening_hours', 'platform_expenses',
        'product_addon_groups', 'product_images'],
  'authenticated can delete only from link, schedule and list tables');

select tests.eq(
  (select count(*)::int from pg_proc p
   where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
     and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  0, 'every security definer function pins its search_path');

select tests.eq(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE')),
  array['get_order_confirmation', 'get_storefront'],
  'visitors can execute only get_storefront and get_order_confirmation');

select tests.ok(
  not has_function_privilege('authenticated', 'public.place_order(jsonb)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.place_order(jsonb)', 'EXECUTE'),
  'place_order is callable by the server (service_role) only');

select tests.eq(
  (select count(*)::int from pg_proc p
   where p.pronamespace = 'private'::regnamespace and has_function_privilege('anon', p.oid, 'EXECUTE')),
  0, 'visitors cannot execute any private function');

select tests.eq(
  (select array_agg(t.tablename::text order by t.tablename) from pg_tables t
   where t.schemaname = 'public'
     and not exists (select 1 from information_schema.columns c
                     where c.table_schema = 'public' and c.table_name = t.tablename
                       and c.column_name = 'restaurant_id')),
  array['platform_admins', 'platform_expenses', 'platform_settings', 'profiles', 'restaurants',
        'role_permissions', 'subscription_plans'],
  'every table except the platform tables carries restaurant_id');

select tests.eq(
  (select count(*)::int from information_schema.columns c
   join pg_tables t on t.schemaname = c.table_schema and t.tablename = c.table_name
   where c.table_schema = 'public' and c.column_name = 'restaurant_id' and c.is_nullable = 'YES'
     and c.table_name not in ('admin_audit_logs', 'notification_logs')),
  0, 'restaurant_id is NOT NULL everywhere except the two log tables');
