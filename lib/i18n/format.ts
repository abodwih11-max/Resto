import { PLATFORM_TIME_ZONE, type Locale } from './config';

// Formatting conventions of the region: Levantine month names for Arabic (كانون الأول), Latin digits
// (as on menus and WhatsApp messages), day-month-year order in English.
const FORMAT_LOCALE: Record<Locale, string> = {
  ar: 'ar-PS-u-nu-latn',
  he: 'he-IL',
  en: 'en-GB',
};

export function formatLocale(locale: Locale): string {
  return FORMAT_LOCALE[locale];
}

/**
 * Wraps a left-to-right value (link, email, phone) that is inserted into a sentence, so an Arabic
 * or Hebrew sentence does not reorder it ("127.0.0.1:3000/login" shown as "login/127.0.0.1:3000").
 */
export function isolateLtr(value: string): string {
  return `⁦${value}⁩`;
}

/** A calendar date stored as YYYY-MM-DD (no time zone shift). */
export function formatDay(value: string | null | undefined, locale: Locale): string {
  if (!value) return '';
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(FORMAT_LOCALE[locale], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

/** A moment in time, shown in the platform's time zone. */
/** A month ("2026-12") as "December 2026" in the interface language. */
export function formatMonth(month: string, locale: Locale): string {
  const date = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return month;
  return new Intl.DateTimeFormat(formatLocale(locale), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

export function formatDateTime(value: string | Date | null | undefined, locale: Locale, timeZone = PLATFORM_TIME_ZONE): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(date);
}

export function formatMoney(amount: number | string | null | undefined, currency: string, locale: Locale): string {
  const value = typeof amount === 'string' ? Number(amount) : (amount ?? 0);
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], {
    style: 'currency',
    currency,
    // "₪" and "$", not "ILS" or "US$" (which also reorders badly inside Arabic text)
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatNumber(value: number | string, locale: Locale, maximumFractionDigits = 2): string {
  return new Intl.NumberFormat(FORMAT_LOCALE[locale], { maximumFractionDigits }).format(Number(value));
}

/** The currency's sign as written on prices ("₪" for ILS), for form labels. */
export function currencySymbol(currency: string, locale: Locale): string {
  const part = new Intl.NumberFormat(FORMAT_LOCALE[locale], { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
    .formatToParts(0)
    .find((p) => p.type === 'currency');
  return part?.value ?? currency;
}

function dayIn(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(date);
}

/** A time of day ("21:05") in the given time zone, with the date when it is not today there. */
export function formatClock(value: string | Date, locale: Locale, timeZone = PLATFORM_TIME_ZONE, now = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const today = dayIn(date, timeZone) === dayIn(now, timeZone);
  return new Intl.DateTimeFormat(FORMAT_LOCALE[locale], {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
    ...(today ? {} : { day: 'numeric', month: 'short' }),
  }).format(date);
}
