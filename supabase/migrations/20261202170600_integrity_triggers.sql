-- Integrity triggers. They fire for every role, including service_role and the dashboard SQL
-- editor, so these guarantees do not depend on application code:
--   * updated_at maintenance
--   * a row can never move to another restaurant/branch
--   * ledgers and histories are append-only
--   * order snapshots and issued invoices are frozen
--   * sensitive changes are written to admin_audit_logs

------------------------------------------------------------------------------
-- updated_at
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'platform_settings', 'restaurants', 'branches', 'restaurant_branding',
    'categories', 'products', 'product_variants', 'addon_groups', 'addons', 'delivery_zones',
    'subscriptions', 'support_tickets'
  ] loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function private.set_updated_at()', t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Tenant immutability
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'branches', 'restaurant_users', 'restaurant_branding', 'restaurant_notes',
    'categories', 'products', 'product_images', 'product_variants', 'addon_groups', 'addons',
    'product_addon_groups', 'opening_hours', 'branch_closures', 'delivery_zones',
    'orders', 'blocked_customers', 'subscriptions', 'invoices', 'invoice_items',
    'ai_jobs', 'ai_job_files', 'support_tickets'
  ] loop
    execute format(
      'create trigger forbid_tenant_change before update on public.%I
         for each row execute function private.forbid_tenant_change()', t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Append-only tables
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'admin_audit_logs', 'order_status_history', 'payments', 'billing_events',
    'design_versions', 'ai_usage'
  ] loop
    execute format(
      'create trigger append_only before update or delete on public.%I
         for each row execute function private.forbid_update_delete()', t);
    execute format(
      'create trigger append_only_truncate before truncate on public.%I
         for each statement execute function private.forbid_update_delete()', t);
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Orders: frozen snapshot
------------------------------------------------------------------------------

-- Only the lifecycle columns may change; customer data may change only when the order is
-- being anonymized (retention job). Orders are never deleted.
create or replace function private.freeze_order() returns trigger
language plpgsql set search_path = '' as $$
declare
  lifecycle text[] := array['status', 'status_changed_at', 'accepted_at', 'ready_at', 'completed_at',
                            'cancelled_at', 'cancel_reason', 'cancelled_by'];
  personal text[] := array['customer_name', 'customer_phone', 'address', 'notes', 'ip_hash', 'ua_hash',
                           'anonymized_at'];
begin
  if tg_op = 'DELETE' then
    raise exception 'orders are never deleted' using errcode = 'RA001';
  end if;
  if (to_jsonb(new) - lifecycle - personal) <> (to_jsonb(old) - lifecycle - personal) then
    raise exception 'order % is frozen: prices and contents cannot change', old.id using errcode = 'RF001';
  end if;
  if new.anonymized_at is null
     and (to_jsonb(new) - lifecycle) <> (to_jsonb(old) - lifecycle) then
    raise exception 'customer data of order % changes only through anonymization', old.id using errcode = 'RF001';
  end if;
  return new;
end
$$;

create trigger freeze_order before update or delete on public.orders
  for each row execute function private.freeze_order();
create trigger freeze_order_truncate before truncate on public.orders
  for each statement execute function private.forbid_update_delete();

-- Order lines: immutable, except that a link to a hard-deleted menu row may become null.
create or replace function private.freeze_order_lines() returns trigger
language plpgsql set search_path = '' as $$
declare
  links text[] := array['product_id', 'variant_id', 'addon_id'];
  o jsonb;
  n jsonb;
  k text;
begin
  if tg_op = 'DELETE' then
    raise exception '%.% is append-only', tg_table_schema, tg_table_name using errcode = 'RA001';
  end if;
  o := to_jsonb(old);
  n := to_jsonb(new);
  if (n - links) <> (o - links) then
    raise exception 'order lines are frozen' using errcode = 'RF001';
  end if;
  foreach k in array links loop
    if n ? k and (n ->> k) is distinct from (o ->> k) and (n ->> k) is not null then
      raise exception 'order lines are frozen' using errcode = 'RF001';
    end if;
  end loop;
  return new;
end
$$;

create trigger freeze_order_lines before update or delete on public.order_items
  for each row execute function private.freeze_order_lines();
create trigger freeze_order_lines before update or delete on public.order_item_options
  for each row execute function private.freeze_order_lines();

------------------------------------------------------------------------------
-- Invoices: frozen once issued
------------------------------------------------------------------------------

create or replace function private.freeze_issued_invoice() returns trigger
language plpgsql set search_path = '' as $$
declare
  mutable text[] := array['status', 'external_doc_id', 'allocation_number', 'void_reason', 'voided_at'];
begin
  if old.status = 'draft' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'issued invoice % cannot be deleted; void it instead', old.invoice_no using errcode = 'RF001';
  end if;
  if (to_jsonb(new) - mutable) <> (to_jsonb(old) - mutable) then
    raise exception 'issued invoice % is frozen', old.invoice_no using errcode = 'RF001';
  end if;
  if old.status = 'void' and new.status <> 'void' then
    raise exception 'void invoice % cannot be reopened', old.invoice_no using errcode = 'RF001';
  end if;
  return new;
end
$$;

create trigger freeze_issued_invoice before update or delete on public.invoices
  for each row execute function private.freeze_issued_invoice();

create or replace function private.freeze_issued_invoice_items() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_status text;
begin
  select i.status into v_status
  from public.invoices i
  where i.id = coalesce(new.invoice_id, old.invoice_id);
  if v_status is distinct from 'draft' and v_status is not null then
    raise exception 'items of an issued invoice cannot change' using errcode = 'RF001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

create trigger freeze_issued_invoice_items before insert or update or delete on public.invoice_items
  for each row execute function private.freeze_issued_invoice_items();

------------------------------------------------------------------------------
-- Audit log of sensitive changes
------------------------------------------------------------------------------

create or replace function private.audit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_actor uuid := auth.uid();
begin
  insert into public.admin_audit_logs (actor_id, actor_kind, restaurant_id, action, entity, entity_id, before, after)
  values (
    v_actor,
    case when v_actor is null then 'system' else 'user' end,
    case when tg_table_name = 'restaurants' then (v_row ->> 'id')::uuid
         else (v_row ->> 'restaurant_id')::uuid end,
    lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'user_id'),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return null;
end
$$;

create trigger audit_whatsapp after update on public.branches
  for each row when (old.whatsapp_e164 is distinct from new.whatsapp_e164)
  execute function private.audit_change();
create trigger audit_slug after update on public.restaurants
  for each row when (old.slug is distinct from new.slug)
  execute function private.audit_change();
create trigger audit_price after update on public.products
  for each row when (old.base_price is distinct from new.base_price)
  execute function private.audit_change();
create trigger audit_price after update on public.product_variants
  for each row when (old.price is distinct from new.price)
  execute function private.audit_change();
create trigger audit_price after update on public.addons
  for each row when (old.price is distinct from new.price)
  execute function private.audit_change();
create trigger audit_change after insert or update or delete on public.restaurant_users
  for each row execute function private.audit_change();
create trigger audit_change after insert or update or delete on public.platform_admins
  for each row execute function private.audit_change();
create trigger audit_change after insert or update on public.subscriptions
  for each row execute function private.audit_change();
create trigger audit_change after insert on public.payments
  for each row execute function private.audit_change();
create trigger audit_status after update on public.invoices
  for each row when (old.status is distinct from new.status)
  execute function private.audit_change();
