import 'server-only';

import { cookies } from 'next/headers';
import { destinationAfterSignIn } from '@/lib/auth/routing';
import { createPublicAuthClient, createServerSupabase, createServiceSupabase } from '@/lib/db/server';
import type { SessionContext } from '@/lib/db/types';
import { platformName, siteUrl } from '@/lib/env';
import { fail, ok, type Result } from '@/lib/errors';
import { LOCALE_COOKIE, type Locale } from '@/lib/i18n/config';
import { authErrorKey } from '@/lib/integrations/auth-admin';
import { clientIp } from '@/lib/security';
import { allowAttempt } from './rate-limit';

// Sign-in, sign-out, password reset and the admin's second factor. Sessions live in cookies
// managed by @supabase/ssr; these functions run in Server Actions and Route Handlers, where
// cookies can be written.

const YEAR_SECONDS = 60 * 60 * 24 * 365;

export async function rememberLocale(locale: Locale) {
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: '/',
    maxAge: YEAR_SECONDS,
    sameSite: 'lax',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
  });
}

/** Username -> email, server side only (visitors must not learn emails from usernames). */
async function resolveIdentifier(identifier: string): Promise<string | null> {
  const value = identifier.trim();
  if (value.includes('@')) return value.toLowerCase();
  const { data, error } = await createServiceSupabase().rpc('resolve_login_email', { p_identifier: value });
  if (error) {
    console.error('resolve_login_email failed', error.code, error.message);
    return null;
  }
  return typeof data === 'string' ? data : null;
}

export async function signIn(input: { identifier: string; password: string; next?: string | null }): Promise<Result<{ destination: string }>> {
  const ip = await clientIp();
  if (!(await allowAttempt('login_ip', ip)) || !(await allowAttempt('login_id', input.identifier))) {
    return fail('RATE_LIMITED');
  }

  // Unknown usernames get the same answer as a wrong password.
  const email = await resolveIdentifier(input.identifier);
  if (!email) return fail('INVALID_CREDENTIALS');

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: input.password });
  if (error || !data.session) {
    const key = authErrorKey(error);
    if (key === 'RATE_LIMITED') return fail('RATE_LIMITED');
    if (error?.status !== undefined && error.status >= 500) return fail('UNEXPECTED');
    return fail('INVALID_CREDENTIALS');
  }

  const context = await supabase.rpc('get_my_context');
  const ctx = context.data as SessionContext | null;
  if (context.error || !ctx) {
    console.error('get_my_context after sign-in failed', context.error?.code, context.error?.message);
    return fail('UNEXPECTED');
  }
  // the language chosen in the user's settings wins after signing in
  if (ctx.profile?.locale) await rememberLocale(ctx.profile.locale);
  return ok({ destination: destinationAfterSignIn(ctx, input.next) });
}

export async function signOut() {
  const supabase = await createServerSupabase();
  // this device only; other signed-in devices stay signed in
  await supabase.auth.signOut({ scope: 'local' });
}

/** Sends the reset link. Errors are returned to the admin screen, never to anonymous visitors. */
export async function sendPasswordResetEmail(email: string): Promise<Result<null>> {
  const { error } = await createPublicAuthClient().auth.resetPasswordForEmail(email, {
    redirectTo: `${siteUrl()}/reset-password`,
  });
  if (error) {
    console.error('resetPasswordForEmail failed', error.code, error.status);
    return fail(authErrorKey(error));
  }
  return ok(null);
}

/**
 * "Forgot password". The answer is the same whether or not the account exists, so the form cannot
 * be used to discover accounts.
 */
export async function requestPasswordReset(identifier: string): Promise<Result<null>> {
  const ip = await clientIp();
  if (!(await allowAttempt('reset_ip', ip)) || !(await allowAttempt('reset_id', identifier))) {
    return fail('RATE_LIMITED');
  }
  const email = await resolveIdentifier(identifier);
  if (email) await sendPasswordResetEmail(email);
  return ok(null);
}

/** Sets a new password for the signed-in user (after following a reset link). */
export async function updateOwnPassword(password: string): Promise<Result<null>> {
  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.updateUser({ password });
  return error ? fail(authErrorKey(error)) : ok(null);
}

export type MfaStatus = {
  /** a verified authenticator app, when the user has one */
  verifiedFactorId: string | null;
  currentLevel: 'aal1' | 'aal2' | null;
};

export async function getMfaStatus(): Promise<MfaStatus | null> {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return null;
  const level = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return {
    verifiedFactorId: data.totp[0]?.id ?? null,
    currentLevel: (level.data?.currentLevel as MfaStatus['currentLevel']) ?? null,
  };
}

export type TotpEnrollment = { factorId: string; qrCode: string; secret: string };

/** Starts setting up an authenticator app (first sign-in of an admin). */
export async function startTotpEnrollment(): Promise<Result<TotpEnrollment>> {
  const supabase = await createServerSupabase();
  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) return fail('SESSION_EXPIRED');
  if (factors.totp.length > 0) return fail('MFA_SETUP_FAILED');
  // an abandoned setup leaves an unverified factor behind; start clean
  for (const factor of factors.all) {
    if (factor.factor_type === 'totp' && factor.status !== 'verified') {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
  }
  const name = platformName();
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: name, issuer: name });
  if (error || !data || data.type !== 'totp') {
    console.error('mfa.enroll failed', error?.code, error?.message);
    return fail('MFA_SETUP_FAILED');
  }
  const svg = data.totp.qr_code.replace(/^data:image\/svg\+xml;utf-8,/, '');
  return ok({
    factorId: data.id,
    qrCode: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
    secret: data.totp.secret,
  });
}

/** Checks a 6-digit code; on success the session is upgraded to aal2 (cookies are rewritten). */
export async function verifyTotp(factorId: string, code: string): Promise<Result<null>> {
  const supabase = await createServerSupabase();
  const { data, error: userError } = await supabase.auth.getUser();
  if (userError || !data.user) return fail('SESSION_EXPIRED');
  if (!(await allowAttempt('mfa_user', data.user.id))) return fail('RATE_LIMITED');
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    const key = authErrorKey(error);
    return fail(key === 'RATE_LIMITED' || key === 'SESSION_EXPIRED' ? key : 'INVALID_CODE');
  }
  return ok(null);
}

/** Saves the interface language: cookie for this browser, profile for every device. */
export async function saveLocalePreference(locale: Locale, ctx: SessionContext | null) {
  await rememberLocale(locale);
  if (ctx) {
    const supabase = await createServerSupabase();
    const { error } = await supabase.from('profiles').update({ locale }).eq('id', ctx.user_id);
    if (error) console.error('saving profile locale failed', error.code, error.message);
  }
}
