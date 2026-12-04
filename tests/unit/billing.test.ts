import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { DbError } from '@/lib/errors';
import { amountText, billingBanner, billingEventKey, financePeriod } from '@/lib/billing';
import type { SubscriptionSummary } from '@/lib/db/types';
import type { ProofStorage } from '@/lib/integrations/billing-storage';
import { processProof, recordPaymentWithProof } from '@/lib/services/billing';
import type { RpcClient } from '@/lib/services/rpc';
import { validateTicket } from '@/lib/validation/support';
import {
  paidAtFor,
  parsePercent,
  termsFieldErrors,
  validateBillingSettings,
  validateExpense,
  validateInvoice,
  validatePayment,
  validatePlan,
  validateTaxDocument,
  validateTerms,
} from '@/lib/validation/billing';

const RID = '11111111-1111-4111-8111-111111111111';
const INVOICE = '22222222-2222-4222-8222-222222222222';

const terms = (overrides: Record<string, string> = {}) => ({
  plan_code: 'basic',
  billing_cycle: 'monthly',
  setup_fee: '199',
  monthly_price: '39',
  yearly_price: '',
  discount_kind: 'none',
  discount_value: '',
  discount_ends_on: '',
  overdue_days: '3',
  grace_days: '7',
  ...overrides,
});

describe('subscription terms', () => {
  it('reads prices, delays and no discount', () => {
    const result = validateTerms(terms());
    expect(result).toEqual({
      ok: true,
      data: {
        plan_code: 'basic',
        apply_plan_prices: false,
        billing_cycle: 'monthly',
        setup_fee: 199,
        monthly_price: 39,
        yearly_price: null,
        overdue_days: 3,
        grace_days: 7,
        discount_percent: 0,
        discount_amount: 0,
        discount_ends_on: null,
      },
    });
  });

  it('reads Arabic digits, a decimal comma and a percent sign', () => {
    const result = validateTerms(terms({ monthly_price: '٤٩٫٥', discount_kind: 'percent', discount_value: '١٠٪', discount_ends_on: '2027-01-31' }));
    expect(result.ok && result.data).toMatchObject({ monthly_price: 49.5, discount_percent: 10, discount_amount: 0, discount_ends_on: '2027-01-31' });
  });

  it('takes a discount by amount', () => {
    const result = validateTerms(terms({ discount_kind: 'amount', discount_value: '10' }));
    expect(result.ok && result.data).toMatchObject({ discount_percent: 0, discount_amount: 10 });
  });

  it('refuses a discount above 100%, an empty discount and a wrong end date', () => {
    expect(validateTerms(terms({ discount_kind: 'percent', discount_value: '150' }))).toMatchObject({ ok: false, error: { fields: { discount_value: 'INVALID_DISCOUNT' } } });
    expect(validateTerms(terms({ discount_kind: 'amount', discount_value: '' }))).toMatchObject({ ok: false, error: { fields: { discount_value: 'INVALID_DISCOUNT' } } });
    expect(validateTerms(terms({ discount_kind: 'amount', discount_value: '5', discount_ends_on: '2027-02-30' }))).toMatchObject({
      ok: false,
      error: { fields: { discount_ends_on: 'INVALID_DATE' } },
    });
  });

  it('needs a yearly price for a yearly cycle, and delays within their limits', () => {
    expect(validateTerms(terms({ billing_cycle: 'yearly' }))).toMatchObject({ ok: false, error: { fields: { yearly_price: 'YEARLY_PRICE_MISSING' } } });
    expect(validateTerms(terms({ grace_days: '61' }))).toMatchObject({ ok: false, error: { fields: { grace_days: 'INVALID_NUMBER' } } });
    expect(validateTerms(terms({ overdue_days: '-1' }))).toMatchObject({ ok: false, error: { fields: { overdue_days: 'INVALID_NUMBER' } } });
  });

  it("leaves prices and delays to the plan when the plan's prices are applied", () => {
    const result = validateTerms(terms({ apply_plan_prices: 'on', monthly_price: 'not a price' }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.apply_plan_prices).toBe(true);
      expect(result.data).not.toHaveProperty('monthly_price');
      expect(result.data).not.toHaveProperty('grace_days');
    }
  });

  it("shows the database's discount errors on the form's one discount field", () => {
    expect(termsFieldErrors({ discount_amount: 'ONE_DISCOUNT_ONLY', grace_days: 'INVALID_NUMBER' })).toEqual({
      discount_value: 'ONE_DISCOUNT_ONLY',
      grace_days: 'INVALID_NUMBER',
    });
  });

  it('reads percentages', () => {
    expect(parsePercent('18')).toBe(18);
    expect(parsePercent('12,5 %')).toBe(12.5);
    expect(parsePercent('100.01')).toBeNull();
    expect(parsePercent('abc')).toBeNull();
  });
});

