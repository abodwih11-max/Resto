'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth/context';
import { storefrontChanged } from '@/lib/cache';
import { createServerSupabase } from '@/lib/db/server';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { isUuid, ownerPath } from '@/lib/owner/ids';
import {
  addClosure,
  deleteClosure,
  saveBranchSettings,
  saveZone,
  setOpeningHours,
  setOrdersPaused,
  setTemporarilyClosed,
  setZoneActive,
} from '@/lib/services/branch';
import { saveRestaurantProfile } from '@/lib/services/dashboard';
import { toHoursPayload, weekSchema } from '@/lib/validation/branch';
import { localizedFromForm, parsePrice, parseWholeNumber, priceForDb } from '@/lib/validation/localized';
import { normalizePhone } from '@/lib/validation/phone';

// Server Actions of the branch pages (hours, delivery, settings). Each one checks the session; the
// database checks the caller's permission on THAT branch (or restaurant) again on every call.

function ids(...values: (string | null)[]): boolean {
  return values.every((v) => v === null || isUuid(v));
}

const MAX_PAUSE_MINUTES = 24 * 60;
const MAX_CLOSE_MINUTES = 30 * 24 * 60;

// --- opening hours, closures, pausing ----------------------------------------------------------

export async function saveHoursAction(restaurantId: string, branchId: string, week: unknown): Promise<FormState> {
  if (!ids(restaurantId, branchId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const parsed = weekSchema.safeParse(week);
  if (!parsed.success) return { error: 'INVALID_HOURS' };
  const result = await setOpeningHours(await createServerSupabase(), branchId, toHoursPayload(parsed.data));
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'hours', { branch: branchId, notice: 'hours-saved' }));
}

export async function addClosureAction(restaurantId: string, branchId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!ids(restaurantId, branchId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const value = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === 'string' ? raw.trim() : '';
  };
  const result = await addClosure(await createServerSupabase(), branchId, {
    starts_at: value('starts_at'),
    ends_at: value('ends_at'),
    reason: localizedFromForm(formData, 'reason'),
  });
  if (!result.ok) return failureState(result, formValues(formData));
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'hours', { branch: branchId, notice: 'closure-added' }));
}

export async function deleteClosureAction(restaurantId: string, branchId: string, closureId: string): Promise<void> {
  if (!ids(restaurantId, branchId, closureId)) return;
  if (!(await currentUser())) redirect('/login');
  const result = await deleteClosure(await createServerSupabase(), branchId, closureId);
  if (!result.ok) redirect(ownerPath(restaurantId, 'hours', { branch: branchId, error: result.error.key }));
  storefrontChanged(restaurantId);
  refresh();
}

/** minutes = 0 takes orders again. */
export async function pauseOrdersAction(restaurantId: string, branchId: string, minutes: number): Promise<void> {
  if (!ids(restaurantId, branchId) || !Number.isInteger(minutes) || minutes < 0 || minutes > MAX_PAUSE_MINUTES) return;
  if (!(await currentUser())) redirect('/login');
  const until = minutes === 0 ? null : new Date(Date.now() + minutes * 60_000);
  const result = await setOrdersPaused(await createServerSupabase(), branchId, until);
  if (!result.ok) redirect(ownerPath(restaurantId, 'hours', { branch: branchId, error: result.error.key }));
  storefrontChanged(restaurantId);
  refresh();
}

/** minutes = 0 opens again. */
export async function closeForAWhileAction(restaurantId: string, branchId: string, minutes: number): Promise<void> {
  if (!ids(restaurantId, branchId) || !Number.isInteger(minutes) || minutes < 0 || minutes > MAX_CLOSE_MINUTES) return;
  if (!(await currentUser())) redirect('/login');
  const until = minutes === 0 ? null : new Date(Date.now() + minutes * 60_000);
  const result = await setTemporarilyClosed(await createServerSupabase(), branchId, until);
  if (!result.ok) redirect(ownerPath(restaurantId, 'hours', { branch: branchId, error: result.error.key }));
  storefrontChanged(restaurantId);
  refresh();
}

// --- delivery zones ----------------------------------------------------------------------------

export async function saveZoneAction(
  restaurantId: string,
  branchId: string,
  zoneId: string | null,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!ids(restaurantId, branchId, zoneId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const text = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === 'string' ? raw.trim() : '';
  };
  const min = text('min_order');
  const result = await saveZone(await createServerSupabase(), branchId, {
    id: zoneId ?? undefined,
    name: localizedFromForm(formData, 'name'),
    fee: text('fee') === '' ? 0 : priceForDb(text('fee')),
    min_order: min === '' ? null : priceForDb(min),
    is_active: formData.get('is_active') === 'on',
  });
  if (!result.ok) return failureState(result, formValues(formData));
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'delivery', { branch: branchId, notice: 'zone-saved' }));
}

export async function setZoneActiveAction(restaurantId: string, branchId: string, zoneId: string, active: boolean): Promise<void> {
  if (!ids(restaurantId, branchId, zoneId)) return;
  if (!(await currentUser())) redirect('/login');
  const result = await setZoneActive(await createServerSupabase(), branchId, zoneId, active);
  if (!result.ok) redirect(ownerPath(restaurantId, 'delivery', { branch: branchId, error: result.error.key }));
  storefrontChanged(restaurantId);
  refresh();
}

// --- settings ----------------------------------------------------------------------------------

export async function saveBranchSettingsAction(
  restaurantId: string,
  branchId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!ids(restaurantId, branchId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const text = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === 'string' ? raw.trim() : '';
  };
  const whatsapp = text('whatsapp_e164');
  const result = await saveBranchSettings(await createServerSupabase(), branchId, {
    whatsapp_e164: normalizePhone(whatsapp) ?? whatsapp,
    address: localizedFromForm(formData, 'address'),
    prep_minutes: parseWholeNumber(text('prep_minutes')) ?? text('prep_minutes'),
    min_order: text('min_order') === '' ? 0 : (parsePrice(text('min_order')) ?? text('min_order')),
    accepts_delivery: formData.get('accepts_delivery') === 'on',
    accepts_pickup: formData.get('accepts_pickup') === 'on',
  });
  if (!result.ok) return failureState(result, formValues(formData));
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'settings', { branch: branchId, notice: 'branch-saved' }));
}

export async function saveRestaurantProfileAction(restaurantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!ids(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const enabled = formData.getAll('enabled_locales').filter((v): v is string => typeof v === 'string');
  const defaultLocale = formData.get('default_locale');
  const result = await saveRestaurantProfile(await createServerSupabase(), restaurantId, {
    name: localizedFromForm(formData, 'name'),
    description: localizedFromForm(formData, 'description'),
    default_locale: typeof defaultLocale === 'string' ? defaultLocale : '',
    enabled_locales: enabled,
    seo_title: localizedFromForm(formData, 'seo_title'),
    seo_description: localizedFromForm(formData, 'seo_description'),
  });
  if (!result.ok) return failureState(result, formValues(formData, ['enabled_locales']));
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'settings', { notice: 'profile-saved' }));
}
