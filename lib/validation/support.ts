import { fail, ok, type FieldErrors, type Result } from '@/lib/errors';

/** A help request as typed: a subject of 3 to 150 characters and a message of up to 5000. */
export function validateTicket(raw: Record<string, unknown>): Result<{ subject: string; body: string }> {
  const subject = typeof raw.subject === 'string' ? raw.subject.trim() : '';
  const body = typeof raw.body === 'string' ? raw.body.trim() : '';
  const fields: FieldErrors = {};
  if (subject.length < 3 || subject.length > 150) fields.subject = 'INVALID_SUBJECT';
  if (!body) fields.body = 'REQUIRED';
  else if (body.length > 5000) fields.body = 'TEXT_TOO_LONG';
  const first = Object.values(fields)[0];
  return first ? fail(first, fields) : ok({ subject, body });
}
