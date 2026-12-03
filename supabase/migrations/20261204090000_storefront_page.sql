-- Milestone 5: the restaurant page.
--
--   * get_storefront also tells when a closed branch reopens and until when orders are paused
--     (temporary closure, closure periods of the coming days), so the page explains itself and
--     keeps its open/closed badge right between two refreshes of its cache.
--   * Menu links (/abu-ali/<section>) never use a word the restaurant page needs itself: the
--     language codes (/abu-ali/en) and the order page (/abu-ali/order/<token>).
--   * The restaurant's search-engine title and description are editable from the dashboard.

------------------------------------------------------------------------------
-- Menu link words reserved by the restaurant page
------------------------------------------------------------------------------

create or replace function private.is_reserved_menu_slug(v text) returns boolean
language sql immutable set search_path = '' as $$
  select lower(coalesce(v, '')) = any (array[
    'ar', 'he', 'en', 'order', 'orders', 'cart', 'checkout', 'table', 'branch'
  ])
$$;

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
    if not private.is_reserved_menu_slug(v_slug) then
      if p_table = 'categories' then
        exit when not exists (select 1 from public.categories c
                              where c.restaurant_id = p_restaurant and c.slug = v_slug::extensions.citext
                                and c.deleted_at is null);
      else
        exit when not exists (select 1 from public.products p
                              where p.restaurant_id = p_restaurant and p.slug = v_slug::extensions.citext
                                and p.deleted_at is null);
      end if;
    end if;
    n := n + 1;
    v_slug := v_base || '-' || n;
  end loop;
  return v_slug;
end
$$;

revoke all on function private.is_reserved_menu_slug(text) from public;

-- Sections created before this rule (none in production) move to a free link.
update public.categories c
set slug = private.free_menu_slug(c.restaurant_id, 'categories', c.slug::text, 'section')
where c.deleted_at is null and private.is_reserved_menu_slug(c.slug::text);

------------------------------------------------------------------------------
-- Storefront read model (same shape as before, plus the reopening information)
------------------------------------------------------------------------------

create or replace function public.get_storefront(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_r public.restaurants%rowtype;
  v_mode text;
  v_now timestamptz := now();
begin
  select * into v_r from public.restaurants r
  where r.slug = lower(coalesce(p_slug, ''))::extensions.citext;
  if not found then
    return null;
  end if;
  v_mode := private.restaurant_public_mode(v_r.id);
  if v_mode = 'off' then
    return null;
  end if;

  return jsonb_build_object(
    'mode', v_mode,
    'restaurant', jsonb_build_object(
      'id', v_r.id, 'slug', v_r.slug::text, 'name', v_r.name, 'description', v_r.description,
      'default_locale', v_r.default_locale, 'enabled_locales', to_jsonb(v_r.enabled_locales),
      'currency', v_r.currency, 'seo', v_r.seo),
    'branding', (
      select jsonb_build_object(
        'template', b.template, 'colors', b.colors, 'font', b.font, 'button_style', b.button_style,
        'card_style', b.card_style, 'image_size', b.image_size,
        'logo_path', b.logo_path, 'cover_path', b.cover_path)
      from public.restaurant_branding b where b.restaurant_id = v_r.id),
    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'name', b.name, 'is_main', b.is_main, 'whatsapp_e164', b.whatsapp_e164,
        'address', b.address, 'latitude', b.latitude, 'longitude', b.longitude, 'timezone', b.timezone,
        'prep_minutes', b.prep_minutes, 'min_order', b.min_order,
        'accepts_delivery', b.accepts_delivery, 'accepts_pickup', b.accepts_pickup,
        'open_now', private.is_branch_open(b.id, v_now),
        'orders_paused', coalesce(b.orders_paused_until > v_now, false),
        'orders_paused_until', case when b.orders_paused_until > v_now then b.orders_paused_until end,
        'temp_closed_until', case when b.temp_closed_until > v_now then b.temp_closed_until end,
        -- closure periods running now or starting within a week (holidays, renovation)
        'closures', coalesce((
          select jsonb_agg(jsonb_build_object('starts_at', c.starts_at, 'ends_at', c.ends_at)
                           order by c.starts_at)
          from public.branch_closures c
          where c.branch_id = b.id and c.ends_at > v_now and c.starts_at < v_now + interval '8 days'),
          '[]'::jsonb),
        'hours', coalesce((
          select jsonb_agg(jsonb_build_object('day', h.day_of_week, 'opens', h.opens_at, 'closes', h.closes_at)
                           order by h.day_of_week, h.opens_at)
          from public.opening_hours h where h.branch_id = b.id), '[]'::jsonb),
        'zones', coalesce((
          select jsonb_agg(jsonb_build_object('id', z.id, 'name', z.name, 'fee', z.fee, 'min_order', z.min_order)
                           order by z.sort_order, z.created_at)
          from public.delivery_zones z where z.branch_id = b.id and z.is_active), '[]'::jsonb))
        order by b.is_main desc, b.created_at)
      from public.branches b where b.restaurant_id = v_r.id), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'slug', c.slug::text, 'name', c.name,
        'products', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', p.id, 'slug', p.slug::text, 'kind', p.kind, 'name', p.name, 'description', p.description,
            'base_price', p.base_price, 'is_featured', p.is_featured, 'is_new', p.is_new,
            'is_available', p.is_available,
            'images', coalesce((
              select jsonb_agg(jsonb_build_object('path', i.storage_path, 'alt', i.alt) order by i.sort_order)
              from public.product_images i where i.product_id = p.id), '[]'::jsonb),
            'variants', coalesce((
              select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'price', v.price,
                                                  'is_default', v.is_default, 'is_available', v.is_available)
                               order by v.sort_order, v.created_at)
              from public.product_variants v where v.product_id = p.id and v.deleted_at is null), '[]'::jsonb),
            'addon_groups', coalesce((
              select jsonb_agg(jsonb_build_object(
                'id', g.id, 'name', g.name, 'min_select', g.min_select, 'max_select', g.max_select,
                'addons', coalesce((
                  select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'price', a.price,
                                                      'is_available', a.is_available)
                                   order by a.sort_order, a.created_at)
                  from public.addons a where a.group_id = g.id and a.deleted_at is null), '[]'::jsonb))
                order by pag.sort_order)
              from public.product_addon_groups pag
              join public.addon_groups g on g.id = pag.group_id and g.deleted_at is null
              where pag.product_id = p.id), '[]'::jsonb))
            order by p.sort_order, p.created_at)
          from public.products p
          where p.category_id = c.id and p.deleted_at is null and p.is_visible), '[]'::jsonb))
        order by c.sort_order, c.created_at)
      from public.categories c
      where c.restaurant_id = v_r.id and c.deleted_at is null and c.is_visible), '[]'::jsonb));
