import 'server-only';

import type { Locale } from '@/lib/i18n/config';
import { fail, ok, type ErrorKey, type Result } from '@/lib/errors';
import { createServiceSupabase } from '@/lib/db/server';

// Adapter around the Supabase Auth admin API (secret key). Services depend on this interface, so
// the provider can change, and tests can use a fake, without touching business logic.

export type AuthAdmin = {
  createUser(input: { email: string; password: string; fullName: string; locale: Locale }): Promise<Result<{ userId: string }>>;
  deleteUser(userId: string): Promise<Result<null>>;
  setPassword(userId: string, password: string): Promise<Result<null>>;
};

type AuthErrorLike = { code?: string | undefined; status?: number | undefined; message?: string } | null | undefined;

/** Maps a Supabase Auth error to an error key the interface can explain. */
export function authErrorKey(error: AuthErrorLike): ErrorKey {
  const code = error?.code ?? '';
  if (code === 'email_exists' || code === 'user_already_exists' || code === 'identity_already_exists') return 'EMAIL_EXISTS';
  if (code === 'weak_password' || code === 'same_password') return 'WEAK_PASSWORD';
  if (code === 'email_address_invalid' || code === 'email_address_not_authorized') return 'INVALID_EMAIL';
  if (code === 'invalid_credentials' || code === 'email_not_confirmed' || code === 'user_banned') return 'INVALID_CREDENTIALS';
  if (code === 'mfa_verification_failed' || code === 'mfa_challenge_expired' || code === 'mfa_factor_not_found') return 'INVALID_CODE';
  if (code === 'otp_expired' || code === 'otp_disabled' || code === 'flow_state_expired' || code === 'flow_state_not_found') return 'LINK_INVALID';
  if (code === 'session_not_found' || code === 'session_expired' || code === 'bad_jwt' || code === 'no_authorization') return 'SESSION_EXPIRED';
  if (code.startsWith('over_') || error?.status === 429) return 'RATE_LIMITED';
  if (error?.status === 422 && /password/i.test(error.message ?? '')) return 'WEAK_PASSWORD';
  return 'UNEXPECTED';
}

export function supabaseAuthAdmin(): AuthAdmin {
  const client = createServiceSupabase();
  return {
    async createUser({ email, password, fullName, locale }) {
      const { data, error } = await client.auth.admin.createUser({
        email,
        password,
        // the admin vouches for the address; the owner signs in right away
        email_confirm: true,
        user_metadata: { full_name: fullName, locale },
      });
      if (error || !data.user) return fail(authErrorKey(error));
      return ok({ userId: data.user.id });
    },
    async deleteUser(userId) {
      const { error } = await client.auth.admin.deleteUser(userId);
      return error ? fail(authErrorKey(error)) : ok(null);
    },
    async setPassword(userId, password) {
      const { error } = await client.auth.admin.updateUserById(userId, { password });
      return error ? fail(authErrorKey(error)) : ok(null);
    },
  };
}