describe('invoices and payments', () => {
  it('reads an invoice form', () => {
    expect(validateInvoice({ period_start: '2026-12-21', due_date: '', include_setup_fee: 'on' })).toEqual({
      ok: true,
      data: { period_start: '2026-12-21', due_date: null, include_setup_fee: true },
    });
    expect(validateInvoice({ period_start: '21/12/2026' })).toMatchObject({ ok: false, error: { key: 'INVALID_DATE' } });
  });

  it('reads a payment form', () => {
    expect(validatePayment({ amount: '52,04', method: 'bank_transfer', paid_on: '2026-12-03', reference: ' TRX-1 ', note: '' })).toEqual({
      ok: true,
      data: { amount: 52.04, method: 'bank_transfer', paidOn: '2026-12-03', reference: 'TRX-1', note: null },
    });
    expect(validatePayment({ amount: '0', method: 'cash', paid_on: '2026-12-03' })).toMatchObject({ ok: false, error: { fields: { amount: 'INVALID_AMOUNT' } } });
    expect(validatePayment({ amount: '10', method: 'bitcoin', paid_on: '2026-12-03' })).toMatchObject({ ok: false, error: { fields: { method: 'INVALID_METHOD' } } });
    expect(validatePayment({ amount: '10', method: 'cash', paid_on: '' })).toMatchObject({ ok: false, error: { fields: { paid_on: 'INVALID_DATE' } } });
  });

  it('reads the official tax invoice: its number, an allocation number with it, or nothing to clear it', () => {
    expect(validateTaxDocument({ external_doc_id: ' INV/2026-20045 ', allocation_number: '١٢٣ ٤٥٦ ٧٨٩' })).toEqual({
      ok: true,
      data: { external_doc_id: 'INV/2026-20045', allocation_number: '123456789' },
    });
    expect(validateTaxDocument({ external_doc_id: '', allocation_number: '' })).toEqual({
      ok: true,
      data: { external_doc_id: null, allocation_number: null },
    });
    expect(validateTaxDocument({ external_doc_id: '20 045' })).toMatchObject({ ok: false, error: { fields: { external_doc_id: 'INVALID_DOCUMENT_NUMBER' } } });
    expect(validateTaxDocument({ external_doc_id: '/20045' })).toMatchObject({ ok: false, error: { fields: { external_doc_id: 'INVALID_DOCUMENT_NUMBER' } } });
    expect(validateTaxDocument({ external_doc_id: 'x'.repeat(41) })).toMatchObject({ ok: false, error: { fields: { external_doc_id: 'INVALID_DOCUMENT_NUMBER' } } });
    expect(validateTaxDocument({ allocation_number: '123456789' })).toMatchObject({ ok: false, error: { fields: { external_doc_id: 'REQUIRED' } } });
    expect(validateTaxDocument({ external_doc_id: '20045', allocation_number: '12-34' })).toMatchObject({
      ok: false,
      error: { fields: { allocation_number: 'INVALID_ALLOCATION_NUMBER' } },
    });
  });

  it('dates a payment: now when it is today, noon of the day otherwise', () => {
    const now = new Date('2026-12-03T08:15:00Z');
    expect(paidAtFor('2026-12-03', '2026-12-03', now)).toBe('2026-12-03T08:15:00.000Z');
    expect(paidAtFor('2026-11-30', '2026-12-03', now)).toBe('2026-11-30T10:00:00.000Z');
  });
});

