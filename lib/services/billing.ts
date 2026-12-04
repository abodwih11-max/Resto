import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { fail, ok, type Result } from '@/lib/errors';
import type {
  AdminBilling,
  BillingSettings,
  FinanceReport,
  OwnerBilling,
  PaymentMethodKind,
  PlanOverview,
} from '@/lib/db/types';
import type { LocalizedText } from '@/lib/i18n/config';
import type { ProofStorage } from '@/lib/integrations/billing-storage';
import { MAX_UPLOAD_BYTES } from '@/lib/media';
import { callRpc, type RpcClient } from './rpc';

// Billing as the platform admin runs it, and the owner's read-only view. Every call runs with the
// caller's own session: the database checks the admin role and MFA (or billing.read) each time,
// computes every amount, and keeps payments append-only.

export function getAdminBilling(db: RpcClient, restaurantId: string) {
  return callRpc<AdminBilling | null>(db, 'admin_get_billing', { p_restaurant: restaurantId });
}

export function updateSubscriptionTerms(db: RpcClient, restaurantId: string, payload: Record<string, unknown>) {
  return callRpc<null>(db, 'admin_update_subscription', { p_restaurant: restaurantId, p: payload });
}

export function issuePeriodInvoice(
  db: RpcClient,
  restaurantId: string,
  input: { period_start: string; due_date: string | null; include_setup_fee: boolean },
) {
  return callRpc<string>(db, 'admin_issue_period_invoice', { p_restaurant: restaurantId, p: input });
}

export function voidInvoice(db: RpcClient, invoiceId: string, reason: string) {
  return callRpc<null>(db, 'admin_void_invoice', { p_invoice: invoiceId, p_reason: reason });
}

/** Records (or clears) the official tax invoice of one of our invoices. */
export function setInvoiceDocument(
  db: RpcClient,
  invoiceId: string,
  input: { external_doc_id: string | null; allocation_number: string | null },
) {
  return callRpc<null>(db, 'admin_set_invoice_document', { p_invoice: invoiceId, p: input });
}

export type NewPayment = {
  invoiceId: string;
  amount: number;
  method: PaymentMethodKind;
  paidAt: string;
  reference: string | null;
  note: string | null;
  proofPath: string | null;
};

export function recordPayment(db: RpcClient, input: NewPayment) {
  return callRpc<string>(db, 'admin_record_payment', {
    p_invoice: input.invoiceId,
    p_amount: input.amount,
    p_method: input.method,
    p_paid_at: input.paidAt,
    p_reference: input.reference,
    p_note: input.note,
    p_proof_path: input.proofPath,
  });
}

export function reversePayment(db: RpcClient, paymentId: string, reason: string) {
  return callRpc<string>(db, 'admin_reverse_payment', { p_payment: paymentId, p_reason: reason });
}

export function getPaymentProof(db: RpcClient, paymentId: string) {
  return callRpc<{ restaurant_id: string; path: string } | null>(db, 'admin_payment_proof', { p_payment: paymentId });
}

export function listPlansOverview(db: RpcClient) {
  return callRpc<PlanOverview[]>(db, 'admin_plans_overview');
}

export function savePlan(db: RpcClient, payload: Record<string, unknown>) {
  return callRpc<string>(db, 'admin_save_plan', { p: payload });
}

export function getBillingSettings(db: RpcClient) {
  return callRpc<BillingSettings>(db, 'admin_get_billing_settings');
}

export function saveBillingSettings(
  db: RpcClient,
  input: { tax_rate: number; payment_instructions: LocalizedText; admin_email: string | null },
) {
  return callRpc<null>(db, 'admin_save_billing_settings', { p: input });
}

export function getFinanceReport(db: RpcClient, from: string, to: string, timeZone: string) {
  return callRpc<FinanceReport>(db, 'admin_finance_report', { p_from: from, p_to: to, p_time_zone: timeZone });
}

export function addExpense(db: RpcClient, input: { month: string; category: string; amount: number; note: string | null }) {
  return callRpc<string>(db, 'admin_add_expense', { p: input });
}

export function deleteExpense(db: RpcClient, expenseId: string) {
  return callRpc<null>(db, 'admin_delete_expense', { p_id: expenseId });
}

export function getOwnerBilling(db: RpcClient, restaurantId: string) {
  return callRpc<OwnerBilling>(db, 'dashboard_get_billing', { p_restaurant: restaurantId });
}

// --- payment proofs ------------------------------------------------------------------------------

export const PROOF_TYPES = { webp: 'image/webp', pdf: 'application/pdf' } as const;
const IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff']);

export type ProcessedProof = { bytes: Uint8Array; extension: keyof typeof PROOF_TYPES };

/**
 * A proof as it is kept: a PDF as sent (checked to be one), a picture re-encoded like every photo
 * of the platform (upright, at most 2000 px, WebP, no metadata such as the GPS position).
 */
export async function processProof(input: Uint8Array): Promise<Result<ProcessedProof>> {
  if (input.byteLength === 0) return fail('INVALID_PROOF');
  if (input.byteLength > MAX_UPLOAD_BYTES) return fail('IMAGE_TOO_LARGE');
  if (Buffer.from(input.subarray(0, 5)).toString('latin1') === '%PDF-') return ok({ bytes: input, extension: 'pdf' });
  try {
    const image = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 });
    const meta = await image.metadata();
    if (!meta.format || !IMAGE_FORMATS.has(meta.format)) return fail('INVALID_PROOF');
    const bytes = await image
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    return ok({ bytes, extension: 'webp' });
  } catch {
    return fail('INVALID_PROOF');
  }
}

/**
 * Records a payment, with its proof when one is attached: the proof is stored first (a new name
 * under <restaurant>/payments/), then the payment refers to it; a refused payment removes it again.
 */
export async function recordPaymentWithProof(
  deps: { db: RpcClient; storage: ProofStorage },
  input: Omit<NewPayment, 'proofPath'> & { restaurantId: string; proof: Uint8Array | null },
): Promise<Result<string>> {
  const { proof, restaurantId, ...payment } = input;
  if (!proof || proof.byteLength === 0) return recordPayment(deps.db, { ...payment, proofPath: null });

  const processed = await processProof(proof);
  if (!processed.ok) return processed;
  const path = `${restaurantId}/payments/${randomUUID()}.${processed.data.extension}`;
  const stored = await deps.storage.upload(path, processed.data.bytes, PROOF_TYPES[processed.data.extension]);
  if (!stored.ok) return fail(stored.forbidden ? 'FORBIDDEN' : 'UPLOAD_FAILED');
  const recorded = await recordPayment(deps.db, { ...payment, proofPath: path });
  if (!recorded.ok) await deps.storage.remove([path]);
  return recorded;
}
