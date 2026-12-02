import type { ErrorKey } from '@/lib/errors';

export const PASSWORD_MIN_LENGTH = 10;
// Supabase Auth hashes passwords with bcrypt, which ignores everything after 72 bytes.
export const PASSWORD_MAX_BYTES = 72;

/** null when the password is acceptable, otherwise WEAK_PASSWORD. */
export function passwordProblem(password: string): ErrorKey | null {
  const bytes = new TextEncoder().encode(password).length;
  if (password.length < PASSWORD_MIN_LENGTH || bytes > PASSWORD_MAX_BYTES) return 'WEAK_PASSWORD';
  if (!/\p{L}/u.test(password) || !/[0-9]/.test(password)) return 'WEAK_PASSWORD';
  return null;
}

// No look-alike characters (0/O, 1/l/I): the admin may read the password to the owner by phone.
const LETTERS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';

function randomIndex(max: number): number {
  const buffer = new Uint32Array(1);
  // rejection sampling keeps every character equally likely
  const limit = Math.floor(0x100000000 / max) * max;
  do {
    crypto.getRandomValues(buffer);
  } while ((buffer[0] ?? 0) >= limit);
  return (buffer[0] ?? 0) % max;
}

/** A random 14-character password in groups (e.g. "kT7m-Qx3r-Bn9w"), always letters + digits. */
export function generatePassword(): string {
  const alphabet = LETTERS + DIGITS;
  for (;;) {
    const chars = Array.from({ length: 12 }, () => alphabet[randomIndex(alphabet.length)]);
    const candidate = `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`;
    if (passwordProblem(candidate) === null) return candidate;
  }
}
