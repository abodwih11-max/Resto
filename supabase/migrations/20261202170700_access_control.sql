-- Access control.
--
-- Model
--   anon           (storefront visitors) has NO privilege on any table. It can only execute
--                  the public RPCs granted explicitly (get_storefront, get_order_confirmation).
--   authenticated  (platform admins, owners, staff) gets explicit table/column grants, and every
--                  row is filtered by RLS policies built on the helpers below.
--   service_role   (server only) bypasses RLS; used for cron jobs, webhooks, user management and
--                  place_order (called by our server route after bot and rate checks).
--
-- Scope rules (fixes the "branch_id is null" loophole of the first draft):
--   * restaurant-level data (settings, billing, staff, AI) requires a restaurant-WIDE membership
--     (restaurant_users.branch_id is null) holding the permission;
--   * branch-level data (orders, hours, zones) requires the permission on THAT branch
--     (restaurant-wide membership, or a membership scoped to the same branch);
--   * the shared menu can be read by any membership holding menu.read, whatever its scope.
--   * platform admins must be signed in with MFA (JWT aal = aal2) to be treated as admins.

------------------------------------------------------------------------------
-- Role permissions (seed). Phase 2 shows staff roles in the UI; the database knows them now.
------------------------------------------------------------------------------
insert into public.role_permissions (role, permission)
select 'owner', p from unnest(array[
  'restaurant.read', 'restaurant.update', 'branch.read', 'branch.update', 'hours.write',
  'orders.pause', 'zones.write', 'menu.read', 'menu.write', 'branding.read', 'branding.write',
  'ai.use', 'orders.read', 'orders.update_status', 'customers.block', 'analytics.read',
  'analytics.products', 'staff.read', 'staff.manage', 'billing.read', 'support.use'
]) p
union all
select 'branch_manager', p from unnest(array[
  'restaurant.read', 'branch.read', 'branch.update', 'hours.write', 'orders.pause', 'zones.write',
  'menu.read', 'orders.read', 'orders.update_status', 'analytics.read'
]) p
union all
select 'order_staff', p from unnest(array[
  'restaurant.read', 'branch.read', 'orders.read', 'orders.update_status', 'orders.pause'
]) p
union all
select 'menu_manager', p from unnest(array[
  'restaurant.read', 'menu.read', 'menu.write', 'branding.read', 'branding.write', 'ai.use',
  'analytics.products'
]) p;

------------------------------------------------------------------------------
-- Helper functions (security definer: they read memberships without recursing into RLS)
------------------------------------------------------------------------------

create or replace function private.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
     and exists (
       select 1 from public.platform_admins pa
       where pa.user_id = (select auth.uid())
         and pa.role = 'admin'
         and pa.revoked_at is null)
$$;

-- Restaurants where the caller holds perm through a restaurant-WIDE membership.
create or replace function private.restaurant_ids_with(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select ru.restaurant_id
  from public.restaurant_users ru
  join public.role_permissions rp on rp.role = ru.role and rp.permission = perm
  where ru.user_id = (select auth.uid())
    and ru.status = 'active'
    and ru.branch_id is null
$$;

-- Restaurants where the caller holds perm through ANY membership (used for the shared menu).
create or replace function private.restaurant_ids_any_scope_with(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select ru.restaurant_id
  from public.restaurant_users ru
  join public.role_permissions rp on rp.role = ru.role and rp.permission = perm
  where ru.user_id = (select auth.uid())
    and ru.status = 'active'
$$;

-- Branches where the caller holds perm (restaurant-wide membership covers every branch).
create or replace function private.branch_ids_with(perm text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id
  from public.restaurant_users ru
  join public.role_permissions rp on rp.role = ru.role and rp.permission = perm
  join public.branches b on b.restaurant_id = ru.restaurant_id
  where ru.user_id = (select auth.uid())
    and ru.status = 'active'
    and (ru.branch_id is null or ru.branch_id = b.id)
$$;

-- Users who share a restaurant where the caller can read the staff list.
create or replace function private.colleague_user_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select ru.user_id
  from public.restaurant_users ru
  where ru.restaurant_id in (select private.restaurant_ids_with('staff.read'))
$$;

-- Scalar forms for use inside RPCs.
create or replace function private.can_restaurant(rid uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin() or rid in (select private.restaurant_ids_with(perm))
$$;

create or replace function private.can_branch(rid uuid, bid uuid, perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin()
      or (bid is not null
          and bid in (select private.branch_ids_with(perm))
          and exists (select 1 from public.branches b where b.id = bid and b.restaurant_id = rid))
$$;

-- What visitors see for a restaurant: 'live', 'demo' (Pending Payment) or 'off'.
create or replace function private.restaurant_public_mode(rid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
             when r.archived_at is not null then 'off'
             when s.status = 'pending_payment' then 'demo'
             when s.status in ('trial', 'active', 'payment_overdue', 'grace_period') then 'live'
             else 'off'
           end
    from public.restaurants r
    join public.subscriptions s on s.restaurant_id = r.id
    where r.id = rid), 'off')
$$;

revoke all on all functions in schema private from public;
grant execute on function
  private.is_platform_admin(),
  private.restaurant_ids_with(text),
  private.restaurant_ids_any_scope_with(text),
  private.branch_ids_with(text),
  private.colleague_user_ids(),
  private.can_restaurant(uuid, text),
  private.can_branch(uuid, uuid, text),
  private.restaurant_public_mode(uuid),
  private.is_localized(jsonb),
  private.is_localized_or_empty(jsonb),
  private.is_e164(text),
  private.is_slug(text),
  private.is_reserved_slug(text),
  private.is_valid_timezone(text)
to authenticated, service_role;

------------------------------------------------------------------------------
-- Grants: start from nothing, then grant exactly what each role needs
------------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;

grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke all on all tables in schema private from public, anon, authenticated;

-- Enable RLS on every table in public (a test fails if a future table forgets it).
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Platform tables
------------------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (full_name, phone, locale) on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid())
         or (select private.is_platform_admin())
         or id in (select private.colleague_user_ids()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

grant select on public.platform_admins to authenticated;
create policy platform_admins_select on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_platform_admin()));

grant select on public.role_permissions to authenticated;
create policy role_permissions_select on public.role_permissions for select to authenticated
  using (true);

grant select, insert, update on public.platform_settings to authenticated;
create policy platform_settings_admin on public.platform_settings for all to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));

