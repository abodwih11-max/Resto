// Error keys shown to people. Each key has a sentence in messages/<locale>.json under "errors".
// Database functions raise these keys (SQLSTATE RV001/RB001/RO001 with the key as message), and
// the app adds its own for authentication. Anything unknown becomes UNEXPECTED.

export const ERROR_KEYS = [
  // generic
  'UNEXPECTED',
  'FORBIDDEN',
  'NOT_FOUND',
  'REQUIRED',
  'RATE_LIMITED',
  // authentication
  'INVALID_CREDENTIALS',
  'INVALID_EMAIL',
  'EMAIL_EXISTS',
  'WEAK_PASSWORD',
  'PASSWORDS_DO_NOT_MATCH',
  'INVALID_CODE',
  'LINK_INVALID',
  'SESSION_EXPIRED',
  'MFA_SETUP_FAILED',
  // restaurants and accounts (RV001 from the database)
  'INVALID_NAME',
  'INVALID_TEXT',
  'INVALID_SLUG',
  'RESERVED_SLUG',
  'SLUG_TAKEN',
  'INVALID_LOCALE',
  'INVALID_LOCALES',
  'INVALID_WHATSAPP',
  'INVALID_TIMEZONE',
  'INVALID_TEMPLATE',
  'INVALID_DISCOUNT',
  'PLAN_NOT_FOUND',
  'OWNER_NOT_FOUND',
  'OWNER_IS_ADMIN',
  'INVALID_USERNAME',
  'USERNAME_TAKEN',
  'INVALID_PHONE',
  'INVALID_OWNER_NAME',
  'INVALID_STATUS',
  'INVALID_NOTE',
  'INVALID_ACTION',
  'USER_NOT_FOUND',
  // subscriptions (RB001 / RS001)
  'REASON_REQUIRED',
  'INVALID_TRIAL_DAYS',
  'INVALID_TRANSITION',
  // billing (RB001 / RV001 from the billing functions)
  'SUBSCRIPTION_NOT_FOUND',
  'SUBSCRIPTION_CANCELLED',
  'YEARLY_PRICE_MISSING',
  'ONE_DISCOUNT_ONLY',
  'PLAN_CODE_TAKEN',
  'INVOICE_EXISTS',
  'INVOICE_NOT_PAYABLE',
  'INVOICE_NOT_VOIDABLE',
  'INVOICE_HAS_PAYMENTS',
  'ITEMS_REQUIRED',
  'INVALID_AMOUNTS',
  'INVALID_AMOUNT',
  'INVALID_METHOD',
  'OVERPAYMENT',
  'INVALID_PROOF',
  'PAYMENT_NOT_REVERSIBLE',
  'INVALID_DOCUMENT_NUMBER',
  'DOCUMENT_NUMBER_TAKEN',
  'INVALID_ALLOCATION_NUMBER',
  // support requests (RV001)
  'INVALID_SUBJECT',
  'TOO_MANY_OPEN_TICKETS',
  // the restaurant's dashboard (RV001 from the database, RO001 for pausing orders)
  'DEFAULT_TEXT_REQUIRED',
  'TEXT_TOO_LONG',
  'INVALID_PRICE',
  'INVALID_NUMBER',
  'CATEGORY_NOT_FOUND',
  'CATEGORY_NOT_EMPTY',
  'ADDON_GROUP_NOT_FOUND',
  'ADDONS_REQUIRED',
  'INVALID_SELECTION',
  'TOO_MANY_ITEMS',
  'INVALID_IMAGE',
  'TOO_MANY_IMAGES',
  'IMAGE_TOO_LARGE',
  'UPLOAD_FAILED',
  'INVALID_COLOR',
  'INVALID_OPTION',
  'ORDER_TYPE_REQUIRED',
  'INVALID_HOURS',
  'HOURS_OVERLAP',
  'TOO_MANY_SHIFTS',
  'INVALID_DATE',
  'INVALID_PERIOD',
  'PERIOD_IN_PAST',
  'PAUSE_TOO_LONG',
  // the orders board (RO002 / RO003 from set_order_status)
  'ORDER_TRANSITION_NOT_ALLOWED',
  'STALE_STATUS',
] as const;

export type ErrorKey = (typeof ERROR_KEYS)[number];

export function isErrorKey(value: unknown): value is ErrorKey {
  return typeof value === 'string' && (ERROR_KEYS as readonly string[]).includes(value);
}

export function toErrorKey(value: unknown): ErrorKey {
  return isErrorKey(value) ? value : 'UNEXPECTED';
}

/** Field-level problems keyed by the form field name. */
export type FieldErrors = Partial<Record<string, ErrorKey>>;

export type AppError = { key: ErrorKey; fields?: FieldErrors };

/** The error object PostgREST returns through supabase-js. */
export type DbError = { code?: string | null; message?: string | null; details?: string | null; hint?: string | null };

