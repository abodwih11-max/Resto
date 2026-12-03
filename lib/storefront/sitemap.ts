// The restaurant's sitemap: one <url> per page and language, each listing its other languages
// (hreflang), as search engines recommend for multilingual sites.
import type { Storefront } from '@/lib/db/types';
import type { Locale } from '@/lib/i18n/config';
import { storefrontPath, type RestaurantRef } from '@/lib/storefront/paths';

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function sitemapXml(data: Storefront, site: string): string {
  const ref: RestaurantRef = { slug: data.restaurant.slug, default_locale: data.restaurant.default_locale };
  const locales: Locale[] = data.restaurant.enabled_locales.length > 0 ? data.restaurant.enabled_locales : [data.restaurant.default_locale];
  const pages: string[][] = [[]];
  for (const category of data.categories) {
    if (category.products.length === 0) continue;
    pages.push([category.slug]);
    for (const product of category.products) pages.push([category.slug, product.slug]);
  }
  const url = (locale: Locale, parts: string[]) => new URL(storefrontPath(ref, locale, ...parts), site).toString();

  const entries = pages.flatMap((parts) =>
    locales.map((locale) => {
      const alternates = locales
        .map((other) => `    <xhtml:link rel="alternate" hreflang="${other}" href="${escapeXml(url(other, parts))}"/>`)
        .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(url(data.restaurant.default_locale, parts))}"/>`)
        .join('\n');
      return `  <url>\n    <loc>${escapeXml(url(locale, parts))}</loc>\n${alternates}\n  </url>`;
    }),
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}
