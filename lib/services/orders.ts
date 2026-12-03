import 'server-only';

import type { OrderReceipt } from '@/lib/db/types';
import { orderErrorFromDb, type OrderError } from '@/lib/errors';
import type { OrderRequest } from '@/lib/orders/checkout';
import { placeOrderArgument, requestProblems } from '@/lib/orders/request';
import type { RpcClient } from '@/lib/services/rpc';
import { normalizePhone } from '@/lib/validation/phone';

// Placing an order from the restaurant page (and later the phone app). The server's own checks run
// first (robot trap, form rules, attempt limits); then place_order, with the secret key because
// nobody else may call it, prices and saves the order (CLAUDE.md rules 4 and 7).

export type OrderAttempt =
  | { ok: true; receipt: OrderReceipt }
  | { ok: false; status: 400 | 422 | 429 | 500; error: OrderError };

export type PlaceOrderDeps = {
  /** service-role client: place_order is granted to service_role only */
  db: RpcClient;
  /** counts one attempt (lib/services/rate-limit.ts); false when over the limit */
  allow: (bucket: 'order_ip' | 'order_phone', value: string) => Promise<boolean>;
  /** keyed hash of personal values (lib/security.ts), so no raw address is stored */
  hash: (purpose: string, value: string) => string;
};

export type Visitor = { ip: string; userAgent: string | null };

export async function placeOrder(deps: PlaceOrderDeps, request: OrderRequest, visitor: Visitor): Promise<OrderAttempt> {
  // a field people never see: only form-filling robots put something in it
  if (request.website && request.website.trim() !== '') {
    return { ok: false, status: 400, error: { key: 'INVALID_REQUEST' } };
  }
  const problem = requestProblems(request);
  if (problem) return { ok: false, status: 422, error: problem };

  const phone = normalizePhone(request.customer_phone) ?? request.customer_phone;
  if (!(await deps.allow('order_ip', visitor.ip)) || !(await deps.allow('order_phone', phone))) {
    return { ok: false, status: 429, error: { key: 'RATE_LIMITED' } };
  }

  const argument = placeOrderArgument(request, {
    ipHash: deps.hash('order_ip', visitor.ip),
    uaHash: visitor.userAgent ? deps.hash('order_ua', visitor.userAgent) : null,
  });
  const { data, error } = await deps.db.rpc('place_order', { p: argument });
  if (error) {
    const mapped = orderErrorFromDb(error);
    if (mapped.key === 'UNEXPECTED') console.error('place_order failed', error.code, error.message);
    const status = mapped.key === 'RATE_LIMITED' || mapped.key === 'TOO_MANY_OPEN_ORDERS' ? 429 : mapped.key === 'UNEXPECTED' ? 500 : 422;
    return { ok: false, status, error: mapped };
  }
  return { ok: true, receipt: data as OrderReceipt };
}

const TOKEN = /^[0-9a-f]{32,64}$/;

/** The confirmation page's order (no personal details), or null for a wrong link. */
export async function getOrderConfirmation(db: RpcClient, token: string): Promise<OrderReceipt | null> {
  if (!TOKEN.test(token)) return null;
  const { data, error } = await db.rpc('get_order_confirmation', { p_token: token });
  if (error) throw new Error(`get_order_confirmation failed: ${error.code ?? ''} ${error.message ?? ''}`);
  return (data as OrderReceipt | null) ?? null;
}
