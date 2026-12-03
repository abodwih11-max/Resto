// The order request as POST /api/v1/orders receives it (from the restaurant page today, from the
// phone app later). The shape is checked here; the meaning (prices, availability, minimums) is
// checked by place_order in the database.
import { z } from 'zod';
import type { CheckoutField, OrderErrorKey } from '@/lib/errors';
import { locales } from '@/lib/i18n/config';
import { cleanText, type OrderRequest } from '@/lib/orders/checkout';
import { MAX_ORDER_NOTES } from '@/lib/storefront/cart';
import { normalizePhone } from '@/lib/validation/phone';

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

// Generous size limits: they only stop junk. The real limits (quantity 1..20, 50 lines, note 200)
// are place_order's, so the customer gets its precise explanation.
const schema = z.object({
  client_request_id: id,
  restaurant_slug: z.string().min(1).max(60),
  branch_id: id,
  locale: z.enum(locales),
  type: z.enum(['delivery', 'pickup']),
  zone_id: id.nullable().optional(),
  customer_name: z.string().max(200),
  customer_phone: z.string().max(40),
  address: z.string().max(1000).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  items: z
    .array(
      z.object({
        product_id: id,
        variant_id: id.nullable().optional(),
        quantity: z.number().int().min(-1000).max(1000),
        addon_ids: z.array(id).max(30).optional(),
        note: z.string().max(1000).nullable().optional(),
      }),
    )
    .max(60),
  website: z.string().max(500).optional(),
});

export function parseOrderRequest(body: unknown): OrderRequest | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) return null;
  const data = parsed.data;
  return {
    ...data,
    restaurant_slug: data.restaurant_slug.toLowerCase(),
    zone_id: data.zone_id ?? null,
    address: data.address ?? null,
    notes: data.notes ?? null,
    items: data.items.map((item) => ({
      product_id: item.product_id,
      variant_id: item.variant_id ?? null,
      quantity: item.quantity,
      addon_ids: item.addon_ids ?? [],
      note: item.note ?? null,
    })),
  };
}

/** Problems the customer can fix in the form, found before the database is asked. */
export function requestProblems(request: OrderRequest): { key: OrderErrorKey; fields?: Partial<Record<CheckoutField, OrderErrorKey>> } | null {
  if (request.items.length === 0) return { key: 'EMPTY_CART' };
  const fields: Partial<Record<CheckoutField, OrderErrorKey>> = {};
  const name = cleanText(request.customer_name);
  if (name.length < 2 || name.length > 60) fields.customer_name = 'INVALID_NAME';
  if (!normalizePhone(request.customer_phone)) fields.customer_phone = 'INVALID_PHONE';
  if (request.type === 'delivery') {
    if (!request.zone_id) fields.zone_id = 'ZONE_REQUIRED';
    const address = cleanText(request.address ?? '');
    if (address.length < 3 || address.length > 300) fields.address = 'ADDRESS_REQUIRED';
  }
  if (cleanText(request.notes ?? '').length > MAX_ORDER_NOTES) fields.notes = 'NOTES_TOO_LONG';
  const first = Object.values(fields)[0];
  return first ? { key: first, fields } : null;
}

/** The argument of place_order: cleaned texts, the payment that goes with the order type. */
export function placeOrderArgument(request: OrderRequest, abuse: { ipHash: string; uaHash: string | null }) {
  const delivery = request.type === 'delivery';
  return {
    client_request_id: request.client_request_id,
    restaurant_slug: request.restaurant_slug,
    branch_id: request.branch_id,
    locale: request.locale,
    type: request.type,
    zone_id: delivery ? request.zone_id : null,
    customer_name: cleanText(request.customer_name),
    customer_phone: normalizePhone(request.customer_phone) ?? request.customer_phone,
    address: delivery ? cleanText(request.address ?? '') || null : null,
    notes: cleanText(request.notes ?? '') || null,
    // cash only in the first version; online payment comes with phase 3
    payment_method: delivery ? 'cash_on_delivery' : 'cash_at_pickup',
    ip_hash: abuse.ipHash,
    ua_hash: abuse.uaHash,
    items: request.items.map((item) => ({
      product_id: item.product_id,
      variant_id: item.variant_id,
      quantity: item.quantity,
      addon_ids: item.addon_ids,
      note: item.note === null ? null : cleanText(item.note) || null,
    })),
  };
}
