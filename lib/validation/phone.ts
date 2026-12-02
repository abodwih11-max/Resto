import { latinDigits } from './common';

const E164 = /^\+[1-9][0-9]{7,14}$/;

/**
 * Normalizes a phone number to the international E.164 form the database stores (+972521234567).
 * Accepts spaces, dashes, dots, parentheses, a leading 00 and Arabic-Indic digits. Returns null
 * when the number is not international: we never guess between +972 and +970.
 */
export function normalizePhone(input: string): string | null {
  let value = latinDigits(input).replace(/[\s\-().‎‏‪-‮]/g, '');
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  return E164.test(value) ? value : null;
}

/** wa.me wants the international number without "+", spaces or leading zeros. */
export function whatsappLinkNumber(e164: string): string {
  return e164.replace(/^\+/, '');
}
