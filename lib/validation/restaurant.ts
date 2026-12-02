import { z } from 'zod';
import { locales, type Locale, type LocalizedText } from '@/lib/i18n/config';
import { fail, ok, toErrorKey, type ErrorKey, type FieldErrors, type Result } from '@/lib/errors';
import { latinDigits } from './common';
import { passwordProblem } from './password';
import { normalizePhone } from './phone';

// The same rules the database enforces (private.is_slug, is_reserved_slug, profiles.username),
// checked here first so the form can point at the exact field. The database checks again.

export const TIMEZONES = ['Asia/Jerusalem', 'Asia/Hebron', 'Asia/Gaza'] as const;
export type TimeZone = (typeof TIMEZONES)[number];
export const TEMPLATES = ['modern', 'fast_food'] as const;
export type Template = (typeof TEMPLATES)[number];

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const USERNAME = /^[a-z0-9_.]{3,30}$/;

// Keep in step with private.is_reserved_slug in supabase/migrations/20261202170000_foundation.sql.
export const RESERVED_SLUGS = new Set([
  'admin', 'dashboard', 'api', 'auth', 'login', 'logout', 'signup', 'register', 'account', 'settings',
  'billing', 'help', 'support', 'pricing', 'terms', 'privacy', 'about', 'contact', 'www', 'app', 'static',
  'assets', 'images', 'mcp', 'order', 'orders', 'r', 'q', 'sitemap', 'robots', 'favicon', 'manifest',
  'health', 'status',
]);

export function slugProblem(slug: string): ErrorKey | null {
  if (slug.length < 3 || slug.length > 40 || !SLUG.test(slug)) return 'INVALID_SLUG';
  if (RESERVED_SLUGS.has(slug)) return 'RESERVED_SLUG';
  return null;
}

export { suggestSlug } from './slug';

export function usernameProblem(username: string): ErrorKey | null {
  return USERNAME.test(username) ? null : 'INVALID_USERNAME';
}

const emailSchema = z.email();

export function isEmail(value: string): boolean {
  return emailSchema.safeParse(value).success;
}

function isLocale(value: string): value is Locale {
  return (locales as readonly string[]).includes(value);
}

type Collector = {
  s: (name: string) => string;
  add: (field: string, key: ErrorKey) => void;
  errors: FieldErrors;
};

function collector(raw: Record<string, unknown>): Collector {
  const errors: FieldErrors = {};
  return {
    errors,
    s: (name) => (typeof raw[name] === 'string' ? (raw[name] as string).trim() : ''),
    add: (field, key) => {
      if (!errors[field]) errors[field] = key;
    },
  };
}

export type RestaurantBasics = {
  name: LocalizedText;
  slug: string;
  defaultLocale: Locale;
  enabledLocales: Locale[];
  whatsapp: string;
  timezone: TimeZone;
};

/** Names, link, languages and main-branch contact: shared by the create and edit forms. */
function readBasics(raw: Record<string, unknown>, { s, add }: Collector): RestaurantBasics {
  const defaultLocale = s('default_locale');
  if (!isLocale(defaultLocale)) add('default_locale', 'INVALID_LOCALE');
  const enabledRaw = Array.isArray(raw.enabled_locales) ? raw.enabled_locales.map(String) : [];
  const enabledLocales = locales.filter((l) => enabledRaw.includes(l));
  if (enabledLocales.length === 0 || enabledRaw.some((l) => !isLocale(l))) add('enabled_locales', 'INVALID_LOCALES');
  if (isLocale(defaultLocale) && !enabledLocales.includes(defaultLocale)) add('enabled_locales', 'INVALID_LOCALES');

  const name: LocalizedText = {};
  for (const locale of locales) {
    const value = s(`name_${locale}`);
    if (value.length > 100) add('name', 'INVALID_NAME');
    if (value) name[locale] = value;
  }
  // the name in the restaurant's main language is required; the others fall back to it
  if (!isLocale(defaultLocale) || !name[defaultLocale]) add('name', 'INVALID_NAME');

  const slug = s('slug').toLowerCase();
  const slugIssue = slugProblem(slug);
  if (slugIssue) add('slug', slugIssue);

  const whatsapp = normalizePhone(s('whatsapp_e164'));
  if (!whatsapp) add('whatsapp_e164', 'INVALID_WHATSAPP');

  const timezone = s('timezone');
  if (!(TIMEZONES as readonly string[]).includes(timezone)) add('timezone', 'INVALID_TIMEZONE');

  return {
    name,
    slug,
    defaultLocale: (isLocale(defaultLocale) ? defaultLocale : 'ar') as Locale,
    enabledLocales,
    whatsapp: whatsapp ?? '',
    timezone: timezone as TimeZone,
  };
}

