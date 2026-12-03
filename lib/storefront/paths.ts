// Addresses of the restaurant page. Safe in the browser.
//
// Public addresses are short and belong to the restaurant:
//   /abu-ali                       the menu in the restaurant's main language
//   /abu-ali/en                    the menu in another of its languages
//   /abu-ali/shawarma              a section of the menu (scrolled to it)
//   /abu-ali/shawarma/chicken      one product, opened over the menu
//   /abu-ali/order/<token>         the customer's confirmation page
// next.config.ts rewrites them (fallback rewrites, so no function runs before the cache) to the
// internal routes app/(storefront)/r/<locale or _>/<slug>/..., where every page knows its
// language and can be cached on its own.
import { isLocale, type Locale } from '@/lib/i18n/config';

/** Internal route prefix ("r" is a reserved restaurant link, see private.is_reserved_slug). */
export const INTERNAL_PREFIX = '/r';

/** Locale segment of the internal routes for "the restaurant's main language". */
export const MAIN_LANGUAGE_PARAM = '_';

const RESTAURANT_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MENU_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Same rule as private.is_slug + the 3..40 length of restaurant links. */
export function isRestaurantSlug(value: string): boolean {
  return value.length >= 3 && value.length <= 40 && RESTAURANT_SLUG.test(value);
}

export function isMenuSlug(value: string): boolean {
  return value.length >= 2 && value.length <= 60 && MENU_SLUG.test(value);
}

/** Words the page uses itself; sections never get them (private.is_reserved_menu_slug). */
export const RESERVED_MENU_SLUGS = ['ar', 'he', 'en', 'order', 'orders', 'cart', 'checkout', 'table', 'branch'] as const;

export type MenuTarget =
  | { kind: 'home' }
  | { kind: 'category'; category: string }
  | { kind: 'product'; category: string; product: string };

/** The part of the address after the restaurant (and language): nothing, a section, a product. */
export function parseMenuPath(parts: readonly string[] | undefined): MenuTarget | null {
  const segments = (parts ?? []).map((part) => safeDecode(part).toLowerCase());
  if (segments.some((segment) => !isMenuSlug(segment))) return null;
  if (segments.length === 0) return { kind: 'home' };
  if (segments.length === 1) return { kind: 'category', category: segments[0]! };
  if (segments.length === 2) return { kind: 'product', category: segments[0]!, product: segments[1]! };
  return null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export type PageLanguage = {
  locale: Locale;
  /** the address named the language although it is the restaurant's main one (/abu-ali/ar) */
  redundant: boolean;
};

/**
 * The language of an internal route's locale segment, or null when the restaurant does not offer
 * it (the page is then "not found").
 */
export function pageLanguage(param: string, restaurant: { default_locale: Locale; enabled_locales: Locale[] }): PageLanguage | null {
  if (param === MAIN_LANGUAGE_PARAM) return { locale: restaurant.default_locale, redundant: false };
  if (!isLocale(param) || !restaurant.enabled_locales.includes(param)) return null;
  return { locale: param, redundant: param === restaurant.default_locale };
}

export type RestaurantRef = { slug: string; default_locale: Locale };

/** Public path of a restaurant page in a language: /abu-ali, /abu-ali/en/shawarma, ... */
export function storefrontPath(restaurant: RestaurantRef, locale: Locale, ...parts: string[]): string {
  const language = locale === restaurant.default_locale ? [] : [locale];
  return `/${[restaurant.slug, ...language, ...parts].map(encodeURIComponent).join('/')}`;
}

export function categoryPath(restaurant: RestaurantRef, locale: Locale, category: string): string {
  return storefrontPath(restaurant, locale, category);
}

export function productPath(restaurant: RestaurantRef, locale: Locale, category: string, product: string): string {
  return storefrontPath(restaurant, locale, category, product);
}

export function orderPath(restaurant: RestaurantRef, locale: Locale, token: string): string {
  return storefrontPath(restaurant, locale, 'order', token);
}

/** The menu part of a public path (after the restaurant and its language), from usePathname(). */
export function menuPartsOf(pathname: string, restaurant: RestaurantRef): string[] {
  const segments = pathname.split('/').filter(Boolean).map(safeDecode);
  if (segments[0]?.toLowerCase() !== restaurant.slug) return [];
  const rest = segments.slice(1);
  return rest.length > 0 && isLocale(rest[0]) ? rest.slice(1) : rest;
}
