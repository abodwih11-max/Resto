-- The restaurant's own dashboard (milestone 4): menu, sizes, add-ons, photos, branding, opening
-- hours, closures, delivery zones and the restaurant's settings.
--
-- Every change goes through the functions below, so the web app and a future phone app share
-- exactly the same rules. Each function checks the caller's permission itself (role_permissions
-- through the private helpers; a platform admin signed in with MFA may do everything) and reports
-- input problems with RV001: message = the first key, detail = {"errors": [{"field", "key"}]}.
--
-- Read models
--   public.dashboard_get_restaurant(rid)            what the dashboard shows and what the caller may do
--   public.menu_get_editor(rid)                     the whole menu, hidden and sold-out items included
--   public.branch_get_settings(rid, branch)         a branch: contact, hours, closures, zones
-- Restaurant
--   public.restaurant_save_profile(rid, p)          names, description, languages
-- Menu (menu.write: owner, menu manager)
--   public.menu_save_category(rid, p)               create or edit a section
--   public.menu_delete_category(rid, id)            only when it holds no product (soft delete)
--   public.menu_move_item(rid, kind, id, dir)       one step up or down: section, product, add-on group, photo
--   public.menu_save_product(rid, p)                product with its sizes and add-on groups, in one go
--   public.menu_set_product_flag(rid, id, flag, v)  visible, available, featured, new
--   public.menu_delete_product(rid, id)             soft delete
--   public.menu_add_product_image(rid, id, path)    after the server stored the photo
--   public.menu_remove_product_image(rid, id)       returns the path, so the server can delete the file
--   public.menu_save_addon_group(rid, p)            group with its options, in one go
--   public.menu_delete_addon_group(rid, id)         soft delete, unlinked from every product
-- Branding (branding.write: owner, menu manager)
--   public.branding_save(rid, p)                    template, colours, font, styles; a design version
--   public.branding_set_image(rid, kind, path)      logo or cover; returns the previous path
-- Branch (per-branch permissions: owner everywhere, branch manager on their branch)
--   public.branch_save_settings(branch, p)          WhatsApp, address, preparation time, minimum order
--   public.branch_set_hours(branch, hours)          the whole week, replaced in one go
--   public.branch_add_closure / branch_delete_closure   holidays and other closed periods
--   public.branch_set_temp_closed(branch, until)    closed right now, until a time
--   public.branch_save_zone / branch_set_zone_active    delivery zones, fees and minimums
--
-- Photos live in the public Storage bucket "media", under <restaurant_id>/products/ and
-- <restaurant_id>/branding/. The server converts every upload to WebP before storing it, and the
-- storage policies let only restaurant-wide members with menu.write / branding.write add or remove
-- files in their own restaurant's folders.

------------------------------------------------------------------------------
-- Input helpers
------------------------------------------------------------------------------

-- Trimmed, non-empty texts for ar / he / en only; anything else is dropped.
create or replace function private.clean_localized(v jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(e.key, btrim(e.value)), '{}'::jsonb)
  from jsonb_each_text(case when jsonb_typeof(v) = 'object' then v else '{}'::jsonb end) e
  where e.key in ('ar', 'he', 'en') and length(btrim(e.value)) > 0
$$;

-- null when a (cleaned) localized text is acceptable, otherwise the error key. A required text
-- must exist in the restaurant's default language, the one visitors fall back to.
create or replace function private.text_problem(v jsonb, p_default text, p_required boolean, p_max int)
returns text
language sql immutable set search_path = '' as $$
  select case
    when exists (select 1 from jsonb_each_text(coalesce(v, '{}'::jsonb)) e where length(e.value) > p_max)
      then 'TEXT_TOO_LONG'
    when p_required and length(btrim(coalesce(v ->> p_default, ''))) = 0 then 'DEFAULT_TEXT_REQUIRED'
  end
$$;