function parseDetail(details: string | null | undefined): Record<string, unknown> {
  if (!details) return {};
  try {
    const parsed: unknown = JSON.parse(details);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// Unique constraints that can be hit by a race between the validation and the insert.
const UNIQUE_CONSTRAINTS: Record<string, { field: string; key: ErrorKey }> = {
  restaurants_slug_key: { field: 'slug', key: 'SLUG_TAKEN' },
  profiles_username_key: { field: 'owner_username', key: 'USERNAME_TAKEN' },
};

/** Turns a database error into something the interface can explain. */
export function fromDbError(error: DbError | null | undefined): AppError {
  if (!error) return { key: 'UNEXPECTED' };
  const code = error.code ?? '';
  const message = error.message ?? '';

  if (code === 'RV001' || code === 'RB001' || code === 'RO001') {
    const detail = parseDetail(error.details);
    const fields: FieldErrors = {};
    const list = Array.isArray(detail.errors) ? detail.errors : [];
    for (const item of list) {
      if (item && typeof item === 'object') {
        const { field, key } = item as { field?: unknown; key?: unknown };
        if (typeof field === 'string' && !fields[field]) fields[field] = toErrorKey(key);
      }
    }
    if (typeof detail.field === 'string' && !fields[detail.field]) fields[detail.field] = toErrorKey(message);
    return Object.keys(fields).length > 0 ? { key: toErrorKey(message), fields } : { key: toErrorKey(message) };
  }
  if (code === 'RS001') return { key: 'INVALID_TRANSITION' };
  // another person moved the order first (RO003), or the step does not follow its status (RO002)
  if (code === 'RO003') return { key: 'STALE_STATUS' };
  if (code === 'RO002') return { key: 'ORDER_TRANSITION_NOT_ALLOWED' };
  if (code === '42501') return { key: 'FORBIDDEN' };
  if (code === '23505') {
    for (const [constraint, mapped] of Object.entries(UNIQUE_CONSTRAINTS)) {
      if (message.includes(constraint)) return { key: mapped.key, fields: { [mapped.field]: mapped.key } };
    }
  }
  return { key: 'UNEXPECTED' };
}

/** Result of a service call: data, or an explainable error. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: AppError };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const fail = (key: ErrorKey, fields?: FieldErrors): Result<never> => ({ ok: false, error: fields ? { key, fields } : { key } });

// ---------------------------------------------------------------------------------------------
// Ordering on the restaurant page. Visitors get their own sentences (messages "storefront.errors"):
// the same key can mean something else to a restaurant owner (INVALID_NAME is the customer's
// name here). place_order raises most of them (RO001); the server adds the rest.

export const ORDER_ERROR_KEYS = [
  'UNEXPECTED',
  'NETWORK',
  'RATE_LIMITED',
  'INVALID_REQUEST',
  'INVALID_ORDER_TYPE',
  'INVALID_NAME',
  'INVALID_PHONE',
  'NOTES_TOO_LONG',
  'EMPTY_CART',
  'TOO_MANY_ITEMS',
  'RESTAURANT_UNAVAILABLE',
  'ORDERING_BLOCKED',
  'TOO_MANY_OPEN_ORDERS',
  'BRANCH_NOT_FOUND',
  'ORDERS_PAUSED',
  'BRANCH_CLOSED',
  'DELIVERY_UNAVAILABLE',
  'ZONE_REQUIRED',
  'ZONE_NOT_SERVED',
  'ADDRESS_REQUIRED',
  'INVALID_PAYMENT_METHOD',
  'PICKUP_UNAVAILABLE',
  'INVALID_QUANTITY',
  'ITEM_UNAVAILABLE',
  'VARIANT_REQUIRED',
  'INVALID_VARIANT',
  'INVALID_OPTIONS',
  'NOTE_TOO_LONG',
  'BELOW_MINIMUM',
] as const;

export type OrderErrorKey = (typeof ORDER_ERROR_KEYS)[number];

export function isOrderErrorKey(value: unknown): value is OrderErrorKey {
  return typeof value === 'string' && (ORDER_ERROR_KEYS as readonly string[]).includes(value);
}

/** Checkout fields that can be wrong on their own (shown next to the field). */
export type CheckoutField = 'customer_name' | 'customer_phone' | 'zone_id' | 'address' | 'notes';

export type OrderError = {
  key: OrderErrorKey;
  /** place_order's detail: the cart line (1-based), the minimum and subtotal, the pause end */
  detail?: { line?: number; minimum?: number; subtotal?: number; until?: string };
  fields?: Partial<Record<CheckoutField, OrderErrorKey>>;
};

/** Turns a place_order error into something the restaurant page can explain. */
export function orderErrorFromDb(error: DbError | null | undefined): OrderError {
  if (!error || error.code !== 'RO001') return { key: 'UNEXPECTED' };
  const key: OrderErrorKey = isOrderErrorKey(error.message) ? error.message : 'UNEXPECTED';
  const raw = parseDetail(error.details);
  const detail: NonNullable<OrderError['detail']> = {};
  if (typeof raw.line === 'number') detail.line = raw.line;
  if (typeof raw.minimum === 'number' || typeof raw.minimum === 'string') detail.minimum = Number(raw.minimum);
  if (typeof raw.subtotal === 'number' || typeof raw.subtotal === 'string') detail.subtotal = Number(raw.subtotal);
  if (typeof raw.until === 'string') detail.until = raw.until;
  const field: CheckoutField | undefined = (
    { INVALID_NAME: 'customer_name', INVALID_PHONE: 'customer_phone', ZONE_NOT_SERVED: 'zone_id',
      ADDRESS_REQUIRED: 'address', NOTES_TOO_LONG: 'notes' } as Partial<Record<OrderErrorKey, CheckoutField>>
  )[key];
  return {
    key,
    ...(Object.keys(detail).length > 0 ? { detail } : {}),
    ...(field ? { fields: { [field]: key } } : {}),
  };
}