grant select on public.admin_audit_logs to authenticated;
create policy admin_audit_logs_select on public.admin_audit_logs for select to authenticated
  using ((select private.is_platform_admin()));

grant select, insert, update on public.subscription_plans to authenticated;
create policy subscription_plans_select on public.subscription_plans for select to authenticated
  using ((select private.is_platform_admin())
         or (is_public and is_active)
         or id in (select s.plan_id from public.subscriptions s
                   where s.restaurant_id in (select private.restaurant_ids_with('billing.read'))));
create policy subscription_plans_insert on public.subscription_plans for insert to authenticated
  with check ((select private.is_platform_admin()));
create policy subscription_plans_update on public.subscription_plans for update to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));

grant select, insert, update, delete on public.platform_expenses to authenticated;
create policy platform_expenses_admin on public.platform_expenses for all to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));

------------------------------------------------------------------------------
-- Tenancy
------------------------------------------------------------------------------
grant select on public.restaurants to authenticated;
grant update (name, description, default_locale, enabled_locales, seo) on public.restaurants to authenticated;
create policy restaurants_select on public.restaurants for select to authenticated
  using ((select private.is_platform_admin())
         or id in (select private.restaurant_ids_any_scope_with('restaurant.read')));
create policy restaurants_update on public.restaurants for update to authenticated
  using ((select private.is_platform_admin())
         or id in (select private.restaurant_ids_with('restaurant.update')))
  with check ((select private.is_platform_admin())
              or id in (select private.restaurant_ids_with('restaurant.update')));

grant select on public.branches to authenticated;
grant update (name, address, latitude, longitude, timezone, prep_minutes, min_order,
              accepts_delivery, accepts_pickup, temp_closed_until, whatsapp_e164,
              auto_cancel_new_minutes) on public.branches to authenticated;
create policy branches_select on public.branches for select to authenticated
  using ((select private.is_platform_admin())
         or id in (select private.branch_ids_with('branch.read')));
create policy branches_update on public.branches for update to authenticated
  using ((select private.is_platform_admin())
         or id in (select private.branch_ids_with('branch.update')))
  with check ((select private.is_platform_admin())
              or id in (select private.branch_ids_with('branch.update')));

grant select on public.restaurant_users to authenticated;
create policy restaurant_users_select on public.restaurant_users for select to authenticated
  using (user_id = (select auth.uid())
         or (select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('staff.read')));

grant select on public.restaurant_branding to authenticated;
grant update (template, colors, font, button_style, card_style, image_size, logo_path, cover_path)
  on public.restaurant_branding to authenticated;
create policy restaurant_branding_select on public.restaurant_branding for select to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_any_scope_with('branding.read')));
create policy restaurant_branding_update on public.restaurant_branding for update to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('branding.write')))
  with check ((select private.is_platform_admin())
              or restaurant_id in (select private.restaurant_ids_with('branding.write')));

grant select, insert on public.restaurant_notes to authenticated;
create policy restaurant_notes_admin on public.restaurant_notes for all to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));