create or replace function private.try_bool(v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'boolean' then (v #>> '{}')::boolean end
$$;

create or replace function private.try_int(v jsonb) returns int
language plpgsql immutable set search_path = '' as $$
declare
  n numeric;
begin
  if v is null or jsonb_typeof(v) not in ('number', 'string') then
    return null;
  end if;
  n := private.try_numeric(v #>> '{}');
  if n is null or n <> trunc(n) or abs(n) > 1000000 then
    return null;
  end if;
  return n::int;
end
$$;

-- A price in the restaurant's currency: 0 to 99999.99 with at most two decimals, else null.
create or replace function private.try_price(v jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
declare
  n numeric;
begin
  if v is null or jsonb_typeof(v) not in ('number', 'string') then
    return null;
  end if;
  n := private.try_numeric(v #>> '{}');
  if n is null or n < 0 or n > 99999.99 or n <> round(n, 2) then
    return null;
  end if;
  return n;
end
$$;

-- 'HH:MM' (00:00 to 23:59) or '24:00' (midnight at the end of the day), else null.
create or replace function private.try_time(v text) returns time
language sql immutable set search_path = '' as $$
  select case when v ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v = '24:00' then v::time end
$$;

-- A wall-clock time 'YYYY-MM-DDTHH:MM' in the branch's time zone, else null.
create or replace function private.local_to_timestamptz(v text, tz text) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  if v is null or v !~ '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$' then
    return null;
  end if;
  return replace(v, 'T', ' ')::timestamp at time zone tz;
exception when others then
  return null;
end
$$;

create or replace function private.slugify(v text) returns text
language sql immutable set search_path = '' as $$
  select btrim(left(btrim(regexp_replace(lower(coalesce(v, '')), '[^a-z0-9]+', '-', 'g'), '-'), 50), '-')
$$;

-- A free link name for a new section or product: the suggestion (or the fallback word), then
-- -2, -3 ... Links never change afterwards, so shared links keep working when names change.
create or replace function private.free_menu_slug(p_restaurant uuid, p_table text, p_suggestion text,
                                                  p_fallback text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_base text := private.slugify(p_suggestion);
  v_slug text;
  n int := 1;
begin
  if not private.is_slug(v_base) then
    v_base := p_fallback;
  end if;
  v_slug := v_base;
  loop
    if p_table = 'categories' then
      exit when not exists (select 1 from public.categories c
                            where c.restaurant_id = p_restaurant and c.slug = v_slug::extensions.citext
                              and c.deleted_at is null);
    else
      exit when not exists (select 1 from public.products p
                            where p.restaurant_id = p_restaurant and p.slug = v_slug::extensions.citext
                              and p.deleted_at is null);
    end if;
    n := n + 1;
    v_slug := v_base || '-' || n;
  end loop;
  return v_slug;
end
$$;

create or replace function private.raise_if_errors(p_errors jsonb) returns void
language plpgsql set search_path = '' as $$
begin
  if jsonb_array_length(p_errors) > 0 then
    perform private.validation_error(p_errors -> 0 ->> 'key', null, jsonb_build_object('errors', p_errors));
  end if;
end
$$;

-- Media files: <restaurant_id>/<folder>/<name>.webp, the shape the server writes.
create or replace function private.is_media_path(p_restaurant uuid, p_folder text, p_path text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_path ~ ('^' || p_restaurant::text || '/' || p_folder || '/[a-z0-9-]{8,80}\.webp$'), false)
$$;

------------------------------------------------------------------------------
-- Permission checks (raise 42501 instead of returning false)
------------------------------------------------------------------------------

-- Restaurant-level permission (restaurant-wide membership), on a restaurant that is not archived.
create or replace function private.assert_can_restaurant(p_restaurant uuid, p_perm text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_restaurant is null
     or not private.can_restaurant(p_restaurant, p_perm)
     or (not private.is_platform_admin()
         and exists (select 1 from public.restaurants r where r.id = p_restaurant and r.archived_at is not null)) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end
$$;

-- Branch-level permission; returns the branch's restaurant.
create or replace function private.assert_can_branch(p_branch uuid, p_perm text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_restaurant uuid;
  v_archived timestamptz;
begin
  select b.restaurant_id, r.archived_at into v_restaurant, v_archived
  from public.branches b join public.restaurants r on r.id = b.restaurant_id
  where b.id = p_branch;
  if v_restaurant is null
     or not private.can_branch(v_restaurant, p_branch, p_perm)
     or (v_archived is not null and not private.is_platform_admin()) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v_restaurant;
end
$$;

-- The shared menu may be read by any membership holding menu.read, whatever its scope.
create or replace function private.can_read_menu(p_restaurant uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_platform_admin()
      or p_restaurant in (select private.restaurant_ids_any_scope_with('menu.read'))
$$;

create or replace function private.default_locale_of(p_restaurant uuid) returns text
language sql stable security definer set search_path = '' as $$
  select r.default_locale from public.restaurants r where r.id = p_restaurant
$$;

------------------------------------------------------------------------------
-- Read models
------------------------------------------------------------------------------

create or replace function public.dashboard_get_restaurant(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text;
  v_main uuid;
begin
  select ru.role into v_role
  from public.restaurant_users ru
  join public.restaurants r on r.id = ru.restaurant_id and r.archived_at is null
  where ru.restaurant_id = p_restaurant and ru.user_id = (select auth.uid()) and ru.status = 'active'
  order by ru.branch_id nulls first
  limit 1;
  if v_role is null and not private.is_platform_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select b.id into v_main from public.branches b
  where b.restaurant_id = p_restaurant and b.is_main;

  return (
    select jsonb_build_object(
      'restaurant', jsonb_build_object(
        'id', r.id, 'slug', r.slug::text, 'name', r.name, 'description', r.description,
        'default_locale', r.default_locale, 'enabled_locales', to_jsonb(r.enabled_locales),
        'currency', r.currency),
      'public_mode', private.restaurant_public_mode(r.id),
      'role', v_role,
      'can', jsonb_build_object(
        'menu_read', private.can_read_menu(r.id),
        'menu_write', private.can_restaurant(r.id, 'menu.write'),
        'branding_write', private.can_restaurant(r.id, 'branding.write'),
        'restaurant_update', private.can_restaurant(r.id, 'restaurant.update')),
      'branding', (
        select jsonb_build_object(
          'template', b.template, 'colors', b.colors, 'font', b.font, 'button_style', b.button_style,
          'card_style', b.card_style, 'image_size', b.image_size,
          'logo_path', b.logo_path, 'cover_path', b.cover_path)
        from public.restaurant_branding b where b.restaurant_id = r.id),
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', b.id, 'name', b.name, 'is_main', b.is_main,
                 'open_now', private.is_branch_open(b.id, now()),
                 'orders_paused_until', case when b.orders_paused_until > now() then b.orders_paused_until end,
                 'temp_closed_until', case when b.temp_closed_until > now() then b.temp_closed_until end,
                 'accepts_delivery', b.accepts_delivery,
                 'can_update', private.can_branch(r.id, b.id, 'branch.update'),
                 'can_hours', private.can_branch(r.id, b.id, 'hours.write'),
                 'can_zones', private.can_branch(r.id, b.id, 'zones.write'),
                 'can_pause', private.can_branch(r.id, b.id, 'orders.pause'))
               order by b.is_main desc, b.created_at)
        from public.branches b
        where b.restaurant_id = r.id and private.can_branch(r.id, b.id, 'branch.read')), '[]'::jsonb),
      -- what the "getting started" checklist needs
      'stats', jsonb_build_object(
        'categories', (select count(*) from public.categories c where c.restaurant_id = r.id and c.deleted_at is null),
        'products', (select count(*) from public.products p where p.restaurant_id = r.id and p.deleted_at is null),
        'products_with_images', (
          select count(*) from public.products p
          where p.restaurant_id = r.id and p.deleted_at is null
            and exists (select 1 from public.product_images i where i.product_id = p.id)),
        'addon_groups', (select count(*) from public.addon_groups g where g.restaurant_id = r.id and g.deleted_at is null),
        'hours_days', (select count(distinct h.day_of_week) from public.opening_hours h where h.branch_id = v_main),
        'active_zones', (select count(*) from public.delivery_zones z where z.branch_id = v_main and z.is_active)))
    from public.restaurants r
    where r.id = p_restaurant);
end
$$;

create or replace function public.menu_get_editor(p_restaurant uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_restaurant is null or not private.can_read_menu(p_restaurant) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'can_write', private.can_restaurant(p_restaurant, 'menu.write'),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'slug', c.slug::text, 'name', c.name, 'is_visible', c.is_visible,
               'products', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', p.id, 'slug', p.slug::text, 'kind', p.kind, 'name', p.name,
                          'description', p.description, 'base_price', p.base_price,
                          'is_visible', p.is_visible, 'is_available', p.is_available,
                          'is_featured', p.is_featured, 'is_new', p.is_new,
                          'images', coalesce((
                            select jsonb_agg(jsonb_build_object('id', i.id, 'path', i.storage_path)
                                             order by i.sort_order, i.created_at, i.id)
                            from public.product_images i where i.product_id = p.id), '[]'::jsonb),
                          'variants', coalesce((
                            select jsonb_agg(jsonb_build_object(
                                     'id', v.id, 'name', v.name, 'price', v.price,
                                     'is_default', v.is_default, 'is_available', v.is_available)
                                   order by v.sort_order, v.created_at, v.id)
                            from public.product_variants v
                            where v.product_id = p.id and v.deleted_at is null), '[]'::jsonb),
                          'addon_group_ids', coalesce((
                            select jsonb_agg(pag.group_id order by pag.sort_order, pag.group_id)
                            from public.product_addon_groups pag
                            join public.addon_groups g on g.id = pag.group_id and g.deleted_at is null
                            where pag.product_id = p.id), '[]'::jsonb))
                        order by p.sort_order, p.created_at, p.id)
                 from public.products p
                 where p.category_id = c.id and p.deleted_at is null), '[]'::jsonb))
             order by c.sort_order, c.created_at, c.id)
      from public.categories c
      where c.restaurant_id = p_restaurant and c.deleted_at is null), '[]'::jsonb),
    'addon_groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'name', g.name, 'min_select', g.min_select, 'max_select', g.max_select,
               'addons', coalesce((
                 select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price', a.price,
                                                     'is_available', a.is_available)
                                  order by a.sort_order, a.created_at, a.id)
                 from public.addons a where a.group_id = g.id and a.deleted_at is null), '[]'::jsonb),
               'product_count', (
                 select count(*) from public.product_addon_groups pag
                 join public.products p on p.id = pag.product_id and p.deleted_at is null
                 where pag.group_id = g.id))
             order by g.sort_order, g.created_at, g.id)
      from public.addon_groups g
      where g.restaurant_id = p_restaurant and g.deleted_at is null), '[]'::jsonb));
