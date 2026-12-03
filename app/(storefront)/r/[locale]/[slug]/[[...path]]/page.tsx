import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Storefront } from '@/components/storefront/storefront';
import { siteUrl } from '@/lib/env';
import { loadStorefront } from '@/lib/services/storefront';
import { pageLanguage, parseMenuPath, productPath, storefrontPath } from '@/lib/storefront/paths';
import { jsonLd, pageMetadata, structuredData } from '@/lib/storefront/seo';
import { findProduct, menuView, pageTime } from '@/lib/storefront/view';
import { brandingInput } from '@/lib/validation/branding';

// The restaurant's menu: /abu-ali, /abu-ali/<section>, /abu-ali/<section>/<product>, in any of its
// languages. Built on the first visit, then served from the cache and rebuilt when the restaurant
// changes something (lib/cache.ts) or after STOREFRONT_REFRESH_SECONDS.
export const revalidate = 300;

export function generateStaticParams() {
  // no page is built in advance: each one is built at its first visit, then cached
  return [];
}

type Params = Promise<{ locale: string; slug: string; path?: string[] }>;

async function resolve(params: Params) {
  const { locale: param, slug, path } = await params;
  const data = await loadStorefront(slug);
  if (!data) return null;
  const language = pageLanguage(param, data.restaurant);
  const target = parseMenuPath(path);
  if (!language || !target) return null;
  return { data, language, target, view: menuView(data, language.locale) };
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const page = await resolve(params);
  if (!page) return {};
  const t = await getTranslations({ locale: page.language.locale, namespace: 'storefront.seo' });
  return pageMetadata({ data: page.data, view: page.view, target: page.target, site: siteUrl(), t });
}

export default async function MenuPage({ params }: { params: Params }) {
  const page = await resolve(params);
  if (!page) notFound();
  const { data, language, target, view } = page;
  const ref = { slug: data.restaurant.slug, default_locale: data.restaurant.default_locale };
  const locale = language.locale;

  if (target.kind === 'category' && !view.categories.some((c) => c.slug === target.category)) notFound();
  if (target.kind === 'product') {
    const product = findProduct(view, target.product);
    if (!product) notFound();
    // a product that moved to another section keeps working at its new address
    if (product.categorySlug !== target.category || language.redundant) {
      permanentRedirect(productPath(ref, locale, product.categorySlug, product.slug));
    }
  }
  if (language.redundant) {
    // /abu-ali/ar when Arabic is the main language: one address per page
    permanentRedirect(storefrontPath(ref, locale, ...(target.kind === 'category' ? [target.category] : [])));
  }
  setRequestLocale(locale);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(structuredData({ data, view, site: siteUrl() })) }} />
      <Storefront
        view={view}
        template={brandingInput(data.branding).template}
        renderedAt={pageTime()}
        initialSection={target.kind === 'category' ? target.category : null}
      />
    </>
  );
}
