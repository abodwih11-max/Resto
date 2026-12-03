import { NextResponse, type NextRequest } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { createServiceSupabase } from '@/lib/db/server';
import type { OrderResponse } from '@/lib/orders/checkout';
import { parseOrderRequest } from '@/lib/orders/request';
import { buildOrderMessage, whatsappUrl } from '@/lib/orders/whatsapp';
import { placeOrder } from '@/lib/services/orders';
import { allowAttempt } from '@/lib/services/rate-limit';
import { clientIp, hashValue } from '@/lib/security';
import { countryCodeOf } from '@/lib/validation/phone';

// POST /api/v1/orders: places an order from a restaurant page (and later from the phone app).
// Body: OrderRequest (lib/orders/checkout.ts), ids and quantities only. Answer: OrderResponse,
// with the order number, the confirmation link's token and the ready-made WhatsApp message.

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 32 * 1024;

function answer(body: OrderResponse, status: number) {
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  // JSON only: a page on another site cannot send JSON here without CORS, which this route never
  // grants; and when the browser says where the request comes from, it must be this site.
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return answer({ ok: false, error: 'INVALID_REQUEST' }, 415);
  }
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (origin && origin !== 'null' && host && safeHost(origin) !== host) {
    return answer({ ok: false, error: 'INVALID_REQUEST' }, 403);
  }

  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return answer({ ok: false, error: 'TOO_MANY_ITEMS' }, 413);
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return answer({ ok: false, error: 'TOO_MANY_ITEMS' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return answer({ ok: false, error: 'INVALID_REQUEST' }, 400);
  }
  const order = parseOrderRequest(body);
  if (!order) return answer({ ok: false, error: 'INVALID_REQUEST' }, 400);

  const attempt = await placeOrder(
    { db: createServiceSupabase(), allow: allowAttempt, hash: hashValue },
    order,
    { ip: await clientIp(), userAgent: request.headers.get('user-agent') },
  );
  if (!attempt.ok) {
    const { key, detail, fields } = attempt.error;
    return answer({ ok: false, error: key, ...(detail ? { detail } : {}), ...(fields ? { fields } : {}) }, attempt.status);
  }

  const receipt = attempt.receipt;
  const t = await getTranslations({ locale: receipt.locale, namespace: 'storefront.whatsapp' });
  const text = buildOrderMessage(receipt, (key, values) => t(key as Parameters<typeof t>[0], values), {
    phoneCountry: countryCodeOf(receipt.branch.whatsapp_e164),
  });
  return answer(
    {
      ok: true,
      order: {
        order_no: receipt.order_no,
        token: receipt.public_token,
        total: Number(receipt.total),
        currency: receipt.currency,
        is_demo: receipt.is_demo,
        locale: receipt.locale,
      },
      // a demonstration order is shown, never sent to the restaurant's number
      whatsapp: { text, url: receipt.is_demo ? null : whatsappUrl(receipt.branch.whatsapp_e164, text) },
    },
    201,
  );
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}
