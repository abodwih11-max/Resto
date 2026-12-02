-- Storefront read model. Visitors (anon) have no table access at all; the restaurant page is
-- rendered from this single function, which returns only published, visible data.
-- Returns null when the restaurant does not exist or is 'off' (suspended, cancelled, archived).

create or replace function public.get_storefront(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_r public.restaurants%rowtype;
  v_mode text;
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
        'open_now', private.is_branch_open(b.id, now()),
        'orders_paused', coalesce(b.orders_paused_until > now(), false),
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

revoke all on function public.get_storefront(text) from public;
grant execute on function public.get_storefront(text) to anon, authenticated, service_role;
