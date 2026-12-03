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