end
$$;

------------------------------------------------------------------------------
-- Search-engine title and description (restaurants.seo), edited with the profile
------------------------------------------------------------------------------

-- p: {name, description, default_locale, enabled_locales, seo_title?, seo_description?}
-- Without seo_title and seo_description the stored ones are kept (older forms, phone app).
create or replace function public.restaurant_save_profile(p_restaurant uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_default text := coalesce(nullif(p ->> 'default_locale', ''), private.default_locale_of(p_restaurant));
  v_name jsonb := private.clean_localized(p -> 'name');
  v_description jsonb := private.clean_localized(p -> 'description');
  v_with_seo boolean := p ? 'seo_title' or p ? 'seo_description';
  v_seo_title jsonb := private.clean_localized(p -> 'seo_title');
  v_seo_description jsonb := private.clean_localized(p -> 'seo_description');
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
  if v_with_seo then
    -- what search results show without cutting: about 60 and 155 characters
    v_problem := private.text_problem(v_seo_title, v_default, false, 70);
    if v_problem is not null then
      v_errors := v_errors || jsonb_build_object('field', 'seo_title', 'key', v_problem);
    end if;
    v_problem := private.text_problem(v_seo_description, v_default, false, 160);
    if v_problem is not null then
      v_errors := v_errors || jsonb_build_object('field', 'seo_description', 'key', v_problem);
    end if;
  end if;
  perform private.raise_if_errors(v_errors);

  update public.restaurants
  set name = v_name,
      description = v_description,
      default_locale = v_default,
      enabled_locales = private.locale_array(p -> 'enabled_locales', v_default),
      seo = case when v_with_seo
                 then seo || jsonb_build_object('title', v_seo_title, 'description', v_seo_description)
                 else seo end
  where id = p_restaurant;
end
$$;

-- Same as before, plus the restaurant's seo settings for the profile form.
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
        'currency', r.currency,
        'seo', jsonb_build_object('title', coalesce(r.seo -> 'title', '{}'::jsonb),
                                  'description', coalesce(r.seo -> 'description', '{}'::jsonb))),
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

------------------------------------------------------------------------------
-- Options of an order line, in the order the menu lists them
------------------------------------------------------------------------------

-- place_order stores a line's options in menu order (group, then option); the receipt sorted them
-- by their random id, so the WhatsApp message could say "cheese, garlic" for "garlic, cheese".
-- The position records the order they were stored in.
alter table public.order_item_options add column position bigint generated always as identity;

create or replace function private.order_receipt(p_order uuid, p_include_personal boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'order_id', o.id,
    'order_no', o.order_no,
    'public_token', o.public_token,
    'status', o.status,
    'is_demo', o.is_demo,
    'type', o.type,
    'locale', o.locale,
    'currency', o.currency,
    'subtotal', o.subtotal,
    'discount', o.discount,
    'delivery_fee', o.delivery_fee,
    'total', o.total,
    'payment_method', o.payment_method,
    'placed_at', o.placed_at,
    'restaurant', jsonb_build_object('slug', r.slug::text, 'name', r.name),
    'branch', jsonb_build_object('id', b.id, 'name', b.name, 'whatsapp_e164', b.whatsapp_e164,
                                 'prep_minutes', b.prep_minutes),
    'zone', case when z.id is not null then jsonb_build_object('id', z.id, 'name', z.name) end,
    'customer', case when p_include_personal then jsonb_build_object(
                  'name', o.customer_name, 'phone', o.customer_phone,
                  'address', o.address, 'notes', o.notes)
                else jsonb_build_object('name', o.customer_name) end,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
               'line_no', i.line_no,
               'product_name', i.product_name,
               'variant_name', i.variant_name,
               'quantity', i.quantity,
               'unit_price', i.unit_price,
               'options_total', i.options_total,
               'line_total', i.line_total,
               'note', i.note,
               'options', coalesce((
                 select jsonb_agg(jsonb_build_object('group_name', x.group_name, 'addon_name', x.addon_name,
                                                     'price', x.price) order by x.position)
                 from public.order_item_options x where x.order_item_id = i.id), '[]'::jsonb))
             order by i.line_no)
      from public.order_items i where i.order_id = o.id), '[]'::jsonb))
  from public.orders o
  join public.restaurants r on r.id = o.restaurant_id
  join public.branches b on b.id = o.branch_id
  left join public.delivery_zones z on z.id = o.zone_id
  where o.id = p_order
$$;
