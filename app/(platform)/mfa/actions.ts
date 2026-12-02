'use server';

import { redirect } from 'next/navigation';
import { getSessionContext } from '@/lib/auth/context';
import type { ErrorKey } from '@/lib/errors';
import { startTotpEnrollment, verifyTotp, type TotpEnrollment } from '@/lib/services/auth';
import { formString, safeNextPath } from '@/lib/utils';
import { latinDigits } from '@/lib/validation/common';

/** After the second factor an admin may only continue to the admin area or the password page. */
function mfaNext(value: string): string {
  const next = safeNextPath(value, '/admin');
  return next === '/admin' || next.startsWith('/admin/') || next === '/reset-password' ? next : '/admin';
}

export type EnrollState = { enrollment?: TotpEnrollment; error?: ErrorKey };

export async function startEnrollmentAction(_prev: EnrollState): Promise<EnrollState> {
  const ctx = await getSessionContext();
  if (!ctx) return { error: 'SESSION_EXPIRED' };
  if (ctx.admin_role !== 'admin') return { error: 'FORBIDDEN' };
  const result = await startTotpEnrollment();
  return result.ok ? { enrollment: result.data } : { error: result.error.key };
}

export type VerifyState = { error?: ErrorKey };

export async function verifyMfaAction(_prev: VerifyState, formData: FormData): Promise<VerifyState> {
  const factorId = formString(formData, 'factor_id');
  const code = latinDigits(formString(formData, 'code')).replace(/\s/g, '');
  if (!/^[0-9a-f-]{36}$/i.test(factorId)) return { error: 'MFA_SETUP_FAILED' };
  if (!/^[0-9]{6}$/.test(code)) return { error: 'INVALID_CODE' };

  const result = await verifyTotp(factorId, code);
  if (!result.ok) return { error: result.error.key };
  redirect(mfaNext(formString(formData, 'next')));
}
