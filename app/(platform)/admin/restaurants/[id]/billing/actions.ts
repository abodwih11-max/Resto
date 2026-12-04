'use server';

import { refresh, revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { currentAdmin } from '@/lib/auth/context';
import { storefrontChanged } from '@/lib/cache';
import { createServerSupabase } from '@/lib/db/server';
import { PLATFORM_TIME_ZONE } from '@/lib/i18n/config';
import { supabaseProofStorage } from '@/lib/integrations/billing-storage';
import { sendQueuedEmailsNow } from '@/lib/notifications/send-now';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { isUuid } from '@/lib/owner/ids';
import {
  issuePeriodInvoice,
  recordPaymentWithProof,
  reversePayment,
  setInvoiceDocument,
  updateSubscriptionTerms,
  voidInvoice,
} from '@/lib/services/billing';
import { todayIn } from '@/lib/stats/period';
import {
  paidAtFor,
  termsFieldErrors,
  validateInvoice,
  validatePayment,
  validateReason,
  validateTaxDocument,
  validateTerms,
} from '@/lib/validation/billing';

// The admin's billing actions for one restaurant. Each is a public endpoint: it checks the admin
// again, validates its input, and the database checks the admin role, MFA and every amount once
// more. A change of the subscription may switch the restaurant's page on or off, and may queue
// emails, which are sent right after the response.

function changed(restaurantId: string) {
  storefrontChanged(restaurantId);
  revalidatePath('/admin/restaurants');
  after(async () => {
    await sendQueuedEmailsNow();
  });
  refresh();
}

export async function updateTermsAction(restaurantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validateTerms(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await updateSubscriptionTerms(await createServerSupabase(), restaurantId, input.data);
  if (!result.ok) return { error: result.error.key, fields: termsFieldErrors(result.error.fields), values };
  changed(restaurantId);
  return { done: true };
}

export async function issueInvoiceAction(restaurantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validateInvoice(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await issuePeriodInvoice(await createServerSupabase(), restaurantId, input.data);
  if (!result.ok) return failureState(result, values);
  // an invoice with nothing to pay is settled at once and may bring the page back
  changed(restaurantId);
  return { done: true };
}

export async function voidInvoiceAction(
  restaurantId: string,
  invoiceId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(invoiceId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const reason = validateReason(values, 300);
  if (!reason.ok) return { error: reason.error.key, fields: reason.error.fields, values };
  const result = await voidInvoice(await createServerSupabase(), invoiceId, reason.data);
  if (!result.ok) return failureState(result, values);
  changed(restaurantId);
  return { done: true };
}

export async function recordPaymentAction(
  restaurantId: string,
  invoiceId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(invoiceId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validatePayment(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };

  const file = formData.get('proof');
  const proof = file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null;
  const supabase = await createServerSupabase();
  const result = await recordPaymentWithProof(
    { db: supabase, storage: supabaseProofStorage(supabase) },
    {
      restaurantId,
      invoiceId,
      amount: input.data.amount,
      method: input.data.method,
      paidAt: paidAtFor(input.data.paidOn, todayIn(PLATFORM_TIME_ZONE)),
      reference: input.data.reference,
      note: input.data.note,
      proof,
    },
  );
  if (!result.ok) {
    const fields = result.error.key === 'INVALID_PROOF' || result.error.key === 'IMAGE_TOO_LARGE' ? { proof: result.error.key } : result.error.fields;
    return { error: result.error.key, fields, values };
  }
  changed(restaurantId);
  return { done: true };
}

export async function reversePaymentAction(
  restaurantId: string,
  paymentId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(paymentId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const reason = validateReason(values, 500);
  if (!reason.ok) return { error: reason.error.key, fields: reason.error.fields, values };
  const result = await reversePayment(await createServerSupabase(), paymentId, reason.data);
  if (!result.ok) return failureState(result, values);
  changed(restaurantId);
  return { done: true };
}

// The official tax invoice changes nothing a visitor sees and sends no email: no cache to clear.
export async function saveTaxDocumentAction(
  restaurantId: string,
  invoiceId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(invoiceId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validateTaxDocument(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await setInvoiceDocument(await createServerSupabase(), invoiceId, input.data);
  if (!result.ok) return failureState(result, values);
  refresh();
  return { done: true };
}