end
$$;

-- p_branch null = the main branch (or the first one the caller may see).
create or replace function public.branch_get_settings(p_restaurant uuid, p_branch uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_branch uuid;
begin
  select b.id into v_branch
  from public.branches b
  where b.restaurant_id = p_restaurant
    and (p_branch is null or b.id = p_branch)
    and private.can_branch(p_restaurant, b.id, 'branch.read')
  order by b.is_main desc, b.created_at
  limit 1;
  if v_branch is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'branch', jsonb_build_object(
        'id', b.id, 'name', b.name, 'is_main', b.is_main, 'whatsapp_e164', b.whatsapp_e164,
        'address', b.address, 'timezone', b.timezone, 'prep_minutes', b.prep_minutes,
        'min_order', b.min_order, 'accepts_delivery', b.accepts_delivery, 'accepts_pickup', b.accepts_pickup,
        'temp_closed_until', case when b.temp_closed_until > now() then b.temp_closed_until end,
        'orders_paused_until', case when b.orders_paused_until > now() then b.orders_paused_until end,
        'open_now', private.is_branch_open(b.id, now())),
      'can', jsonb_build_object(
        'update', private.can_branch(b.restaurant_id, b.id, 'branch.update'),
        'hours', private.can_branch(b.restaurant_id, b.id, 'hours.write'),
        'zones', private.can_branch(b.restaurant_id, b.id, 'zones.write'),
        'pause', private.can_branch(b.restaurant_id, b.id, 'orders.pause')),
      'hours', coalesce((
        select jsonb_agg(jsonb_build_object('id', h.id, 'day', h.day_of_week,
                                            'opens', left(h.opens_at::text, 5),
                                            'closes', left(h.closes_at::text, 5))
                         order by h.day_of_week, h.opens_at)
        from public.opening_hours h where h.branch_id = b.id), '[]'::jsonb),
      'closures', coalesce((
        select jsonb_agg(jsonb_build_object('id', c.id, 'starts_at', c.starts_at, 'ends_at', c.ends_at,
                                            'reason', c.reason)
                         order by c.starts_at)
        from public.branch_closures c where c.branch_id = b.id and c.ends_at > now()), '[]'::jsonb),
      'zones', coalesce((
        select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'fee', z.fee, 'min_order', z.min_order,
                                            'is_active', z.is_active)
                         order by z.sort_order, z.created_at, z.id)
        from public.delivery_zones z where z.branch_id = b.id), '[]'::jsonb),
      'branches', coalesce((
        select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'is_main', x.is_main)
                         order by x.is_main desc, x.created_at)
        from public.branches x
        where x.restaurant_id = b.restaurant_id and private.can_branch(x.restaurant_id, x.id, 'branch.read')),
        '[]'::jsonb))
    from public.branches b
    where b.id = v_branch);
end
$$;

------------------------------------------------------------------------------
-- Restaurant
------------------------------------------------------------------------------

create or replace function public.restaurant_save_profile(p_restaurant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_default text := coalesce(nullif(p ->> 'default_locale', ''), private.default_locale_of(p_restaurant));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_description jsonb := private.clean_localized(p -> 'description');
  v_errors jsonb := '[]'::jsonb;
  v_problem text;
begin
  perform private.assert_can_restaurant(p_restaurant, 'restaurant.update');

  v_problem := private.locales_problem(v_default, coalesce(p -> 'enabled_locales', 'null'::jsonb));
  if v_problem is not null or jsonb_typeof(p -> 'enabled_locales') is distinct from 'array' then
    v_errors := v_errors || jsonb_build_object(
      'field', case when v_problem = 'INVALID_LOCALE' then 'default_locale' else 'enabled_locales' end,
      'key', coalesce(v_problem, 'INVALID_LOCALES'));
  end if;
  v_problem := private.text_problem(v_name, v_default, true, 100);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'name', 'key', v_problem);
  end if;
  v_problem := private.text_problem(v_description, v_default, false, 500);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'description', 'key', v_problem);
  end if;
  perform private.raise_if_errors(v_errors);

  update public.restaurants
  set name = v_name,
      description = v_description,
      default_locale = v_default,
      enabled_locales = private.locale_array(p -> 'enabled_locales', v_default)
  where id = p_restaurant;
end
$$;

------------------------------------------------------------------------------
-- Menu: sections
------------------------------------------------------------------------------

