// What search engines and link previews (WhatsApp, Facebook) see of a restaurant page: title,
// description, canonical and language links, share image and icon, and schema.org data. Every
// page is the restaurant's own: the platform's name appears nowhere.
import type { Metadata } from 'next';
import type { Storefront } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatLocale } from '@/lib/i18n/format';
import { mediaUrl } from '@/lib/media';
import { minutesOf } from '@/lib/storefront/hours';
import { storefrontPath, type MenuTarget, type RestaurantRef } from '@/lib/storefront/paths';
import type { MenuView, ProductView } from '@/lib/storefront/view';

type Translate = (key: 'description' | 'title' | 'categoryDescription', values: Record<string, string>) => string;

const OG_LOCALE: Record<Locale, string> = { ar: 'ar_AR', he: 'he_IL', en: 'en_US' };

function partsOf(target: MenuTarget): string[] {
  if (target.kind === 'home') return [];
  if (target.kind === 'category') return [target.category];
  return [target.category, target.product];
}

/** Version of a stored file for cache-busting: its random name (every upload gets a new one). */
function versionOf(path: string | null | undefined): string | null {
  const name = path?.split('/').pop();
  return name ? name.replace(/\.webp$/, '') : null;
}

export function shareImagePath(data: Storefront, product: ProductView | null, raw: Storefront['categories'][number]['products'][number] | null): string | null {
  const slug = data.restaurant.slug;
  const photo = raw?.images[0]?.path;
  if (product && photo) return `/${slug}/share.jpg?product=${encodeURIComponent(product.slug)}&v=${versionOf(photo)}`;
  const picture = data.branding?.cover_path ?? data.branding?.logo_path;
  return picture ? `/${slug}/share.jpg?v=${versionOf(picture)}` : null;
}

export function iconPath(data: Storefront, size: 192 | 180): string | null {
  const logo = data.branding?.logo_path;
  return logo ? `/${data.restaurant.slug}/app-icon.png?size=${size}&v=${versionOf(logo)}` : null;
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export function pageMetadata(args: {
  data: Storefront;
  view: MenuView;
  target: MenuTarget;
  site: string;
  t: Translate;
}): Metadata {
  const { data, view, target, site, t } = args;
  const locale = view.locale;
  const ref: RestaurantRef = { slug: data.restaurant.slug, default_locale: data.restaurant.default_locale };
  const restaurant = view.restaurant.name;
  const seoTitle = pickLocalized(data.restaurant.seo?.title, locale, data.restaurant.default_locale);
  const seoDescription = pickLocalized(data.restaurant.seo?.description, locale, data.restaurant.default_locale);
  const homeDescription = seoDescription || view.restaurant.description || t('description', { name: restaurant });

  let title = seoTitle || restaurant;
  let description = homeDescription;
  let product: ProductView | null = null;
  if (target.kind === 'category') {
    const category = view.categories.find((c) => c.slug === target.category);
    if (category) {
      title = t('title', { page: category.name, restaurant });
      const names = new Intl.ListFormat(formatLocale(locale), { type: 'conjunction' }).format(category.products.slice(0, 6).map((p) => p.name));
      description = t('categoryDescription', { category: category.name, restaurant, products: names });
    }
  } else if (target.kind === 'product') {
    product = view.categories.flatMap((c) => c.products).find((p) => p.slug === target.product) ?? null;
    if (product) {
      title = t('title', { page: product.name, restaurant });
      description = product.description || homeDescription;
    }
  }

  const raw = product ? (data.categories.flatMap((c) => c.products).find((p) => p.id === product!.id) ?? null) : null;
  const image = shareImagePath(data, product, raw);
  const url = (code: Locale) => new URL(storefrontPath(ref, code, ...partsOf(target)), site).toString();
  const languages: Record<string, string> = Object.fromEntries(data.restaurant.enabled_locales.map((code) => [code, url(code)]));
  languages['x-default'] = url(data.restaurant.default_locale);
  const icon = iconPath(data, 192);
  const appleIcon = iconPath(data, 180);

  return {
    metadataBase: new URL(site),
    title,
    description: clip(description, 160),
    applicationName: restaurant,
    alternates: { canonical: url(locale), languages },
    openGraph: {
      type: 'website',
      siteName: restaurant,
      title,
      description: clip(description, 200),
      url: url(locale),
      locale: OG_LOCALE[locale],
      ...(image ? { images: [{ url: image, width: 1200, height: 630, alt: product?.name ?? restaurant }] } : {}),
    },
    twitter: { card: image ? 'summary_large_image' : 'summary', title, description: clip(description, 200) },
    ...(icon && appleIcon ? { icons: { icon: [{ url: icon, type: 'image/png', sizes: '192x192' }], apple: [{ url: appleIcon, sizes: '180x180' }] } } : {}),
    // a demonstration page (no payment yet) stays out of search results
    robots: data.mode === 'demo' ? { index: false, follow: false } : { index: true, follow: true },
  };
}

const DAY_URIS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => `https://schema.org/${d}`);

