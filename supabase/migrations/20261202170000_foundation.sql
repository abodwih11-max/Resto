-- Foundation: extensions, the private schema, and shared guard/validation functions.
--
-- Error codes raised by this project (SQLSTATE):
--   RA001 append-only table: update/delete/truncate refused
--   RT001 tenant reassignment: restaurant_id / branch_id cannot change
--   RF001 frozen record: snapshot or issued document cannot change
--   RO001 order validation error (message = error key, detail = json)
--   RO002 invalid order status transition
--   RO003 stale order status (someone else changed it first)
--   RS001 invalid subscription transition
--   RB001 billing validation error
--   42501 insufficient privilege (standard)

create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- Helpers and internal tables live here. This schema is NOT exposed by the Data API.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- Every function created by our migrations starts closed; access is granted explicitly.
-- Postgres grants EXECUTE to PUBLIC through a GLOBAL default that a per-schema default cannot
-- remove, so the revoke must not name a schema.
alter default privileges revoke execute on functions from public;

------------------------------------------------------------------------------
-- Generic triggers
------------------------------------------------------------------------------

create or replace function private.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create or replace function private.forbid_update_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '%.% is append-only', tg_table_schema, tg_table_name
    using errcode = 'RA001';
end
$$;

-- A row can never move to another restaurant or branch.
create or replace function private.forbid_tenant_change() returns trigger
language plpgsql set search_path = '' as $$
declare
  o jsonb := to_jsonb(old);
  n jsonb := to_jsonb(new);
begin
  if (o ->> 'restaurant_id') is distinct from (n ->> 'restaurant_id')
     or (o ? 'branch_id' and (o ->> 'branch_id') is distinct from (n ->> 'branch_id')) then
    raise exception 'restaurant_id/branch_id of %.% cannot change', tg_table_schema, tg_table_name
      using errcode = 'RT001';
  end if;
  return new;
end
$$;

------------------------------------------------------------------------------
-- Validation helpers (immutable, usable in CHECK constraints)
------------------------------------------------------------------------------

-- {"ar": "...", "he": "...", "en": "..."}: only known locales, string values, at least one non-empty.
create or replace function private.is_localized(v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select v is not null
     and jsonb_typeof(v) = 'object'
     and not exists (
       select 1 from jsonb_each(v) e
       where e.key not in ('ar', 'he', 'en') or jsonb_typeof(e.value) <> 'string')
     and exists (select 1 from jsonb_each_text(v) e where length(btrim(e.value)) > 0)
$$;

-- Same as is_localized, but an empty object is allowed (optional texts).
create or replace function private.is_localized_or_empty(v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select v = '{}'::jsonb or private.is_localized(v)
$$;

create or replace function private.is_e164(v text) returns boolean
language sql immutable set search_path = '' as $$
  select v ~ '^\+[1-9][0-9]{7,14}$'
$$;

create or replace function private.is_slug(v text) returns boolean
language sql immutable set search_path = '' as $$
  select v ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(v) between 2 and 60
$$;

-- Restaurant links share the root path with platform pages, so these names are reserved.
create or replace function private.is_reserved_slug(v text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(v) = any (array[
    'admin', 'dashboard', 'api', 'auth', 'login', 'logout', 'signup', 'register',
    'account', 'settings', 'billing', 'help', 'support', 'pricing', 'terms', 'privacy',
    'about', 'contact', 'www', 'app', 'static', 'assets', 'images', 'mcp', 'order', 'orders',
    'r', 'q', 'sitemap', 'robots', 'favicon', 'manifest', 'health', 'status'
  ])
$$;

-- Postgres has no immutable way to validate a time zone name; resolving it is stable in practice.
create or replace function private.is_valid_timezone(tz text) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  perform '2000-01-01 00:00:00+00'::timestamptz at time zone tz;
  return true;
exception when others then
  return false;
end
$$;