create or replace function public.menu_save_category(p_restaurant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := private.try_uuid(nullif(p ->> 'id', ''));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_problem text;
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');

  v_problem := private.text_problem(v_name, private.default_locale_of(p_restaurant), true, 80);
  if v_problem is not null then
    perform private.raise_if_errors(jsonb_build_array(jsonb_build_object('field', 'name', 'key', v_problem)));
  end if;

  if v_id is null then
    insert into public.categories (restaurant_id, name, slug, is_visible, sort_order)
    values (p_restaurant, v_name,
            private.free_menu_slug(p_restaurant, 'categories', p ->> 'slug', 'section'),
            coalesce(private.try_bool(p -> 'is_visible'), true),
            coalesce((select max(c.sort_order) + 1 from public.categories c
                      where c.restaurant_id = p_restaurant and c.deleted_at is null), 0))
    returning id into v_id;
  else
    update public.categories c
    set name = v_name,
        is_visible = coalesce(private.try_bool(p -> 'is_visible'), c.is_visible)
    where c.id = v_id and c.restaurant_id = p_restaurant and c.deleted_at is null;
    if not found then
      perform private.validation_error('NOT_FOUND', 'id');
    end if;
  end if;
  return v_id;
end
$$;

create or replace function public.menu_delete_category(p_restaurant uuid, p_category uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  if not exists (select 1 from public.categories c
                 where c.id = p_category and c.restaurant_id = p_restaurant and c.deleted_at is null) then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  if exists (select 1 from public.products p where p.category_id = p_category and p.deleted_at is null) then
    perform private.validation_error('CATEGORY_NOT_EMPTY', 'id');
  end if;
  update public.categories set deleted_at = now() where id = p_category;
end
$$;

-- One step up (p_direction < 0) or down (> 0) among the item's siblings.
create or replace function public.menu_move_item(p_restaurant uuid, p_kind text, p_id uuid, p_direction int)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_table text;
  v_scope_column text := 'restaurant_id';
  v_scope uuid := p_restaurant;
  v_alive text := 'and deleted_at is null';
  v_pos int;
  v_target int;
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  case p_kind
    when 'category' then
      v_table := 'categories';
    when 'addon_group' then
      v_table := 'addon_groups';
    when 'product' then
      v_table := 'products';
      v_scope_column := 'category_id';
      select x.category_id into v_scope from public.products x
      where x.id = p_id and x.restaurant_id = p_restaurant and x.deleted_at is null;
    when 'image' then
      v_table := 'product_images';
      v_scope_column := 'product_id';
      v_alive := '';
      select x.product_id into v_scope from public.product_images x
      where x.id = p_id and x.restaurant_id = p_restaurant;
    else
      perform private.validation_error('INVALID_ACTION', 'kind');
  end case;
  if v_scope is null then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  if coalesce(p_direction, 0) = 0 then
    return;
  end if;

  -- number the siblings 0..n-1 in their current order
  execute format(
    'with ordered as (
       select id, (row_number() over (order by sort_order, created_at, id) - 1)::int as pos
       from public.%1$I where restaurant_id = $1 and %2$I = $2 %3$s)
     update public.%1$I t set sort_order = o.pos from ordered o where t.id = o.id and t.sort_order <> o.pos',
    v_table, v_scope_column, v_alive)
  using p_restaurant, v_scope;

  execute format('select sort_order from public.%1$I where id = $1 and restaurant_id = $2 %2$s',
                 v_table, v_alive)
  into v_pos using p_id, p_restaurant;
  if v_pos is null then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  v_target := v_pos + sign(p_direction)::int;

  -- swap with the neighbour, when there is one
  execute format(
    'update public.%1$I set sort_order = case when id = $1 then $3 else $4 end
     where restaurant_id = $2 and %2$I = $5 %3$s and (id = $1 or sort_order = $3)
       and exists (select 1 from public.%1$I n
                   where n.restaurant_id = $2 and n.%2$I = $5 and n.sort_order = $3 %4$s)',
    v_table, v_scope_column, v_alive, replace(v_alive, 'deleted_at', 'n.deleted_at'))
  using p_id, p_restaurant, v_target, v_pos, v_scope;
end
$$;

------------------------------------------------------------------------------
-- Menu: products, their sizes and add-on groups
------------------------------------------------------------------------------

-- p: {id?, category_id, name, description, price (when there are no sizes),
--     variants: [{id?, name, price, is_default, is_available}], addon_group_ids: [...],
--     is_visible, is_available, is_featured, is_new, slug (suggestion for a new product)}
create or replace function public.menu_save_product(p_restaurant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_default text := private.default_locale_of(p_restaurant);
  v_id uuid := private.try_uuid(nullif(p ->> 'id', ''));
  v_category uuid := private.try_uuid(nullif(p ->> 'category_id', ''));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_description jsonb := private.clean_localized(p -> 'description');
  v_variants jsonb := case when jsonb_typeof(p -> 'variants') = 'array' then p -> 'variants' else '[]'::jsonb end;
  v_groups jsonb := case when jsonb_typeof(p -> 'addon_group_ids') = 'array' then p -> 'addon_group_ids'
                         else '[]'::jsonb end;
  v_price numeric;
  v_errors jsonb := '[]'::jsonb;
  v_problem text;
  v_item jsonb;
  v_index int;
  v_variant uuid;
  v_default_index int;
  v_keep uuid[] := '{}';
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');

  if v_id is not null and not exists (select 1 from public.products x
                                      where x.id = v_id and x.restaurant_id = p_restaurant and x.deleted_at is null) then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;

  if v_category is null or not exists (select 1 from public.categories c
                                       where c.id = v_category and c.restaurant_id = p_restaurant
                                         and c.deleted_at is null) then
    v_errors := v_errors || jsonb_build_object('field', 'category_id', 'key', 'CATEGORY_NOT_FOUND');
  end if;
  v_problem := private.text_problem(v_name, v_default, true, 100);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'name', 'key', v_problem);
  end if;
  v_problem := private.text_problem(v_description, v_default, false, 1000);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'description', 'key', v_problem);
  end if;

  if jsonb_array_length(v_variants) = 0 then
    v_price := private.try_price(p -> 'price');
    if v_price is null then
      v_errors := v_errors || jsonb_build_object('field', 'price', 'key', 'INVALID_PRICE');
    end if;
  elsif jsonb_array_length(v_variants) > 20 then
    v_errors := v_errors || jsonb_build_object('field', 'variants', 'key', 'TOO_MANY_ITEMS');
  else
    for v_item, v_index in
      select e.value, (e.n - 1)::int from jsonb_array_elements(v_variants) with ordinality e(value, n)
    loop
      v_problem := private.text_problem(private.clean_localized(v_item -> 'name'), v_default, true, 60);
      if v_problem is not null then
        v_errors := v_errors || jsonb_build_object('field', format('variants.%s.name', v_index), 'key', v_problem);
      end if;
      if private.try_price(v_item -> 'price') is null then
        v_errors := v_errors || jsonb_build_object('field', format('variants.%s.price', v_index), 'key', 'INVALID_PRICE');
      end if;
      if nullif(v_item ->> 'id', '') is not null
         and (v_id is null or not exists (select 1 from public.product_variants pv
                                          where pv.id = private.try_uuid(v_item ->> 'id')
                                            and pv.product_id = v_id and pv.deleted_at is null)) then
        v_errors := v_errors || jsonb_build_object('field', format('variants.%s.name', v_index), 'key', 'NOT_FOUND');
      end if;
    end loop;
  end if;

  if jsonb_array_length(v_groups) > 20 then
    v_errors := v_errors || jsonb_build_object('field', 'addon_group_ids', 'key', 'TOO_MANY_ITEMS');
  elsif exists (select 1 from jsonb_array_elements_text(v_groups) g
                where not exists (select 1 from public.addon_groups ag
                                  where ag.id = private.try_uuid(g) and ag.restaurant_id = p_restaurant
                                    and ag.deleted_at is null)) then
    v_errors := v_errors || jsonb_build_object('field', 'addon_group_ids', 'key', 'ADDON_GROUP_NOT_FOUND');
  end if;

  perform private.raise_if_errors(v_errors);

  if v_id is null then
    insert into public.products (restaurant_id, category_id, slug, name, description, base_price,
                                 is_visible, is_available, is_featured, is_new, sort_order)
    values (p_restaurant, v_category, private.free_menu_slug(p_restaurant, 'products', p ->> 'slug', 'item'),
            v_name, v_description, v_price,
            coalesce(private.try_bool(p -> 'is_visible'), true),
            coalesce(private.try_bool(p -> 'is_available'), true),
            coalesce(private.try_bool(p -> 'is_featured'), false),
            coalesce(private.try_bool(p -> 'is_new'), false),
            coalesce((select max(x.sort_order) + 1 from public.products x
                      where x.category_id = v_category and x.deleted_at is null), 0))
    returning id into v_id;
  else
    update public.products x
    set sort_order = case when x.category_id = v_category then x.sort_order
                          else coalesce((select max(y.sort_order) + 1 from public.products y
                                         where y.category_id = v_category and y.deleted_at is null), 0) end,
        category_id = v_category,
        name = v_name,
        description = v_description,
        base_price = v_price,
        is_visible = coalesce(private.try_bool(p -> 'is_visible'), x.is_visible),
        is_available = coalesce(private.try_bool(p -> 'is_available'), x.is_available),
        is_featured = coalesce(private.try_bool(p -> 'is_featured'), x.is_featured),
        is_new = coalesce(private.try_bool(p -> 'is_new'), x.is_new)
    where x.id = v_id;
  end if;

  -- Sizes, in the given order. The default one is the first marked as default, else the first.
  -- Sizes left out are soft-deleted, so old orders keep their link.
  update public.product_variants set is_default = false where product_id = v_id and is_default;
  select coalesce(min(e.n) filter (where private.try_bool(e.value -> 'is_default')), 1)::int - 1
  into v_default_index
  from jsonb_array_elements(v_variants) with ordinality e(value, n);

  for v_item, v_index in
    select e.value, (e.n - 1)::int from jsonb_array_elements(v_variants) with ordinality e(value, n)
  loop
    v_variant := private.try_uuid(nullif(v_item ->> 'id', ''));
    if v_variant is null then
      insert into public.product_variants (restaurant_id, product_id, name, price, is_default, is_available, sort_order)
      values (p_restaurant, v_id, private.clean_localized(v_item -> 'name'), private.try_price(v_item -> 'price'),
              v_index = v_default_index, coalesce(private.try_bool(v_item -> 'is_available'), true), v_index)
      returning id into v_variant;
    else
      update public.product_variants pv
      set name = private.clean_localized(v_item -> 'name'),
          price = private.try_price(v_item -> 'price'),
          is_default = (v_index = v_default_index),
          is_available = coalesce(private.try_bool(v_item -> 'is_available'), pv.is_available),
          sort_order = v_index
      where pv.id = v_variant;
    end if;
    v_keep := v_keep || v_variant;
  end loop;
  update public.product_variants
  set deleted_at = now()
  where product_id = v_id and deleted_at is null and not (id = any (v_keep));

  -- Add-on groups: exactly the given list, in the given order.
  delete from public.product_addon_groups pag
  where pag.product_id = v_id
    and not (pag.group_id = any (array(select private.try_uuid(g) from jsonb_array_elements_text(v_groups) g)));
  insert into public.product_addon_groups (restaurant_id, product_id, group_id, sort_order)
  select p_restaurant, v_id, private.try_uuid(g.value), (min(g.n) - 1)::int
  from jsonb_array_elements_text(v_groups) with ordinality g(value, n)
  group by g.value
  on conflict (product_id, group_id) do update set sort_order = excluded.sort_order;

  return v_id;
