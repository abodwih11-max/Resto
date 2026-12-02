'use server';

import type { ErrorKey } from '@/lib/errors';
import { requestPasswordReset } from '@/lib/services/auth';
import { formString } from '@/lib/utils';

export type ForgotState = { sent?: boolean; error?: ErrorKey; identifier?: string };

export async function forgotPasswordAction(_prev: ForgotState, formData: FormData): Promise<ForgotState> {
  const identifier = formString(formData, 'identifier');
  if (!identifier) return { error: 'REQUIRED' };
  if (identifier.length > 254) return { sent: true };
  const result = await requestPasswordReset(identifier);
  if (!result.ok) return { error: result.error.key, identifier };
  return { sent: true };
}
