import { NextResponse } from 'next/server';
import { createVisitorSupabase } from '@/lib/db/server';
import { getOrderConfirmation } from '@/lib/services/orders';

// GET /api/v1/orders/<token>: where the order stands, for the customer's open confirmation page
// (and the phone app later). The token is the secret; nothing personal is returned. The CDN may
// keep an answer for 10 seconds, which spares the database from pages left open.

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const receipt = await getOrderConfirmation(createVisitorSupabase(), token);
  if (!receipt) {
    return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return NextResponse.json(
    { ok: true, order_no: receipt.order_no, status: receipt.status, cancel_reason: receipt.cancel_reason ?? null },
    { headers: { 'cache-control': 'public, max-age=0, s-maxage=10' } },
  );
}