end
$$;

create or replace function public.menu_set_product_flag(p_restaurant uuid, p_product uuid, p_flag text,
                                                        p_value boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  if p_flag is null or p_flag not in ('is_visible', 'is_available', 'is_featured', 'is_new') or p_value is null then
    perform private.validation_error('INVALID_ACTION', 'flag');
  end if;
  update public.products x
  set is_visible = case when p_flag = 'is_visible' then p_value else x.is_visible end,
      is_available = case when p_flag = 'is_available' then p_value else x.is_available end,
      is_featured = case when p_flag = 'is_featured' then p_value else x.is_featured end,
      is_new = case when p_flag = 'is_new' then p_value else x.is_new end
  where x.id = p_product and x.restaurant_id = p_restaurant and x.deleted_at is null;
  if not found then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
end
$$;

create or replace function public.menu_delete_product(p_restaurant uuid, p_product uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  update public.products set deleted_at = now()
  where id = p_product and restaurant_id = p_restaurant and deleted_at is null;
  if not found then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
end
$$;

create or replace function public.menu_add_product_image(p_restaurant uuid, p_product uuid, p_path text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  if not exists (select 1 from public.products x
                 where x.id = p_product and x.restaurant_id = p_restaurant and x.deleted_at is null) then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  if not private.is_media_path(p_restaurant, 'products', p_path) then
    perform private.validation_error('INVALID_IMAGE', 'image');
  end if;
  if (select count(*) from public.product_images i where i.product_id = p_product) >= 5 then
    perform private.validation_error('TOO_MANY_IMAGES', 'image');
  end if;
  insert into public.product_images (restaurant_id, product_id, storage_path, sort_order)
  values (p_restaurant, p_product, p_path,
          coalesce((select max(i.sort_order) + 1 from public.product_images i where i.product_id = p_product), 0))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.menu_remove_product_image(p_restaurant uuid, p_image uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_path text;
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  delete from public.product_images
  where id = p_image and restaurant_id = p_restaurant
  returning storage_path into v_path;
  if v_path is null then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  return v_path;
end
$$;

------------------------------------------------------------------------------
-- Menu: add-on groups ("choose your sauce", "extras")
------------------------------------------------------------------------------

-- p: {id?, name, min_select, max_select (null = no limit), addons: [{id?, name, price, is_available}]}
create or replace function public.menu_save_addon_group(p_restaurant uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_default text := private.default_locale_of(p_restaurant);
  v_id uuid := private.try_uuid(nullif(p ->> 'id', ''));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_addons jsonb := case when jsonb_typeof(p -> 'addons') = 'array' then p -> 'addons' else '[]'::jsonb end;
  v_min int := coalesce(private.try_int(p -> 'min_select'), case when p ? 'min_select'
                                                                   and jsonb_typeof(p -> 'min_select') <> 'null'
                                                              then -1 else 0 end);
  v_max int := private.try_int(p -> 'max_select');
  v_count int;
  v_errors jsonb := '[]'::jsonb;
  v_problem text;
  v_item jsonb;
  v_index int;
  v_addon uuid;
  v_keep uuid[] := '{}';
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');

  if v_id is not null and not exists (select 1 from public.addon_groups g
                                      where g.id = v_id and g.restaurant_id = p_restaurant and g.deleted_at is null) then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;

  v_problem := private.text_problem(v_name, v_default, true, 60);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'name', 'key', v_problem);
  end if;

  v_count := jsonb_array_length(v_addons);
  if v_count = 0 then
    v_errors := v_errors || jsonb_build_object('field', 'addons', 'key', 'ADDONS_REQUIRED');
  elsif v_count > 50 then
    v_errors := v_errors || jsonb_build_object('field', 'addons', 'key', 'TOO_MANY_ITEMS');
  end if;

  if v_min not between 0 and least(20, greatest(v_count, 0)) then
    v_errors := v_errors || jsonb_build_object('field', 'min_select', 'key', 'INVALID_SELECTION');
  end if;
  if jsonb_typeof(p -> 'max_select') is not null and jsonb_typeof(p -> 'max_select') <> 'null'
     and (v_max is null or v_max < greatest(v_min, 1) or v_max > 50) then
    v_errors := v_errors || jsonb_build_object('field', 'max_select', 'key', 'INVALID_SELECTION');
  end if;

  for v_item, v_index in
    select e.value, (e.n - 1)::int from jsonb_array_elements(v_addons) with ordinality e(value, n)
  loop
    v_problem := private.text_problem(private.clean_localized(v_item -> 'name'), v_default, true, 60);
    if v_problem is not null then
      v_errors := v_errors || jsonb_build_object('field', format('addons.%s.name', v_index), 'key', v_problem);
    end if;
    if private.try_price(coalesce(v_item -> 'price', '0'::jsonb)) is null then
      v_errors := v_errors || jsonb_build_object('field', format('addons.%s.price', v_index), 'key', 'INVALID_PRICE');
    end if;
    if nullif(v_item ->> 'id', '') is not null
       and (v_id is null or not exists (select 1 from public.addons a
                                        where a.id = private.try_uuid(v_item ->> 'id')
                                          and a.group_id = v_id and a.deleted_at is null)) then
      v_errors := v_errors || jsonb_build_object('field', format('addons.%s.name', v_index), 'key', 'NOT_FOUND');
    end if;
  end loop;

  perform private.raise_if_errors(v_errors);

  if v_id is null then
    insert into public.addon_groups (restaurant_id, name, min_select, max_select, sort_order)
    values (p_restaurant, v_name, v_min, v_max,
            coalesce((select max(g.sort_order) + 1 from public.addon_groups g
                      where g.restaurant_id = p_restaurant and g.deleted_at is null), 0))
    returning id into v_id;
  else
    update public.addon_groups set name = v_name, min_select = v_min, max_select = v_max where id = v_id;
  end if;

  for v_item, v_index in
    select e.value, (e.n - 1)::int from jsonb_array_elements(v_addons) with ordinality e(value, n)
  loop
    v_addon := private.try_uuid(nullif(v_item ->> 'id', ''));
    if v_addon is null then
      insert into public.addons (restaurant_id, group_id, name, price, is_available, sort_order)
      values (p_restaurant, v_id, private.clean_localized(v_item -> 'name'),
              private.try_price(coalesce(v_item -> 'price', '0'::jsonb)),
              coalesce(private.try_bool(v_item -> 'is_available'), true), v_index)
      returning id into v_addon;
    else
      update public.addons a
      set name = private.clean_localized(v_item -> 'name'),
          price = private.try_price(coalesce(v_item -> 'price', '0'::jsonb)),
          is_available = coalesce(private.try_bool(v_item -> 'is_available'), a.is_available),
          sort_order = v_index
      where a.id = v_addon;
    end if;
    v_keep := v_keep || v_addon;
  end loop;
  update public.addons set deleted_at = now()
  where group_id = v_id and deleted_at is null and not (id = any (v_keep));

  return v_id;
end
$$;

create or replace function public.menu_delete_addon_group(p_restaurant uuid, p_group uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_restaurant(p_restaurant, 'menu.write');
  update public.addon_groups set deleted_at = now()
  where id = p_group and restaurant_id = p_restaurant and deleted_at is null;
  if not found then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  delete from public.product_addon_groups where group_id = p_group;
end
$$;

------------------------------------------------------------------------------
-- Branding
------------------------------------------------------------------------------

create or replace function private.branding_spec(p_restaurant uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'template', b.template, 'colors', b.colors, 'font', b.font, 'button_style', b.button_style,
    'card_style', b.card_style, 'image_size', b.image_size, 'logo_path', b.logo_path, 'cover_path', b.cover_path)
  from public.restaurant_branding b where b.restaurant_id = p_restaurant
$$;

-- p: {template, colors: {primary, background, text}, font, button_style, card_style, image_size}
create or replace function public.branding_save(p_restaurant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_errors jsonb := '[]'::jsonb;
  v_colors jsonb := '{}'::jsonb;
  v_key text;
  v_value text;
begin
  perform private.assert_can_restaurant(p_restaurant, 'branding.write');

  if coalesce(p ->> 'template', '') not in ('modern', 'fast_food') then
    v_errors := v_errors || jsonb_build_object('field', 'template', 'key', 'INVALID_TEMPLATE');
  end if;
  foreach v_key in array array['primary', 'background', 'text'] loop
    v_value := lower(coalesce(p -> 'colors' ->> v_key, ''));
    if v_value !~ '^#[0-9a-f]{6}$' then
      v_errors := v_errors || jsonb_build_object('field', 'colors.' || v_key, 'key', 'INVALID_COLOR');
    else
      v_colors := v_colors || jsonb_build_object(v_key, v_value);
    end if;
  end loop;
  if coalesce(p ->> 'font', '') not in ('system', 'plex', 'noto') then
    v_errors := v_errors || jsonb_build_object('field', 'font', 'key', 'INVALID_OPTION');
  end if;
  if coalesce(p ->> 'button_style', '') not in ('rounded', 'pill', 'square') then
    v_errors := v_errors || jsonb_build_object('field', 'button_style', 'key', 'INVALID_OPTION');
  end if;
  if coalesce(p ->> 'card_style', '') not in ('elevated', 'outlined', 'flat') then
    v_errors := v_errors || jsonb_build_object('field', 'card_style', 'key', 'INVALID_OPTION');
  end if;
  if coalesce(p ->> 'image_size', '') not in ('small', 'medium', 'large') then
    v_errors := v_errors || jsonb_build_object('field', 'image_size', 'key', 'INVALID_OPTION');
  end if;
  perform private.raise_if_errors(v_errors);

  insert into public.restaurant_branding as b (restaurant_id, template, colors, font, button_style, card_style,
                                               image_size, updated_by)
  values (p_restaurant, p ->> 'template', v_colors, p ->> 'font', p ->> 'button_style', p ->> 'card_style',
          p ->> 'image_size', (select auth.uid()))
  on conflict (restaurant_id) do update
  set template = excluded.template, colors = excluded.colors, font = excluded.font,
      button_style = excluded.button_style, card_style = excluded.card_style,
      image_size = excluded.image_size, updated_by = excluded.updated_by;

  insert into public.design_versions (restaurant_id, spec, source, created_by)
  values (p_restaurant, private.branding_spec(p_restaurant), 'manual', (select auth.uid()));
end
$$;

-- p_kind: 'logo' or 'cover'; p_path null removes it. Returns the previous path (to delete the file).
create or replace function public.branding_set_image(p_restaurant uuid, p_kind text, p_path text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
begin
  perform private.assert_can_restaurant(p_restaurant, 'branding.write');
  if p_kind is null or p_kind not in ('logo', 'cover') then
    perform private.validation_error('INVALID_ACTION', 'kind');
  end if;
  if p_path is not null and not private.is_media_path(p_restaurant, 'branding', p_path) then
    perform private.validation_error('INVALID_IMAGE', p_kind);
  end if;

  insert into public.restaurant_branding (restaurant_id, updated_by)
  values (p_restaurant, (select auth.uid()))
  on conflict (restaurant_id) do nothing;

  select case when p_kind = 'logo' then b.logo_path else b.cover_path end into v_old
  from public.restaurant_branding b where b.restaurant_id = p_restaurant
  for update;

  update public.restaurant_branding b
  set logo_path = case when p_kind = 'logo' then p_path else b.logo_path end,
      cover_path = case when p_kind = 'cover' then p_path else b.cover_path end,
      updated_by = (select auth.uid())
  where b.restaurant_id = p_restaurant;

  insert into public.design_versions (restaurant_id, spec, source, created_by)
  values (p_restaurant, private.branding_spec(p_restaurant), 'manual', (select auth.uid()));
  return v_old;
end
$$;

------------------------------------------------------------------------------
-- Branch: contact and ordering settings
------------------------------------------------------------------------------

-- p: {whatsapp_e164, address, prep_minutes, min_order, accepts_delivery, accepts_pickup}
create or replace function public.branch_save_settings(p_branch uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := private.assert_can_branch(p_branch, 'branch.update');
  v_whatsapp text := btrim(coalesce(p ->> 'whatsapp_e164', ''));
  v_address jsonb := private.clean_localized(p -> 'address');
  v_prep int := private.try_int(p -> 'prep_minutes');
  v_min numeric := private.try_price(p -> 'min_order');
  v_delivery boolean := coalesce(private.try_bool(p -> 'accepts_delivery'), false);
  v_pickup boolean := coalesce(private.try_bool(p -> 'accepts_pickup'), false);
  v_errors jsonb := '[]'::jsonb;
  v_problem text;
begin
  if not private.is_e164(v_whatsapp) then
    v_errors := v_errors || jsonb_build_object('field', 'whatsapp_e164', 'key', 'INVALID_WHATSAPP');
  end if;
  v_problem := private.text_problem(v_address, private.default_locale_of(v_restaurant), false, 200);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'address', 'key', v_problem);
  end if;
  if v_prep is null or v_prep not between 0 and 240 then
    v_errors := v_errors || jsonb_build_object('field', 'prep_minutes', 'key', 'INVALID_NUMBER');
  end if;
  if v_min is null then
    v_errors := v_errors || jsonb_build_object('field', 'min_order', 'key', 'INVALID_PRICE');
  end if;
  if not (v_delivery or v_pickup) then
    v_errors := v_errors || jsonb_build_object('field', 'order_types', 'key', 'ORDER_TYPE_REQUIRED');
  end if;
  perform private.raise_if_errors(v_errors);

  update public.branches
  set whatsapp_e164 = v_whatsapp, address = v_address, prep_minutes = v_prep, min_order = v_min,
      accepts_delivery = v_delivery, accepts_pickup = v_pickup
  where id = p_branch;
end
$$;

------------------------------------------------------------------------------
-- Branch: opening hours, closures, temporary closing
------------------------------------------------------------------------------

-- Shifts as minutes on a week timeline (Sunday 00:00 = 0). A shift that closes before it opens
-- ends after midnight, so it reaches into the next day.
create or replace function private.week_shifts(p_hours jsonb)
returns table (n int, day int, opens time, closes time, s int, e int)
language sql immutable set search_path = '' as $$
  select t.n, t.d, t.o, t.c,
         t.d * 1440 + (extract(hour from t.o) * 60 + extract(minute from t.o))::int,
         t.d * 1440 + (extract(hour from t.c) * 60 + extract(minute from t.c))::int
                    + case when t.c < t.o then 1440 else 0 end
  from (select x.n::int as n, private.try_int(x.value -> 'day') as d,
               private.try_time(x.value ->> 'opens') as o, private.try_time(x.value ->> 'closes') as c
        from jsonb_array_elements(p_hours) with ordinality x(value, n)) t
$$;

-- p_hours: [{day: 0-6 (0 = Sunday), opens: 'HH:MM', closes: 'HH:MM' or '24:00'}], at most three
-- shifts a day; 18:00 to 02:00 is one working night. Overlapping shifts are refused, including a
-- night shift that runs into the next morning's shift (and Saturday night into Sunday).
create or replace function public.branch_set_hours(p_branch uuid, p_hours jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := private.assert_can_branch(p_branch, 'hours.write');
  v_errors jsonb;
begin
  if jsonb_typeof(p_hours) is distinct from 'array' or jsonb_array_length(p_hours) > 21 then
    perform private.validation_error('INVALID_HOURS', 'hours');
  end if;

  -- every shift needs a day and two valid, different times
  select coalesce(jsonb_agg(distinct jsonb_build_object(
           'field', case when x.day between 0 and 6 then 'day_' || x.day else 'hours' end,
           'key', 'INVALID_HOURS')), '[]'::jsonb)
  into v_errors
  from private.week_shifts(p_hours) x
  where x.day is null or x.day not between 0 and 6 or x.opens is null or x.closes is null
     or x.opens = x.closes or x.opens = '24:00'::time;
  perform private.raise_if_errors(v_errors);

  select coalesce(jsonb_agg(distinct jsonb_build_object('field', 'day_' || t.day, 'key', 'TOO_MANY_SHIFTS')),
                  '[]'::jsonb)
  into v_errors
  from (select x.day from private.week_shifts(p_hours) x group by x.day having count(*) > 3) t;

  select v_errors || coalesce(jsonb_agg(distinct jsonb_build_object('field', 'day_' || b.day,
                                                                    'key', 'HOURS_OVERLAP')), '[]'::jsonb)
  into v_errors
  from private.week_shifts(p_hours) a
  join private.week_shifts(p_hours) b on a.n < b.n
  cross join (values (0), (10080), (-10080)) w(week)
  where a.s < b.e + w.week and b.s + w.week < a.e;
  perform private.raise_if_errors(v_errors);

  delete from public.opening_hours where branch_id = p_branch;
  insert into public.opening_hours (restaurant_id, branch_id, day_of_week, opens_at, closes_at)
  select v_restaurant, p_branch, x.day, x.opens, x.closes
  from private.week_shifts(p_hours) x
  order by x.day, x.opens;
end
$$;

-- p: {starts_at, ends_at: 'YYYY-MM-DDTHH:MM' in the branch's time zone, reason}
create or replace function public.branch_add_closure(p_branch uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := private.assert_can_branch(p_branch, 'hours.write');
  v_tz text := (select b.timezone from public.branches b where b.id = p_branch);
  v_starts timestamptz := private.local_to_timestamptz(p ->> 'starts_at', v_tz);
  v_ends timestamptz := private.local_to_timestamptz(p ->> 'ends_at', v_tz);
  v_reason jsonb := private.clean_localized(p -> 'reason');
  v_errors jsonb := '[]'::jsonb;
  v_problem text;
  v_id uuid;
begin
  if v_starts is null then
    v_errors := v_errors || jsonb_build_object('field', 'starts_at', 'key', 'INVALID_DATE');
  end if;
  if v_ends is null then
    v_errors := v_errors || jsonb_build_object('field', 'ends_at', 'key', 'INVALID_DATE');
  elsif v_starts is not null and (v_ends <= v_starts or v_ends - v_starts > interval '366 days') then
    v_errors := v_errors || jsonb_build_object('field', 'ends_at', 'key', 'INVALID_PERIOD');
  elsif v_ends <= now() then
    v_errors := v_errors || jsonb_build_object('field', 'ends_at', 'key', 'PERIOD_IN_PAST');
  end if;
  v_problem := private.text_problem(v_reason, private.default_locale_of(v_restaurant), false, 200);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'reason', 'key', v_problem);
  end if;
  perform private.raise_if_errors(v_errors);

  insert into public.branch_closures (restaurant_id, branch_id, starts_at, ends_at, reason, created_by)
  values (v_restaurant, p_branch, v_starts, v_ends, v_reason, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function public.branch_delete_closure(p_branch uuid, p_closure uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_branch(p_branch, 'hours.write');
  delete from public.branch_closures where id = p_closure and branch_id = p_branch;
  if not found then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
end
$$;

-- Closed right now until p_until (at most 30 days ahead); null opens again.
create or replace function public.branch_set_temp_closed(p_branch uuid, p_until timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_branch(p_branch, 'hours.write');
  if p_until is not null and (p_until <= now() or p_until > now() + interval '30 days') then
    perform private.validation_error('INVALID_PERIOD', 'until');
  end if;
  update public.branches set temp_closed_until = p_until where id = p_branch;
end
$$;

------------------------------------------------------------------------------
-- Branch: delivery zones
------------------------------------------------------------------------------

-- p: {id?, name, fee, min_order (null = only the branch minimum), is_active}
create or replace function public.branch_save_zone(p_branch uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_restaurant uuid := private.assert_can_branch(p_branch, 'zones.write');
  v_id uuid := private.try_uuid(nullif(p ->> 'id', ''));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_fee numeric := private.try_price(p -> 'fee');
  v_min numeric;
  v_errors jsonb := '[]'::jsonb;
  v_problem text;
begin
  if v_id is not null and not exists (select 1 from public.delivery_zones z where z.id = v_id and z.branch_id = p_branch) then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
  v_problem := private.text_problem(v_name, private.default_locale_of(v_restaurant), true, 60);
  if v_problem is not null then
    v_errors := v_errors || jsonb_build_object('field', 'name', 'key', v_problem);
  end if;
  if v_fee is null then
    v_errors := v_errors || jsonb_build_object('field', 'fee', 'key', 'INVALID_PRICE');
  end if;
  if jsonb_typeof(p -> 'min_order') in ('number', 'string') and nullif(p ->> 'min_order', '') is not null then
    v_min := private.try_price(p -> 'min_order');
    if v_min is null then
      v_errors := v_errors || jsonb_build_object('field', 'min_order', 'key', 'INVALID_PRICE');
    end if;
  end if;
  perform private.raise_if_errors(v_errors);

  if v_id is null then
    insert into public.delivery_zones (restaurant_id, branch_id, name, fee, min_order, is_active, sort_order)
    values (v_restaurant, p_branch, v_name, v_fee, v_min, coalesce(private.try_bool(p -> 'is_active'), true),
            coalesce((select max(z.sort_order) + 1 from public.delivery_zones z where z.branch_id = p_branch), 0))
    returning id into v_id;
  else
    update public.delivery_zones z
    set name = v_name, fee = v_fee, min_order = v_min,
        is_active = coalesce(private.try_bool(p -> 'is_active'), z.is_active)
    where z.id = v_id;
  end if;
  return v_id;
end
$$;

create or replace function public.branch_set_zone_active(p_branch uuid, p_zone uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_can_branch(p_branch, 'zones.write');
  update public.delivery_zones set is_active = coalesce(p_active, false)
  where id = p_zone and branch_id = p_branch;
  if not found then
    perform private.validation_error('NOT_FOUND', 'id');
  end if;
end
$$;

------------------------------------------------------------------------------
-- Storage: the public "media" bucket and who may write into it
------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 2097152, array['image/webp'])
on conflict (id) do update
set public = excluded.public, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- <restaurant_id>/products/... needs menu.write, <restaurant_id>/branding/... needs branding.write,
-- both through a restaurant-wide membership of that restaurant (or a platform admin with MFA).
create or replace function private.can_write_media(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(products|branding)/[a-z0-9-]{8,80}\.webp$',
    false)
    and (private.is_platform_admin()
         or split_part(p_name, '/', 1) in (
              select r::text from private.restaurant_ids_with(
                case split_part(p_name, '/', 2) when 'products' then 'menu.write' else 'branding.write' end) r))
$$;

create policy resto_media_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and private.can_write_media(name));
create policy resto_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and private.can_write_media(name));
create policy resto_media_update on storage.objects for update to authenticated
  using (bucket_id = 'media' and private.can_write_media(name))
  with check (bucket_id = 'media' and private.can_write_media(name));
create policy resto_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and private.can_write_media(name));

------------------------------------------------------------------------------
-- Grants: functions start with no EXECUTE for anyone (default privileges); signed-in users only
------------------------------------------------------------------------------

revoke all on function
  private.clean_localized(jsonb), private.text_problem(jsonb, text, boolean, int), private.try_bool(jsonb),
  private.try_int(jsonb), private.try_price(jsonb), private.try_time(text),
  private.local_to_timestamptz(text, text), private.slugify(text),
  private.free_menu_slug(uuid, text, text, text), private.raise_if_errors(jsonb),
  private.is_media_path(uuid, text, text), private.assert_can_restaurant(uuid, text),
  private.assert_can_branch(uuid, text), private.can_read_menu(uuid), private.default_locale_of(uuid),
  private.branding_spec(uuid), private.can_write_media(text), private.week_shifts(jsonb)
from public;
grant execute on function private.can_write_media(text) to authenticated;

grant execute on function
  public.dashboard_get_restaurant(uuid),
  public.menu_get_editor(uuid),
  public.branch_get_settings(uuid, uuid),
  public.restaurant_save_profile(uuid, jsonb),
  public.menu_save_category(uuid, jsonb),
  public.menu_delete_category(uuid, uuid),
  public.menu_move_item(uuid, text, uuid, int),
  public.menu_save_product(uuid, jsonb),
  public.menu_set_product_flag(uuid, uuid, text, boolean),
  public.menu_delete_product(uuid, uuid),
  public.menu_add_product_image(uuid, uuid, text),
  public.menu_remove_product_image(uuid, uuid),
  public.menu_save_addon_group(uuid, jsonb),
  public.menu_delete_addon_group(uuid, uuid),
  public.branding_save(uuid, jsonb),
  public.branding_set_image(uuid, text, text),
  public.branch_save_settings(uuid, jsonb),
  public.branch_set_hours(uuid, jsonb),
  public.branch_add_closure(uuid, jsonb),
  public.branch_delete_closure(uuid, uuid),
  public.branch_set_temp_closed(uuid, timestamptz),
  public.branch_save_zone(uuid, jsonb),
  public.branch_set_zone_active(uuid, uuid, boolean)
to authenticated;
