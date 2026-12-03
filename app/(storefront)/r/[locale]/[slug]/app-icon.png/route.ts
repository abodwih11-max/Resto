import type { NextRequest } from 'next/server';
import { loadStorefront } from '@/lib/services/storefront';
import { iconImage } from '@/lib/services/share-images';

// /abu-ali/app-icon.png?size=192|180: the restaurant's logo as the browser tab and home-screen icon.

// built per request from cached data; the Cache-Control header lets the CDN keep the result
export const dynamic = 'force-dynamic';

type Params = Promise<{ locale: string; slug: string }>;

export async function GET(request: NextRequest, { params }: { params: Params }) {
  const { slug } = await params;
  const data = await loadStorefront(slug);
  if (!data) return new Response(null, { status: 404 });
  const size = request.nextUrl.searchParams.get('size') === '180' ? 180 : 192;
  const image = await iconImage(data, size);
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image), {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
    },
  });
}
