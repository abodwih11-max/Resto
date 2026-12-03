import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/db/server';
import { isUuid } from '@/lib/owner/ids';
import { qrPng, qrSource, qrTarget } from '@/lib/owner/qr';
import { getDashboardRestaurant } from '@/lib/services/dashboard';

// GET /dashboard/<restaurant>/qr/png?src=qr-table: the QR code as a PNG file to download, for a
// member of the restaurant (the database checks the session and the membership).

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ restaurantId: string }> }) {
  const { restaurantId } = await params;
  if (!isUuid(restaurantId)) return new NextResponse(null, { status: 404 });
  const result = await getDashboardRestaurant(await createServerSupabase(), restaurantId);
  if (!result.ok) return new NextResponse(null, { status: result.error.key === 'FORBIDDEN' ? 404 : 500 });
  const source = qrSource(request.nextUrl.searchParams.get('src'));
  const png = await qrPng(qrTarget(result.data.restaurant.slug, source));
  return new NextResponse(new Uint8Array(png), {
    headers: {
      'content-type': 'image/png',
      'content-disposition': `attachment; filename="qr-${result.data.restaurant.slug}-${source}.png"`,
      'cache-control': 'private, no-store',
    },
  });
}
