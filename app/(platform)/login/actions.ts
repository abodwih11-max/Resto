'use server';

import { redirect } from 'next/navigation';
import type { ErrorKey } from '@/lib/errors';
import { signIn } from '@/lib/services/auth';
import { formRaw, formString } from '@/lib/utils';

export type LoginState = { error?: ErrorKey; identifier?: string };

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const identifier = formString(formData, 'identifier');
  const password = formRaw(formData, 'password');
  if (!identifier || !password) return { error: 'REQUIRED', identifier };
  if (identifier.length > 254 || password.length > 256) return { error: 'INVALID_CREDENTIALS', identifier };

  const result = await signIn({ identifier, password, next: formString(formData, 'next') });
  if (!result.ok) return { error: result.error.key, identifier };
  redirect(result.data.destination);
}
