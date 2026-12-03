import type { NextRequest } from 'next/server';
import { loadStorefront } from '@/lib/services/storefront';
import { shareImage } from '@/lib/services/share-images';

// /abu-ali/share.jpg[?product=<link>]: the picture WhatsApp and Facebook show for a shared link,
// made from the product photo, the cover or the logo. JPEG, because not every app previews WebP.
// The address carries the photo's version (?v=), so the result can be cached for a long time.

// built per request from cached data; the Cache-Control header lets the CDN keep the result
export const dynamic = 'force-dynamic';

type Params = Promise<{ locale: string; slug: string }>;

export async function GET(request: NextRequest, { params }: { params: Params }) {
  const { slug } = await params;
  const data = await loadStorefront(slug);
  if (!data) return new Response(null, { status: 404 });
  const image = await shareImage(data, request.nextUrl.searchParams.get('product'));
  if (!image) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(image), {
    headers: {
      'content-type': 'image/jpeg',
      'cache-control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400',
    },
  });
}