------------------------------------------------------------------------------
-- Menu: readable with menu.read (any scope), writable with menu.write (restaurant-wide)
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['categories', 'products', 'product_variants', 'addon_groups', 'addons',
                           'product_images', 'product_addon_groups'] loop
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format($p$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select private.is_platform_admin())
               or restaurant_id in (select private.restaurant_ids_any_scope_with('menu.read')))$p$, t);
    execute format($p$
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check ((select private.is_platform_admin())
                    or restaurant_id in (select private.restaurant_ids_with('menu.write')))$p$, t);
    execute format($p$
      create policy %1$s_update on public.%1$I for update to authenticated
        using ((select private.is_platform_admin())
               or restaurant_id in (select private.restaurant_ids_with('menu.write')))
        with check ((select private.is_platform_admin())
                    or restaurant_id in (select private.restaurant_ids_with('menu.write')))$p$, t);
  end loop;
  -- link rows and images are removed for real; everything else is soft-deleted (deleted_at)
  foreach t in array array['product_images', 'product_addon_groups'] loop
    execute format('grant delete on public.%I to authenticated', t);
    execute format($p$
      create policy %1$s_delete on public.%1$I for delete to authenticated
        using ((select private.is_platform_admin())
               or restaurant_id in (select private.restaurant_ids_with('menu.write')))$p$, t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Branch operations: per-branch permissions
------------------------------------------------------------------------------
do $$
declare
  t text;
  write_perm text;
begin
  foreach t in array array['opening_hours', 'branch_closures', 'delivery_zones'] loop
    write_perm := case when t = 'delivery_zones' then 'zones.write' else 'hours.write' end;
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format($p$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select private.is_platform_admin())
               or branch_id in (select private.branch_ids_with('branch.read')))$p$, t);
    execute format($p$
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check ((select private.is_platform_admin())
                    or branch_id in (select private.branch_ids_with(%2$L)))$p$, t, write_perm);
    execute format($p$
      create policy %1$s_update on public.%1$I for update to authenticated
        using ((select private.is_platform_admin())
               or branch_id in (select private.branch_ids_with(%2$L)))
        with check ((select private.is_platform_admin())
                    or branch_id in (select private.branch_ids_with(%2$L)))$p$, t, write_perm);
  end loop;
  -- zones are deactivated, never deleted (orders reference them)
  foreach t in array array['opening_hours', 'branch_closures'] loop
    execute format('grant delete on public.%I to authenticated', t);
    execute format($p$
      create policy %1$s_delete on public.%1$I for delete to authenticated
        using ((select private.is_platform_admin())
               or branch_id in (select private.branch_ids_with('hours.write')))$p$, t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Orders: read-only through tables; all writes go through RPCs
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['orders', 'order_items', 'order_item_options', 'order_status_history'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select private.is_platform_admin())
               or branch_id in (select private.branch_ids_with('orders.read')))$p$, t);
  end loop;
end
$$;

grant select, insert, delete on public.blocked_customers to authenticated;
create policy blocked_customers_select on public.blocked_customers for select to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('customers.block')));
create policy blocked_customers_insert on public.blocked_customers for insert to authenticated
  with check ((select private.is_platform_admin())
              or restaurant_id in (select private.restaurant_ids_with('customers.block')));
create policy blocked_customers_delete on public.blocked_customers for delete to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('customers.block')));

------------------------------------------------------------------------------
-- Billing: owners read their own; every write is an admin RPC
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['subscriptions', 'invoices', 'invoice_items', 'payments', 'billing_events'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select private.is_platform_admin())
               or restaurant_id in (select private.restaurant_ids_with('billing.read')))$p$, t);
  end loop;
end
$$;

grant select on public.notification_logs to authenticated;
create policy notification_logs_select on public.notification_logs for select to authenticated
  using ((select private.is_platform_admin()));

------------------------------------------------------------------------------
-- AI, design history, analytics, support
------------------------------------------------------------------------------
grant select on public.ai_jobs, public.ai_job_files to authenticated;
create policy ai_jobs_select on public.ai_jobs for select to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('ai.use')));
create policy ai_job_files_select on public.ai_job_files for select to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('ai.use')));

grant select on public.ai_usage to authenticated;
create policy ai_usage_select on public.ai_usage for select to authenticated
  using ((select private.is_platform_admin()));

grant select on public.design_versions to authenticated;
create policy design_versions_select on public.design_versions for select to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_any_scope_with('branding.read')));

grant select on public.analytics_events to authenticated;
create policy analytics_events_select on public.analytics_events for select to authenticated
  using ((select private.is_platform_admin()));

grant select, insert on public.support_tickets to authenticated;
grant update (status, priority) on public.support_tickets to authenticated;
create policy support_tickets_select on public.support_tickets for select to authenticated
  using ((select private.is_platform_admin())
         or restaurant_id in (select private.restaurant_ids_with('support.use')));
create policy support_tickets_insert on public.support_tickets for insert to authenticated
  with check (created_by = (select auth.uid())
              and status = 'open'
              and ((select private.is_platform_admin())
                   or restaurant_id in (select private.restaurant_ids_with('support.use'))));
create policy support_tickets_update on public.support_tickets for update to authenticated
  using ((select private.is_platform_admin()))
  with check ((select private.is_platform_admin()));
