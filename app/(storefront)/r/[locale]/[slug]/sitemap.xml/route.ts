import { siteUrl } from '@/lib/env';
import { loadStorefront } from '@/lib/services/storefront';
import { sitemapXml } from '@/lib/storefront/sitemap';

// /abu-ali/sitemap.xml: every page of the restaurant in every language, for search engines (the
// owner can submit it in Google Search Console). Demonstration pages are not listed.

// built per request from cached data; the Cache-Control header lets the CDN keep the result
export const dynamic = 'force-dynamic';

type Params = Promise<{ locale: string; slug: string }>;

export async function GET(_request: Request, { params }: { params: Params }) {
  const { slug } = await params;
  const data = await loadStorefront(slug);
  if (!data || data.mode !== 'live') return new Response(null, { status: 404 });
  return new Response(sitemapXml(data, siteUrl()), {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
