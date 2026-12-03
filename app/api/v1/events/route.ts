import { NextResponse, type NextRequest } from 'next/server';
import { createServiceSupabase } from '@/lib/db/server';
import { clientIp, hashValue } from '@/lib/security';
import { parseEventBatch, recordVisitorEvents } from '@/lib/services/visitor-events';

// POST /api/v1/events: what visitors do on a restaurant page (lib/storefront/events.ts), for the
// restaurant's statistics. Browsers send it with sendBeacon, as text/plain JSON. Nothing personal
// is stored (see lib/services/visitor-events.ts); answers carry no data.

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 4 * 1024;

function answer(status: number) {
  return new NextResponse(null, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const type = request.headers.get('content-type')?.toLowerCase() ?? '';
  if (!type.startsWith('text/plain') && !type.startsWith('application/json')) return answer(415);
  // a page of another site may send text/plain here without asking: refuse what it sends
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin && origin !== 'null' && host && safeHost(origin) !== host) return answer(403);

  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return answer(413);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return answer(413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer(400);
  }
  const batch = parseEventBatch(body);
  if (!batch) return answer(400);

  const result = await recordVisitorEvents({ db: createServiceSupabase(), hash: hashValue }, batch, await clientIp());
  return answer(result === 'limited' ? 429 : result === 'failed' ? 500 : 204);
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}