describe('plans, settings and expenses', () => {
  const plan = {
    code: 'Pro',
    name_ar: 'الاحترافية',
    name_he: '',
    name_en: 'Pro',
    setup_fee: '299',
    monthly_price: '79',
    yearly_price: '790',
    trial_days: '14',
    overdue_days: '5',
    grace_days: '10',
    ai_monthly_limit_usd: '10',
    is_public: 'on',
  };

  it('reads a new plan', () => {
    const result = validatePlan(plan, true);
    expect(result.ok && result.data).toMatchObject({
      code: 'pro',
      name: { ar: 'الاحترافية', en: 'Pro' },
      setup_fee: 299,
      monthly_price: 79,
      yearly_price: 790,
      trial_days: 14,
      is_public: true,
      is_active: false,
    });
  });

  it('needs an Arabic name and a link-like code, and leaves the code of a saved plan alone', () => {
    expect(validatePlan({ ...plan, name_ar: '' }, true)).toMatchObject({ ok: false, error: { fields: { name: 'DEFAULT_TEXT_REQUIRED' } } });
    expect(validatePlan({ ...plan, code: 'pro plan' }, true)).toMatchObject({ ok: false, error: { fields: { code: 'INVALID_SLUG' } } });
    const saved = validatePlan({ ...plan, code: 'whatever!' }, false);
    expect(saved.ok && saved.data).not.toHaveProperty('code');
  });

  it('turns the tax percentage into a rate', () => {
    expect(validateBillingSettings({ tax_percent: '18', admin_email: ' Alerts@Resto.test ', payment_instructions_ar: 'حوالة' })).toEqual({
      ok: true,
      data: { tax_rate: 0.18, payment_instructions: { ar: 'حوالة' }, admin_email: 'alerts@resto.test' },
    });
    expect(validateBillingSettings({ tax_percent: '17.5' })).toMatchObject({ ok: true, data: { tax_rate: 0.175, admin_email: null } });
    expect(validateBillingSettings({ tax_percent: '60' })).toMatchObject({ ok: false, error: { fields: { tax_percent: 'INVALID_NUMBER' } } });
    expect(validateBillingSettings({ tax_percent: '0', admin_email: 'nope' })).toMatchObject({ ok: false, error: { fields: { admin_email: 'INVALID_EMAIL' } } });
  });

  it('reads an expense', () => {
    expect(validateExpense({ month: '2026-12', category: 'hosting', amount: '120', note: '' })).toEqual({
      ok: true,
      data: { month: '2026-12', category: 'hosting', amount: 120, note: null },
    });
    expect(validateExpense({ month: '2026-13', category: 'x', amount: '1' })).toMatchObject({ ok: false, error: { fields: { month: 'INVALID_DATE' } } });
    expect(validateExpense({ month: '2026-12', category: '', amount: '0' })).toMatchObject({ ok: false, error: { fields: { category: 'INVALID_TEXT', amount: 'INVALID_PRICE' } } });
  });
});

describe('what the dashboard says about the subscription', () => {
  const summary = (overrides: Partial<SubscriptionSummary>): SubscriptionSummary => ({
    status: 'active',
    trial_ends_on: null,
    period_end: '2027-01-20',
    overdue_since: null,
    grace_starts_on: null,
    suspends_on: null,
    ...overrides,
  });
  const today = '2026-12-03';

  it('stays quiet while the paid time or the trial is far from its end', () => {
    expect(billingBanner(summary({}), today)).toBeNull();
    expect(billingBanner(summary({ status: 'trial', period_end: null, trial_ends_on: '2026-12-20' }), today)).toBeNull();
    expect(billingBanner(null, today)).toBeNull();
  });

  it('warns in the last week of the trial or of the paid time', () => {
    expect(billingBanner(summary({ status: 'trial', period_end: null, trial_ends_on: '2026-12-10' }), today)).toEqual({ kind: 'trial_ending', date: '2026-12-10' });
    expect(billingBanner(summary({ period_end: '2026-12-05' }), today)).toEqual({ kind: 'renewal_soon', date: '2026-12-05' });
  });

  it('always speaks when payment is behind or the page is off', () => {
    expect(billingBanner(summary({ status: 'payment_overdue', overdue_since: '2026-12-01', suspends_on: '2026-12-11' }), today)).toEqual({
      kind: 'payment_overdue',
      date: '2026-12-11',
    });
    expect(billingBanner(summary({ status: 'grace_period', suspends_on: '2026-12-11' }), today)).toEqual({ kind: 'grace_period', date: '2026-12-11' });
    expect(billingBanner(summary({ status: 'suspended' }), today)).toEqual({ kind: 'suspended', date: null });
    expect(billingBanner(summary({ status: 'pending_payment', period_end: null }), today)).toEqual({ kind: 'pending_payment', date: null });
    expect(billingBanner(summary({ status: 'cancelled' }), today)).toBeNull();
  });
});

