-- Minimal SQL test harness (no extensions needed, runs on plain Postgres and Supabase).
-- Every assertion prints "ok - ..." or raises "not ok - ..." which stops the file.

create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

create or replace function tests.ok(cond boolean, msg text) returns void
language plpgsql as $$
begin
  if cond is distinct from true then
    raise exception 'not ok - %', msg using errcode = 'TT001';
  end if;
  raise notice 'ok - %', msg;
end
$$;

create or replace function tests.eq(got anyelement, want anyelement, msg text) returns void
language plpgsql as $$
begin
  if got is distinct from want then
    raise exception 'not ok - % (got %, want %)', msg, got, want using errcode = 'TT001';
  end if;
  raise notice 'ok - %', msg;
end
$$;

-- Runs sql as the CURRENT role and expects an error with the given SQLSTATE
-- (and, when want_msg is not null, a message matching it with LIKE).
create or replace function tests.throws(sql text, want_code text, want_msg text, msg text) returns void
language plpgsql as $$
declare
  got_code text;
  got_msg text;
begin
  begin
    execute sql;
  exception when others then
    get stacked diagnostics got_code = returned_sqlstate, got_msg = message_text;
    if got_code = want_code and (want_msg is null or got_msg like want_msg) then
      raise notice 'ok - %', msg;
      return;
    end if;
    raise exception 'not ok - % (got % "%", want % "%")', msg, got_code, got_msg, want_code, coalesce(want_msg, '*')
      using errcode = 'TT001';
  end;
  raise exception 'not ok - % (no error raised, want %)', msg, want_code using errcode = 'TT001';
end
$$;

create or replace function tests.lives(sql text, msg text) returns void
language plpgsql as $$
begin
  execute sql;
  raise notice 'ok - %', msg;
end
$$;

-- Runs a statement as the CURRENT role and returns how many rows it touched.
create or replace function tests.affected(sql text) returns int
language plpgsql as $$
declare
  n int;
begin
  execute sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Identity switching, the way PostgREST does it: a role plus JWT claims.
create or replace function tests.as_user(uid uuid, aal text default 'aal1') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated', 'aal', aal)::text, true);
  execute 'set local role authenticated';
end
$$;

create or replace function tests.as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
end
$$;

create or replace function tests.as_service() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  execute 'set local role service_role';
end
$$;

create or replace function tests.as_superuser() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end
$$;

-- Readable names for the fixture ids (see supabase/tests/fixtures.sql).
create or replace function tests.id(name text) returns uuid
language sql immutable as $$
  select (case name
    when 'admin'          then '00000000-0000-0000-0000-00000000ad01'
    when 'owner_a'        then '00000000-0000-0000-0000-0000000000a1'
    when 'manager_a1'     then '00000000-0000-0000-0000-0000000000a2'
    when 'staff_a2'       then '00000000-0000-0000-0000-0000000000a3'
    when 'menu_a'         then '00000000-0000-0000-0000-0000000000a4'
    when 'owner_b'        then '00000000-0000-0000-0000-0000000000b1'
    when 'stranger'       then '00000000-0000-0000-0000-0000000000c1'
    when 'rest_a'         then '10000000-0000-0000-0000-00000000000a'
    when 'rest_b'         then '10000000-0000-0000-0000-00000000000b'
    when 'branch_a1'      then '20000000-0000-0000-0000-0000000000a1'
    when 'branch_a2'      then '20000000-0000-0000-0000-0000000000a2'
    when 'branch_b1'      then '20000000-0000-0000-0000-0000000000b1'
    when 'zone_a1'        then '21000000-0000-0000-0000-0000000000a1'
    when 'zone_a2'        then '21000000-0000-0000-0000-0000000000a2'
    when 'zone_b1'        then '21000000-0000-0000-0000-0000000000b1'
    when 'cat_a'          then '30000000-0000-0000-0000-0000000000a1'
    when 'cat_a_hidden'   then '30000000-0000-0000-0000-0000000000a2'
    when 'cat_b'          then '30000000-0000-0000-0000-0000000000b1'
    when 'burger_a'       then '40000000-0000-0000-0000-0000000000a1'
    when 'fries_a'        then '40000000-0000-0000-0000-0000000000a2'
    when 'hidden_a'       then '40000000-0000-0000-0000-0000000000a3'
    when 'soldout_a'      then '40000000-0000-0000-0000-0000000000a4'
    when 'burger_b'       then '40000000-0000-0000-0000-0000000000b1'
    when 'regular_a'      then '41000000-0000-0000-0000-0000000000a1'
    when 'double_a'       then '41000000-0000-0000-0000-0000000000a2'
    when 'extras_a'       then '42000000-0000-0000-0000-0000000000a1'
    when 'drink_a'        then '42000000-0000-0000-0000-0000000000a2'
    when 'cheese_a'       then '43000000-0000-0000-0000-0000000000a1'
    when 'bacon_a'        then '43000000-0000-0000-0000-0000000000a2'
    when 'cola_a'         then '43000000-0000-0000-0000-0000000000a3'
    when 'juice_a'        then '43000000-0000-0000-0000-0000000000a4'
  end)::uuid
$$;

-- A valid pickup order at branch A1 for one double burger (59) with cheese (+5) and cola (+0).
-- Override any key with p_override, for example '{"type":"delivery"}'.
create or replace function tests.order_json(p_override jsonb default '{}'::jsonb) returns jsonb
language sql volatile as $$
  select jsonb_build_object(
    'restaurant_slug', 'rest-a',
    'branch_id', tests.id('branch_a1'),
    'client_request_id', gen_random_uuid(),
    'type', 'pickup',
    'payment_method', 'cash_at_pickup',
    'customer_name', 'أحمد',
    'customer_phone', '+972501234567',
    'locale', 'ar',
    'items', jsonb_build_array(jsonb_build_object(
      'product_id', tests.id('burger_a'), 'variant_id', tests.id('double_a'), 'quantity', 1,
      'addon_ids', jsonb_build_array(tests.id('cheese_a'), tests.id('cola_a'))))
  ) || p_override
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;
