// Shared by forms in the browser and Server Actions: localized texts, prices and whole numbers as
// people type them on a phone (Arabic digits, a comma for decimals, a shekel sign).
import { locales, type Locale, type LocalizedText } from '@/lib/i18n/config';
import { latinDigits } from './common';
import { suggestSlug } from './slug';

/** One input per language, as the forms hold them. */
export type LocalizedInput = Partial<Record<Locale, string>>;

export function emptyLocalized(): Record<Locale, string> {
  return { ar: '', he: '', en: '' };
}

/** Trimmed, non-empty texts for the supported languages only (the database stores this shape). */
export function cleanLocalized(input: unknown): LocalizedText {
  const out: LocalizedText = {};
  if (!input || typeof input !== 'object') return out;
  for (const locale of locales) {
    const value = (input as Record<string, unknown>)[locale];
    if (typeof value === 'string' && value.trim()) out[locale] = value.trim();
  }
  return out;
}

/** Form inputs named `${prefix}_ar`, `${prefix}_he`, `${prefix}_en`. */
export function localizedFromForm(formData: FormData, prefix: string): LocalizedText {
  const raw: Record<string, string> = {};
  for (const locale of locales) {
    const value = formData.get(`${prefix}_${locale}`);
    if (typeof value === 'string') raw[locale] = value;
  }
  return cleanLocalized(raw);
}

/** The text in every language, as editable strings (missing ones empty). */
export function toLocalizedInput(text: LocalizedText | null | undefined): Record<Locale, string> {
  return { ar: text?.ar ?? '', he: text?.he ?? '', en: text?.en ?? '' };
}

const MAX_PRICE = 99999.99;

function normalizeNumberText(value: string): string {
  // spaces anywhere, a shekel sign only before or after the number, Arabic thousands separators
  let text = latinDigits(value).replace(/[\s\u00a0]/g, '').replace(/^\u20aa|\u20aa$/g, '').replace(/\u066c/g, '');
  // "1,200" is a thousands separator; "25,5" is a decimal comma
  text = /^\d{1,2},\d{3}$/.test(text) ? text.replace(',', '') : text.replace(/[,\u066b]/g, '.');
  return text;
}

/**
 * A price as typed ("25", "25.5", "٢٥٫٥", "25,50", "₪ 25"): 0 to 99999.99 with at most two
 * decimals, else null.
 */
export function parsePrice(value: unknown): number | null {
  if (typeof value === 'number') {
    const cents = value * 100;
    return Number.isFinite(value) && value >= 0 && value <= MAX_PRICE && Math.abs(Math.round(cents) - cents) < 1e-6
      ? value
      : null;
  }
  if (typeof value !== 'string') return null;
  const text = normalizeNumberText(value);
  if (!/^\d{1,5}(\.\d{1,2})?$/.test(text)) return null;
  const price = Number(text);
  return price <= MAX_PRICE ? price : null;
}

/**
 * What the database receives for a price field: the number when the text is a price, otherwise
 * the text itself, so the database reports INVALID_PRICE on the right field.
 */
export function priceForDb(value: string): number | string {
  return parsePrice(value) ?? value;
}

/** A whole number as typed (Arabic digits allowed), else null. */
export function parseWholeNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = normalizeNumberText(value);
  return /^\d{1,6}$/.test(text) ? Number(text) : null;
}

/** Price text for an input ("25", "32.5"), from a stored number. */
export function priceText(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

// Arabic and Hebrew letters written with Latin letters, only to suggest readable links
// ("شاورما" -> "shawrma"). The link never changes afterwards, so it need not be perfect.
const LATIN: Record<string, string> = {
  ا: 'a', أ: 'a', إ: 'i', آ: 'a', ء: '', ؤ: 'u', ئ: 'i', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h',
  خ: 'kh', د: 'd', ذ: 'th', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a',
  غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ة: 'a', و: 'w', ي: 'y', ى: 'a',
  پ: 'p', چ: 'ch', ڤ: 'v', گ: 'g',
  א: 'a', ב: 'b', ג: 'g', ד: 'd', ה: 'h', ו: 'v', ז: 'z', ח: 'ch', ט: 't', י: 'y', כ: 'k', ך: 'k',
  ל: 'l', מ: 'm', ם: 'm', נ: 'n', ן: 'n', ס: 's', ע: 'a', פ: 'p', ף: 'f', צ: 'ts', ץ: 'ts', ק: 'k',
  ר: 'r', ש: 'sh', ת: 't',
};

export function transliterate(value: string): string {
  return latinDigits(value)
    .replace(/[\u064B-\u065F\u0670\u0640\u0591-\u05C7]/g, '') // Arabic marks, tatweel, Hebrew points
    .replace(/[\u0600-\u06FF\u0590-\u05FF]/g, (ch) => LATIN[ch] ?? ' ');
}

/** A link name for a new section or product: from the English name, else the Arabic or Hebrew one. */
export function menuSlugSuggestion(name: LocalizedText): string {
  for (const candidate of [name.en, name.ar, name.he]) {
    const slug = candidate ? suggestSlug(transliterate(candidate)) : '';
    if (slug.length >= 2) return slug;
  }
  return '';
}
