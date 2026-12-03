import type { z } from 'zod';
import { fail, ok, toErrorKey, type FieldErrors, type Result } from '@/lib/errors';

/**
 * Validates form input with a Zod schema whose messages are error keys (see lib/errors.ts).
 * The first problem of each field is kept, keyed by the field name.
 */
export function parseInput<T extends z.ZodType>(schema: T, raw: unknown): Result<z.output<T>> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return ok(parsed.data);
  const fields: FieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? 'form');
    if (!fields[field]) fields[field] = toErrorKey(issue.message);
  }
  return fail(Object.values(fields)[0] ?? 'UNEXPECTED', fields);
}

const ARABIC_INDIC = /[٠-٩]/g;
const EXTENDED_ARABIC_INDIC = /[۰-۹]/g;

/** Converts Arabic-Indic digits (٠١٢ / ۰۱۲) typed on Arabic keyboards to 0-9. */
export function latinDigits(value: string): string {
  return value
    .replace(ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXTENDED_ARABIC_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0));
}