export type NewOwner =
  | {
      mode: 'new';
      fullName: string;
      email: string;
      username: string | null;
      phone: string | null;
      password: string;
      locale: Locale;
    }
  | { mode: 'existing'; email: string };

export type NewRestaurantInput = RestaurantBasics & {
  template: Template;
  planCode: string;
  discountPercent: number | null;
  owner: NewOwner;
};

/** Checks the "new restaurant" form and reports every field problem at once. */
export function validateNewRestaurant(raw: Record<string, unknown>): Result<NewRestaurantInput> {
  const c = collector(raw);
  const { s, add, errors } = c;
  const basics = readBasics(raw, c);

  const template = s('template') || 'modern';
  if (!(TEMPLATES as readonly string[]).includes(template)) add('template', 'INVALID_TEMPLATE');

  const planCode = s('plan_code').toLowerCase();
  if (!planCode) add('plan_code', 'PLAN_NOT_FOUND');

  let discountPercent: number | null = null;
  const discountRaw = latinDigits(s('discount_percent')).replace(',', '.');
  if (discountRaw) {
    discountPercent = Number(discountRaw);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      add('discount_percent', 'INVALID_DISCOUNT');
    }
  }

  const ownerEmail = s('owner_email').toLowerCase();
  if (!isEmail(ownerEmail)) add('owner_email', 'INVALID_EMAIL');

  let owner: NewOwner;
  if (s('owner_mode') === 'existing') {
    owner = { mode: 'existing', email: ownerEmail };
  } else {
    const fullName = s('owner_name');
    if (fullName.length < 2) add('owner_name', 'REQUIRED');
    if (fullName.length > 100) add('owner_name', 'INVALID_OWNER_NAME');
    const username = s('owner_username').toLowerCase();
    if (username) {
      const issue = usernameProblem(username);
      if (issue) add('owner_username', issue);
    }
    const phoneRaw = s('owner_phone');
    const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
    if (phoneRaw && !phone) add('owner_phone', 'INVALID_PHONE');
    const password = typeof raw.owner_password === 'string' ? raw.owner_password : '';
    const passwordIssue = passwordProblem(password);
    if (passwordIssue) add('owner_password', passwordIssue);
    const ownerLocale = s('owner_locale');
    owner = {
      mode: 'new',
      fullName,
      email: ownerEmail,
      username: username || null,
      phone,
      password,
      locale: isLocale(ownerLocale) ? ownerLocale : basics.defaultLocale,
    };
  }

  if (Object.keys(errors).length > 0) return fail(toErrorKey(Object.values(errors)[0]), errors);
  return ok({ ...basics, template: template as Template, planCode, discountPercent, owner });
}

/** Checks the "edit restaurant" form (the admin's corrections after creation). */
export function validateRestaurantUpdate(raw: Record<string, unknown>): Result<RestaurantBasics> {
  const c = collector(raw);
  const basics = readBasics(raw, c);
  if (Object.keys(c.errors).length > 0) return fail(toErrorKey(Object.values(c.errors)[0]), c.errors);
  return ok(basics);
}

/** The body for admin_validate_new_restaurant / admin_create_restaurant. */
export function toDbPayload(input: NewRestaurantInput, ownerUserId?: string): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    slug: input.slug,
    name: input.name,
    default_locale: input.defaultLocale,
    enabled_locales: input.enabledLocales,
    template: input.template,
    whatsapp_e164: input.whatsapp,
    timezone: input.timezone,
    plan_code: input.planCode,
  };
  if (input.discountPercent !== null) payload.discount_percent = input.discountPercent;
  if (input.owner.mode === 'new') {
    payload.owner_name = input.owner.fullName;
    if (input.owner.username) payload.owner_username = input.owner.username;
    if (input.owner.phone) payload.owner_phone = input.owner.phone;
    payload.owner_locale = input.owner.locale;
  }
  if (ownerUserId) payload.owner_user_id = ownerUserId;
  return payload;
}

/** The body for admin_update_restaurant. */
export function toDbUpdate(input: RestaurantBasics): Record<string, unknown> {
  return {
    name: input.name,
    slug: input.slug,
    default_locale: input.defaultLocale,
    enabled_locales: input.enabledLocales,
    whatsapp_e164: input.whatsapp,
    timezone: input.timezone,
  };
}
