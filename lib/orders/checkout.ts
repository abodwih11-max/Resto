// The checkout form: field rules shared by the browser (instant hints) and the server (which
// checks again before place_order, which checks a third time). Safe in the browser.
import type { CheckoutField, OrderErrorKey } from '@/lib/errors';
import type { Locale } from '@/lib/i18n/config';
import type { CartLine, OrderType } from '@/lib/storefront/cart';
import { MAX_ORDER_NOTES } from '@/lib/storefront/cart';
import { normalizeCustomerPhone } from '@/lib/validation/phone';

export type CheckoutInput = {
  type: OrderType;
  zoneId: string | null;
  name: string;
  phone: string;
  phoneCountry: string;
  address: string;
  notes: string;
};

/** One line, single spaces: what people type is written into a WhatsApp message line by line. */
export function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function checkoutProblems(input: CheckoutInput): Partial<Record<CheckoutField, OrderErrorKey>> {
  const problems: Partial<Record<CheckoutField, OrderErrorKey>> = {};
  const name = cleanText(input.name);
  if (name.length < 2 || name.length > 60) problems.customer_name = 'INVALID_NAME';
  if (!normalizeCustomerPhone(input.phone, input.phoneCountry)) problems.customer_phone = 'INVALID_PHONE';
  if (input.type === 'delivery') {
    if (!input.zoneId) problems.zone_id = 'ZONE_REQUIRED';
    const address = cleanText(input.address);
    if (address.length < 3 || address.length > 300) problems.address = 'ADDRESS_REQUIRED';
  }
  if (cleanText(input.notes).length > MAX_ORDER_NOTES) problems.notes = 'NOTES_TOO_LONG';
  return problems;
}

/** What the browser sends to POST /api/v1/orders: ids and quantities, never prices. */
export type OrderRequest = {
  client_request_id: string;
  restaurant_slug: string;
  branch_id: string;
  locale: Locale;
  type: OrderType;
  zone_id: string | null;
  customer_name: string;
  /** E.164; the server accepts spaces, dashes and a 00 prefix too */
  customer_phone: string;
  address: string | null;
  notes: string | null;
  items: { product_id: string; variant_id: string | null; quantity: number; addon_ids: string[]; note: string | null }[];
  /** left empty by people; filled by form-filling robots (honeypot) */
  website?: string;
};

export function orderRequest(args: {
  requestId: string;
  restaurantSlug: string;
  branchId: string;
  locale: Locale;
  input: CheckoutInput;
  lines: readonly CartLine[];
  website: string;
}): OrderRequest {
  const { input } = args;
  const delivery = input.type === 'delivery';
  return {
    client_request_id: args.requestId,
    restaurant_slug: args.restaurantSlug,
    branch_id: args.branchId,
    locale: args.locale,
    type: input.type,
    zone_id: delivery ? input.zoneId : null,
    customer_name: cleanText(input.name),
    customer_phone: normalizeCustomerPhone(input.phone, input.phoneCountry) ?? cleanText(input.phone),
    address: delivery ? cleanText(input.address) || null : null,
    notes: cleanText(input.notes) || null,
    items: args.lines.map((line) => ({
      product_id: line.productId,
      variant_id: line.variantId,
      quantity: line.quantity,
      addon_ids: line.addonIds,
      note: cleanText(line.note) || null,
    })),
    website: args.website,
  };
}

/** What POST /api/v1/orders answers. */
export type OrderResponse =
  | {
      ok: true;
      order: { order_no: number; token: string; total: number; currency: string; is_demo: boolean; locale: Locale };
      /** the ready-made WhatsApp message; url is null for a demonstration (nothing is sent) */
      whatsapp: { text: string; url: string | null };
    }
  | {
      ok: false;
      error: OrderErrorKey;
      detail?: { line?: number; minimum?: number; subtotal?: number; until?: string };
      fields?: Partial<Record<CheckoutField, OrderErrorKey>>;
    };
