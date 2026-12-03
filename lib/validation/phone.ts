import { latinDigits } from './common';

const E164 = /^\+[1-9][0-9]{7,14}$/;
// spaces, dashes, dots, brackets and invisible direction marks people paste along with numbers
const NOISE = /[\s\-().\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * Normalizes a phone number to the international E.164 form the database stores (+972521234567).
 * Accepts spaces, dashes, dots, parentheses, a leading 00 and Arabic-Indic digits. Returns null
 * when the number is not international: we never guess between +972 and +970.
 */
export function normalizePhone(input: string): string | null {
  let value = latinDigits(input).replace(NOISE, '');
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  return E164.test(value) ? value : null;
}

/** wa.me wants the international number without "+", spaces or leading zeros. */
export function whatsappLinkNumber(e164: string): string {
  return e164.replace(/^\+/, '');
}

/**
 * Country calling codes the customer's phone field offers (the restaurant's own first). The
 * platform starts with restaurants in Palestine and Israel, where customers carry +970 and +972
 * numbers side by side; any other number can be typed with its "+" or "00" prefix.
 */
export const CUSTOMER_PHONE_COUNTRIES = ['972', '970'] as const;

// Calling codes recognised at the start of a restaurant's number (longest match wins).
const KNOWN_CODES = ['970', '972', '962', '961', '963', '964', '965', '966', '968', '971', '973', '974', '20', '90', '1', '44', '49', '33', '39', '34', '7'];

/** "+970591234567" -> "970". Null when the code is not one we know. */
export function countryCodeOf(e164: string): string | null {
  if (!E164.test(e164)) return null;
  const digits = e164.slice(1);
  return [...KNOWN_CODES].sort((a, b) => b.length - a.length).find((code) => digits.startsWith(code)) ?? null;
}

/**
 * A customer's number as typed at checkout, in E.164. Local numbers ("059-123-4567", "0521234567")
 * take the chosen country code; "+..." and "00..." are international already. Null when it cannot
 * be a phone number.
 */
export function normalizeCustomerPhone(input: string, country: string): string | null {
  const value = latinDigits(input).replace(NOISE, '');
  if (!value) return null;
  if (value.startsWith('+') || value.startsWith('00')) return normalizePhone(value);
  if (!/^[0-9]+$/.test(value) || !/^[1-9][0-9]{0,2}$/.test(country)) return null;
  // the national form starts with the trunk prefix 0 (059..., 052...); some people type it without
  const national = value.startsWith('0') ? value.slice(1) : value;
  if (national.length < 7) return null;
  return normalizePhone(`+${country}${national}`);
}

/** How the number reads at home: +972521234567 -> 0521234567 when it carries `country`. */
export function nationalPhone(e164: string, country: string): string {
  return e164.startsWith(`+${country}`) ? `0${e164.slice(country.length + 1)}` : e164;
}
