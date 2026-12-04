'use server';

import { refresh, revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { currentAdmin } from '@/lib/auth/context';
import { storefrontChanged, storefrontLinkChanged } from '@/lib/cache';
import { createServerSupabase } from '@/lib/db/server';
import type { ErrorKey, FieldErrors } from '@/lib/errors';
import { supabaseAuthAdmin } from '@/lib/integrations/auth-admin';
import { sendQueuedEmailsNow } from '@/lib/notifications/send-now';
import { sendUserResetLink, setUserPassword } from '@/lib/services/accounts';
import { sendPasswordResetEmail } from '@/lib/services/auth';
import {
  addRestaurantNote,
  cancelSubscription,
  createRestaurantWithOwner,
  grantTrial,
  updateRestaurant,
} from '@/lib/services/restaurants';
import { formRaw, formString } from '@/lib/utils';
import { latinDigits } from '@/lib/validation/common';
import { passwordProblem } from '@/lib/validation/password';
import { validateNewRestaurant, validateRestaurantUpdate } from '@/lib/validation/restaurant';

// Admin Server Actions. Each one is a public endpoint: it re-checks that the caller is a platform
// admin signed in with MFA, validates its input, and the database checks both again.

export type ActionState = {
  error?: ErrorKey;
  fields?: FieldErrors;
  values?: Record<string, string | string[]>;
  done?: boolean;
  email?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MULTI_VALUE = new Set(['enabled_locales']);
const SECRET_FIELDS = new Set(['owner_password', 'password']);

function formToObject(formData: FormData): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value !== 'string' || key.startsWith('$ACTION')) continue;
    if (MULTI_VALUE.has(key)) {
      const list = out[key];
      out[key] = [...(Array.isArray(list) ? list : []), value];
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** What the form shows again after an error: everything except passwords. */
function echo(values: Record<string, string | string[]>) {
  return Object.fromEntries(Object.entries(values).filter(([key]) => !SECRET_FIELDS.has(key)));
}

export async function createRestaurantAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const raw = formToObject(formData);
  const values = echo(raw);

  const input = validateNewRestaurant(raw);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };

  const db = await createServerSupabase();
  const result = await createRestaurantWithOwner({ db, authAdmin: supabaseAuthAdmin() }, input.data);
  if (!result.ok) return { error: result.error.key, fields: result.error.fields, values };

  revalidatePath('/admin/restaurants');
  // a visit before the restaurant existed may have left a cached "not found" at this link
  storefrontLinkChanged(input.data.slug);
  redirect(`/admin/restaurants/${result.data.restaurantId}?created=${result.data.createdAccount ? 'new' : 'linked'}`);
}

export async function updateRestaurantAction(restaurantId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!UUID.test(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const raw = formToObject(formData);
  const values = echo(raw);

  const input = validateRestaurantUpdate(raw);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };

  const result = await updateRestaurant(await createServerSupabase(), restaurantId, input.data);
  if (!result.ok) return { error: result.error.key, fields: result.error.fields, values };

  // name, languages, link or status: the restaurant page changes (the old link stops working)
  storefrontChanged(restaurantId);
  storefrontLinkChanged(input.data.slug);
  revalidatePath('/admin/restaurants');
  redirect(`/admin/restaurants/${restaurantId}?saved=1`);
}

export async function addNoteAction(restaurantId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!UUID.test(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const body = formString(formData, 'body');
  if (!body || body.length > 5000) return { error: 'INVALID_NOTE', fields: { body: 'INVALID_NOTE' }, values: { body } };

  const result = await addRestaurantNote(await createServerSupabase(), restaurantId, body);
  if (!result.ok) return { error: result.error.key, values: { body } };
  refresh();
  return { done: true };
}

export async function grantTrialAction(restaurantId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!UUID.test(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const daysRaw = latinDigits(formString(formData, 'days'));
  const days = Number.parseInt(daysRaw, 10);
  if (!/^[0-9]{1,2}$/.test(daysRaw) || days < 1 || days > 90) {
    return { error: 'INVALID_TRIAL_DAYS', fields: { days: 'INVALID_TRIAL_DAYS' }, values: { days: daysRaw } };
  }

  const result = await grantTrial(await createServerSupabase(), restaurantId, days);
  if (!result.ok) return { error: result.error.key, values: { days: daysRaw } };
  // a demonstration page becomes a live one: orders now reach the restaurant
  storefrontChanged(restaurantId);
  revalidatePath('/admin/restaurants');
  // the owner is told by email that the trial started
  after(async () => {
    await sendQueuedEmailsNow();
  });
  refresh();
  return { done: true };
}

export async function cancelSubscriptionAction(restaurantId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  if (!UUID.test(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const reason = formString(formData, 'reason');
  if (!reason || reason.length > 300) return { error: 'REASON_REQUIRED', fields: { reason: 'REASON_REQUIRED' } };
  if (formString(formData, 'confirm') !== 'yes') return { error: 'REQUIRED', fields: { confirm: 'REQUIRED' }, values: { reason } };

  const result = await cancelSubscription(await createServerSupabase(), restaurantId, reason);
  if (!result.ok) return { error: result.error.key, values: { reason } };
  storefrontChanged(restaurantId);
  revalidatePath('/admin/restaurants');
  after(async () => {
    await sendQueuedEmailsNow();
  });
  refresh();
  return { done: true };
}

export async function setOwnerPasswordAction(
  restaurantId: string,
  userId: string,
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (!UUID.test(restaurantId) || !UUID.test(userId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const password = formRaw(formData, 'password');
  const problem = passwordProblem(password);
  if (problem) return { error: problem, fields: { password: problem } };

  const db = await createServerSupabase();
  const result = await setUserPassword({ db, authAdmin: supabaseAuthAdmin() }, { userId, restaurantId, password });
  if (!result.ok) return { error: result.error.key, fields: result.error.key === 'WEAK_PASSWORD' ? { password: 'WEAK_PASSWORD' } : undefined };
  return { done: true };
}

export async function sendOwnerResetAction(restaurantId: string, userId: string, _prev: ActionState): Promise<ActionState> {
  if (!UUID.test(restaurantId) || !UUID.test(userId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };

  let sentTo = '';
  const result = await sendUserResetLink(
    {
      db: await createServerSupabase(),
      sendResetEmail: (email) => {
        sentTo = email;
        return sendPasswordResetEmail(email);
      },
    },
    { userId, restaurantId },
  );
  if (!result.ok) return { error: result.error.key };
  return { done: true, email: sentTo };
}