/** schema.org Restaurant with its Menu, for search engines (rich results). */
export function structuredData(args: { data: Storefront; view: MenuView; site: string }): Record<string, unknown> {
  const { data, view, site } = args;
  const ref: RestaurantRef = { slug: data.restaurant.slug, default_locale: data.restaurant.default_locale };
  const home = new URL(storefrontPath(ref, view.locale), site).toString();
  const branch = data.branches.find((b) => b.is_main) ?? data.branches[0];
  const address = branch ? pickLocalized(branch.address, view.locale, data.restaurant.default_locale) : '';
  const images = [mediaUrl(data.branding?.cover_path), mediaUrl(data.branding?.logo_path)].filter((u): u is string => Boolean(u));
  const money = (value: number) => value.toFixed(2);

  return {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    '@id': `${home}#restaurant`,
    name: view.restaurant.name,
    ...(view.restaurant.description ? { description: view.restaurant.description } : {}),
    url: home,
    ...(images.length > 0 ? { image: images } : {}),
    ...(data.branding?.logo_path ? { logo: mediaUrl(data.branding.logo_path) } : {}),
    ...(branch ? { telephone: branch.whatsapp_e164 } : {}),
    ...(address ? { address: { '@type': 'PostalAddress', streetAddress: address } } : {}),
    ...(branch?.latitude != null && branch.longitude != null
      ? { geo: { '@type': 'GeoCoordinates', latitude: branch.latitude, longitude: branch.longitude } }
      : {}),
    ...(branch && branch.hours.length > 0
      ? {
          openingHoursSpecification: branch.hours.map((h) => ({
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: DAY_URIS[h.day],
            opens: h.opens.slice(0, 5),
            closes: minutesOf(h.closes) >= 1440 ? '23:59' : h.closes.slice(0, 5),
          })),
        }
      : {}),
    currenciesAccepted: data.restaurant.currency,
    paymentAccepted: 'Cash',
    hasMenu: {
      '@type': 'Menu',
      name: view.restaurant.name,
      inLanguage: view.locale,
      hasMenuSection: view.categories.map((category) => ({
        '@type': 'MenuSection',
        name: category.name,
        hasMenuItem: category.products.map((product) => ({
          '@type': 'MenuItem',
          name: product.name,
          ...(product.description ? { description: product.description } : {}),
          ...(product.image ? { image: product.image.full } : {}),
          url: new URL(storefrontPath(ref, view.locale, category.slug, product.slug), site).toString(),
          ...(product.price !== null
            ? {
                offers: {
                  '@type': 'Offer',
                  price: money(product.price),
                  priceCurrency: data.restaurant.currency,
                  availability: product.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
                },
              }
            : {}),
        })),
      })),
    },
  };
}

/** JSON for a <script type="application/ld+json">, safe against "</script>" in restaurant texts. */
export function jsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
