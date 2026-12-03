'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { getSessionContext } from '@/lib/auth/context';
import { isLocale } from '@/lib/i18n/config';
import { saveLocalePreference, signOut } from '@/lib/services/auth';
import { formString } from '@/lib/utils';

export async function setLocaleAction(formData: FormData) {
  const locale = formString(formData, 'locale');
  if (!isLocale(locale)) return;
  await saveLocalePreference(locale, await getSessionContext());
  refresh();
}

export async function signOutAction() {
  await signOut();
  redirect('/login');
}