describe('finance period and labels', () => {
  const today = '2026-12-03';
  it('offers this month by default, last month, three months and the year', () => {
    expect(financePeriod({}, today)).toEqual({ preset: 'month', from: '2026-12-01', to: today });
    expect(financePeriod({ period: 'last_month' }, today)).toEqual({ preset: 'last_month', from: '2026-11-01', to: '2026-11-30' });
    expect(financePeriod({ period: 'quarter' }, today)).toEqual({ preset: 'quarter', from: '2026-10-01', to: today });
    expect(financePeriod({ period: 'year' }, '2026-03-15')).toEqual({ preset: 'year', from: '2026-01-01', to: '2026-03-15' });
    expect(financePeriod({ period: 'last_month' }, '2026-01-10')).toEqual({ preset: 'last_month', from: '2025-12-01', to: '2025-12-31' });
  });

  it('takes chosen days within the limit, else falls back to this month', () => {
    expect(financePeriod({ from: '2026-01-01', to: '2026-06-30' }, today)).toEqual({ preset: 'custom', from: '2026-01-01', to: '2026-06-30' });
    expect(financePeriod({ from: '2026-06-30', to: '2026-01-01' }, today).preset).toBe('month');
    expect(financePeriod({ from: '2020-01-01', to: '2026-01-01' }, today).preset).toBe('month');
    expect(financePeriod({ from: '2026-02-30', to: '2026-03-01' }, today).preset).toBe('month');
  });

  it('names billing events and writes amounts for inputs', () => {
    expect(billingEventKey('became_suspended')).toBe('became_suspended');
    expect(billingEventKey('tax_document')).toBe('tax_document');
    expect(billingEventKey('something_new')).toBe('other');
    expect(amountText(39)).toBe('39');
    expect(amountText('52.04')).toBe('52.04');
    expect(amountText(4.9)).toBe('4.90');
  });
});

// --- payment proofs --------------------------------------------------------------------------------

type Call = { fn: string; args?: Record<string, unknown> };
function fakeDb(reply: { data?: unknown; error?: DbError } = { data: 'payment-id' }) {
  const calls: Call[] = [];
  const db: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      return Promise.resolve({ data: reply.data ?? null, error: reply.error ?? null });
    },
  };
  return { db, calls };
}

function fakeStorage(options: { refuse?: boolean } = {}) {
  const stored = new Map<string, { bytes: Uint8Array; type: string }>();
  const removed: string[] = [];
  const storage: ProofStorage = {
    upload: vi.fn(async (path: string, bytes: Uint8Array, contentType: string) => {
      if (options.refuse) return { ok: false as const, forbidden: true };
      stored.set(path, { bytes, type: contentType });
      return { ok: true as const };
    }),
    remove: vi.fn(async (paths: string[]) => {
      removed.push(...paths);
    }),
    download: vi.fn(async () => null),
  };
  return { storage, stored, removed };
}

const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF');
const payment = { restaurantId: RID, invoiceId: INVOICE, amount: 52.04, method: 'cash' as const, paidAt: '2026-12-03T10:00:00.000Z', reference: null, note: null };

