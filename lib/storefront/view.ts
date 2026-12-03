// What the restaurant page shows, for one language: plain texts instead of {"ar","he","en"}
// objects, photo addresses, and the menu rules the cart needs. Built on the server from
// get_storefront (cached) and handed to the page's interactive parts. Safe in the browser.
import type { Storefront, StorefrontBranch, StorefrontProduct } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { mediaUrl } from '@/lib/media';
import type { BranchTiming } from '@/lib/storefront/hours';
import { countryCodeOf } from '@/lib/validation/phone';

export type AddonView = { id: string; name: string; price: number; available: boolean };
export type GroupView = { id: string; name: string; min: number; max: number | null; addons: AddonView[] };
export type VariantView = { id: string; name: string; price: number; available: boolean; isDefault: boolean };

export type ProductView = {
  id: string;
  slug: string;
  categorySlug: string;
  name: string;
  description: string;
  /** what the card shows: the price, or the lowest size price */
  price: number | null;
  /** sizes with different prices: the card says "from" */
  priceFrom: boolean;
  isNew: boolean;
  isFeatured: boolean;
  /** can be ordered right now (not sold out, has a price, required choices possible) */
  available: boolean;
  image: { thumb: string; full: string; alt: string } | null;
  variants: VariantView[];
  groups: GroupView[];
  /** sizes or options to pick: the product sheet opens instead of adding straight away */
  needsChoice: boolean;
};

export type CategoryView = { id: string; slug: string; name: string; products: ProductView[] };
export type ZoneView = { id: string; name: string; fee: number; minOrder: number | null };

export type BranchView = {
  id: string;
  name: string;
  address: string;
  prepMinutes: number;
  minOrder: number;
  acceptsDelivery: boolean;
  acceptsPickup: boolean;
  zones: ZoneView[];
  /** as computed by the database when the page was built (the browser re-checks with `timing`) */
  openNow: boolean;
  ordersPausedUntil: string | null;
  timing: BranchTiming;
  /** country code of the restaurant's WhatsApp number: the default for customers' numbers */
  phoneCountry: string;
};

export type MenuView = {
  mode: 'live' | 'demo';
  locale: Locale;
  restaurant: {
    id: string;
    slug: string;
    name: string;
    description: string;
    currency: string;
    defaultLocale: Locale;
    enabledLocales: Locale[];
    logo: string | null;
    cover: string | null;
  };
  /** the main branch; choosing among several branches comes with phase 2 */
  branch: BranchView | null;
  categories: CategoryView[];
};

const num = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined || value === '' ? null : Number(value);

function productView(product: StorefrontProduct, categorySlug: string, locale: Locale, fallback: Locale): ProductView {
  const text = (value: Parameters<typeof pickLocalized>[0]) => pickLocalized(value, locale, fallback);
  const variants: VariantView[] = product.variants.map((v) => ({
    id: v.id,
    name: text(v.name),
    price: Number(v.price),
    available: v.is_available,
    isDefault: v.is_default,
  }));
  const groups: GroupView[] = product.addon_groups.map((g) => ({
    id: g.id,
    name: text(g.name),
    min: g.min_select,
    max: g.max_select,
    addons: g.addons.map((a) => ({ id: a.id, name: text(a.name), price: Number(a.price), available: a.is_available })),
  }));

  const sellable = variants.filter((v) => v.available);
  const priced = variants.length > 0 ? (sellable.length > 0 ? sellable : variants).map((v) => v.price) : [];
  const basePrice = num(product.base_price);
  const price = variants.length > 0 ? Math.min(...priced) : basePrice;
  const requiredPossible = groups.every((g) => g.addons.filter((a) => a.available).length >= g.min);
  const available = product.is_available
    && (variants.length > 0 ? sellable.length > 0 : basePrice !== null)
    && requiredPossible;

  const photo = product.images[0];
  return {
    id: product.id,
    slug: product.slug,
    categorySlug,
    name: text(product.name),
    description: text(product.description),
    price,
    priceFrom: new Set(priced).size > 1,
    isNew: product.is_new,
    isFeatured: product.is_featured,
    available,
    image: photo
      ? { thumb: mediaUrl(photo.path, 'thumb')!, full: mediaUrl(photo.path, 'full')!, alt: text(photo.alt) || text(product.name) }
      : null,
    variants,
    groups,
    needsChoice: variants.length > 1 || groups.length > 0,
  };
}

function branchView(branch: StorefrontBranch, locale: Locale, fallback: Locale): BranchView {
  const text = (value: Parameters<typeof pickLocalized>[0]) => pickLocalized(value, locale, fallback);
  return {
    id: branch.id,
    name: text(branch.name),
    address: text(branch.address),
    prepMinutes: branch.prep_minutes,
    minOrder: Number(branch.min_order),
    acceptsDelivery: branch.accepts_delivery,
    acceptsPickup: branch.accepts_pickup,
    zones: branch.zones.map((z) => ({ id: z.id, name: text(z.name), fee: Number(z.fee), minOrder: num(z.min_order) })),
    openNow: branch.open_now,
    ordersPausedUntil: branch.orders_paused_until,
    timing: {
      timezone: branch.timezone,
      hours: branch.hours,
      temp_closed_until: branch.temp_closed_until,
      closures: branch.closures ?? [],
    },
    phoneCountry: countryCodeOf(branch.whatsapp_e164) ?? '972',
  };
}

export function menuView(data: Storefront, locale: Locale): MenuView {
  const fallback = data.restaurant.default_locale;
  const main = data.branches.find((b) => b.is_main) ?? data.branches[0];
  return {
    mode: data.mode,
    locale,
    restaurant: {
      id: data.restaurant.id,
      slug: data.restaurant.slug,
      name: pickLocalized(data.restaurant.name, locale, fallback),
      description: pickLocalized(data.restaurant.description, locale, fallback),
      currency: data.restaurant.currency,
      defaultLocale: data.restaurant.default_locale,
      enabledLocales: data.restaurant.enabled_locales,
      logo: mediaUrl(data.branding?.logo_path),
      cover: mediaUrl(data.branding?.cover_path),
    },
    branch: main ? branchView(main, locale, fallback) : null,
    categories: data.categories
      .map((c) => ({
        id: c.id,
        slug: c.slug,
        name: pickLocalized(c.name, locale, fallback),
        products: c.products.map((p) => productView(p, c.slug, locale, fallback)),
      }))
      .filter((c) => c.products.length > 0),
  };
}

/** Finds a product of the menu by its link (the category in the address may be outdated). */
export function findProduct(view: MenuView, slug: string): ProductView | null {
  for (const category of view.categories) {
    const product = category.products.find((p) => p.slug === slug);
    if (product) return product;
  }
  return null;
}

export function productIndex(view: MenuView): Map<string, ProductView> {
  return new Map(view.categories.flatMap((c) => c.products.map((p) => [p.id, p] as const)));
}

/** When the server builds a page (handed to the browser, so its first render matches). */
export function pageTime(): number {
  return Date.now();
}
