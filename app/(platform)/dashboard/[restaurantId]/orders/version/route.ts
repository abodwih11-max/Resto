import { NextResponse, type NextRequest } from 'next/server';
import { createServerSupabase } from '@/lib/db/server';
import { isUuid } from '@/lib/owner/ids';
import { getBoardVersion } from '@/lib/services/order-board';

// GET /dashboard/<restaurant>/orders/version[?branch=<id>]: what the open orders board polls every
// few seconds ({version}). It runs with the signed-in user's session (proxy.ts keeps it fresh and
// sends signed-out requests to the login page); the database checks orders.read itself.

export const dynamic = 'force-dynamic';

function answer(body: Record<string, string>, status: number) {
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ restaurantId: string }> }) {
  const { restaurantId } = await params;
  const branch = request.nextUrl.searchParams.get('branch');
  if (!isUuid(restaurantId) || (branch !== null && !isUuid(branch))) return answer({ error: 'NOT_FOUND' }, 404);
  const result = await getBoardVersion(await createServerSupabase(), restaurantId, branch);
  if (!result.ok) {
    const forbidden = result.error.key === 'FORBIDDEN';
    if (!forbidden) console.error('orders_board_version failed', result.error.key);
    return answer({ error: result.error.key }, forbidden ? 403 : 500);
  }
  return answer({ version: result.data }, 200);
}
