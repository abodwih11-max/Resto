'use server';

import { redirect } from 'next/navigation';
import { getSessionContext, homePathFor } from '@/lib/auth/context';
import type { ErrorKey } from '@/lib/errors';
import { updateOwnPassword } from '@/lib/services/auth';
import { formRaw } from '@/lib/utils';
import { passwordProblem } from '@/lib/validation/password';

export type ResetState = { error?: ErrorKey; field?: 'password' | 'confirm' };

export async function resetPasswordAction(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const password = formRaw(formData, 'password');
  const confirm = formRaw(formData, 'confirm');
  const problem = passwordProblem(password);
  if (problem) return { error: problem, field: 'password' };
  if (password !== confirm) return { error: 'PASSWORDS_DO_NOT_MATCH', field: 'confirm' };

  const ctx = await getSessionContext();
  if (!ctx) return { error: 'SESSION_EXPIRED' };
  // an admin account changes its password only after the second factor
  if (ctx.admin_role === 'admin' && ctx.aal !== 'aal2') return { error: 'FORBIDDEN' };

  const result = await updateOwnPassword(password);
  if (!result.ok) return { error: result.error.key, field: result.error.key === 'WEAK_PASSWORD' ? 'password' : undefined };
  redirect(`${homePathFor(ctx)}?notice=password-updated`);
}
