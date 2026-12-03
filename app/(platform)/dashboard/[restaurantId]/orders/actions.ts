'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { ORDER_STATUSES, type OrderStatus } from '@/lib/db/types';
import type { ErrorKey } from '@/lib/errors';
import { AUTO_CANCEL_CHOICES, cancelReasonFromForm, MAX_REASON_LENGTH } from '@/lib/orders/board';
import { isUuid, ownerPath } from '@/lib/owner/ids';
import { blockCustomer, changeOrderStatus, setAutoCancel, unblockCustomer } from '@/lib/services/order-board';
import { CUSTOMER_PHONE_COUNTRIES, normalizeCustomerPhone, normalizePhone } from '@/lib/validation/phone';

// Server Actions of the orders pages. Each one checks the session; the database checks the
// permission on the order's branch (or the restaurant, for blocking) on every call.

export type OrderActionState = { error?: ErrorKey; done?: number };

function isStatus(value: unknown): value is OrderStatus {
  return typeof value === 'string' && (ORDER_STATUSES as readonly string[]).includes(value);
}

/**
 * Moves an order one step, or cancels it with a reason (form fields "to", "reason", "other").
 * `expected` is the status the person saw; if someone moved the order first the database says
 * STALE_STATUS, and the board shows the order where it is now.
 */
export async function orderStepAction(
  restaurantId: string,
  orderId: string,
  expected: OrderStatus,
  _previous: OrderActionState,
  formData: FormData,
): Promise<OrderActionState> {
  const to = formData.get('to');
  if (!isUuid(restaurantId) || !isUuid(orderId) || !isStatus(expected) || !isStatus(to)) return { error: 'INVALID_ACTION' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };

  let reason: string | undefined;
  if (to === 'cancelled') {
    const picked = cancelReasonFromForm(formData.get('reason'), formData.get('other'));
    if (!picked.ok) return { error: picked.key };
    reason = picked.reason;
  }
  const result = await changeOrderStatus(await createServerSupabase(), orderId, expected, to, reason);
  // on STALE_STATUS the message stays on the card until the board's next check moves the order
  // to where it is now
  if (!result.ok) return { error: result.error.key };
  refresh();
  return { done: Date.now() };
}

export type BlockState = { error?: ErrorKey; field?: 'phone' | 'reason'; done?: number };

function blockedPage(restaurantId: string, query?: Record<string, string>) {
  return ownerPath(restaurantId, 'orders/blocked', query);
}

/**
 * Blocks a phone number: from an order's page (the order's number, "phone" holds E.164) or from
 * the list of blocked numbers (typed, local numbers take the chosen country code).
 */
export async function blockNumberAction(restaurantId: string, _previous: BlockState, formData: FormData): Promise<BlockState> {
  if (!isUuid(restaurantId)) return { error: 'INVALID_ACTION' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const typed = String(formData.get('phone') ?? '');
  const country = String(formData.get('country') ?? '');
  const phone = (CUSTOMER_PHONE_COUNTRIES as readonly string[]).includes(country)
    ? normalizeCustomerPhone(typed, country)
    : normalizePhone(typed);
  if (!phone) return { error: 'INVALID_PHONE', field: 'phone' };
  const reason = String(formData.get('reason') ?? '').trim().replace(/\s+/g, ' ');
  if (reason.length > MAX_REASON_LENGTH) return { error: 'TEXT_TOO_LONG', field: 'reason' };

  const result = await blockCustomer(await createServerSupabase(), restaurantId, phone, reason || null);
  if (!result.ok) {
    const field = result.error.fields?.phone ? 'phone' : result.error.fields?.reason ? 'reason' : undefined;
    return { error: result.error.key, field };
  }
  refresh();
  return { done: Date.now() };
}

export async function unblockNumberAction(restaurantId: string, phone: string): Promise<void> {
  if (!isUuid(restaurantId) || !normalizePhone(phone)) return;
  if (!(await currentUser())) redirect('/login');
  const result = await unblockCustomer(await createServerSupabase(), restaurantId, phone);
  if (!result.ok) redirect(blockedPage(restaurantId, { error: result.error.key }));
  refresh();
}

/** How long a 'new' order waits for the restaurant before the system cancels it. */
export async function autoCancelAction(restaurantId: string, branchId: string, formData: FormData): Promise<void> {
  const minutes = Number(formData.get('minutes'));
  if (!isUuid(restaurantId) || !isUuid(branchId) || !(AUTO_CANCEL_CHOICES as readonly number[]).includes(minutes)) return;
  if (!(await currentUser())) redirect('/login');
  const result = await setAutoCancel(await createServerSupabase(), branchId, minutes);
  if (!result.ok) redirect(ownerPath(restaurantId, 'orders', { error: result.error.key }));
  redirect(ownerPath(restaurantId, 'orders', { notice: 'auto-cancel-saved' }));
}