describe('payment proofs', () => {
  it('keeps a PDF as sent and re-encodes a picture as WebP without its metadata', async () => {
    expect(await processProof(PDF)).toMatchObject({ ok: true, data: { extension: 'pdf' } });
    const jpeg = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#c33' } })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: 'secret place' } } })
      .toBuffer();
    const result = await processProof(jpeg);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.extension).toBe('webp');
      const meta = await sharp(result.data.bytes).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(2000);
      expect(meta.exif).toBeUndefined();
    }
  });

  it('refuses anything else, and files above 4 MB', async () => {
    expect(await processProof(new TextEncoder().encode('<html>not a receipt</html>'))).toMatchObject({ ok: false, error: { key: 'INVALID_PROOF' } });
    expect(await processProof(new Uint8Array(0))).toMatchObject({ ok: false, error: { key: 'INVALID_PROOF' } });
    expect(await processProof(new Uint8Array(4 * 1024 * 1024 + 1))).toMatchObject({ ok: false, error: { key: 'IMAGE_TOO_LARGE' } });
  });

  it('stores the proof under the restaurant, then records the payment with it', async () => {
    const { db, calls } = fakeDb();
    const { storage, stored } = fakeStorage();
    const result = await recordPaymentWithProof({ db, storage }, { ...payment, proof: PDF });
    expect(result).toEqual({ ok: true, data: 'payment-id' });
    const [path] = [...stored.keys()];
    expect(path).toMatch(new RegExp(`^${RID}/payments/[0-9a-f-]{36}\\.pdf$`));
    expect(stored.get(path!)?.type).toBe('application/pdf');
    expect(calls).toEqual([
      {
        fn: 'admin_record_payment',
        args: {
          p_invoice: INVOICE,
          p_amount: 52.04,
          p_method: 'cash',
          p_paid_at: '2026-12-03T10:00:00.000Z',
          p_reference: null,
          p_note: null,
          p_proof_path: path,
        },
      },
    ]);
  });

  it('removes the proof again when the payment is refused', async () => {
    const { db } = fakeDb({ error: { code: 'RB001', message: 'OVERPAYMENT' } });
    const { storage, stored, removed } = fakeStorage();
    const result = await recordPaymentWithProof({ db, storage }, { ...payment, proof: PDF });
    expect(result).toMatchObject({ ok: false, error: { key: 'OVERPAYMENT' } });
    expect(removed).toEqual([...stored.keys()]);
  });

  it('records a payment without a proof directly, and reports a refused upload', async () => {
    const plain = fakeDb();
    const noStorage = fakeStorage();
    expect(await recordPaymentWithProof({ db: plain.db, storage: noStorage.storage }, { ...payment, proof: null })).toEqual({ ok: true, data: 'payment-id' });
    expect(noStorage.storage.upload).not.toHaveBeenCalled();
    expect(plain.calls[0]?.args?.p_proof_path).toBeNull();

    const refused = fakeDb();
    const { storage } = fakeStorage({ refuse: true });
    expect(await recordPaymentWithProof({ db: refused.db, storage }, { ...payment, proof: PDF })).toMatchObject({ ok: false, error: { key: 'FORBIDDEN' } });
    expect(refused.calls).toHaveLength(0);
  });
});

describe('help requests', () => {
  it('needs a subject of 3 to 150 characters and a message', () => {
    expect(validateTicket({ subject: '  الطلبات لا تصل ', body: ' نص ' })).toEqual({ ok: true, data: { subject: 'الطلبات لا تصل', body: 'نص' } });
    expect(validateTicket({ subject: 'Hi', body: 'x' })).toMatchObject({ ok: false, error: { fields: { subject: 'INVALID_SUBJECT' } } });
    expect(validateTicket({ subject: 'Help me', body: '   ' })).toMatchObject({ ok: false, error: { fields: { body: 'REQUIRED' } } });
    expect(validateTicket({ subject: 'Help me', body: 'x'.repeat(5001) })).toMatchObject({ ok: false, error: { fields: { body: 'TEXT_TOO_LONG' } } });
  });
});
