// The admin's billing forms: a subscription's terms, invoices, payments, plans, settings and
// expenses. Numbers are read as people type them (Arabic digits, a decimal comma, a shekel sign);
// the database validates every field again and has the last word.
import { fail, ok, type ErrorKey, type FieldErrors, type Result } from '@/lib/errors';
import { PAYMENT_METHODS, type BillingCycle, type PaymentMethodKind } from '@/lib/db/types';
import type { LocalizedText } from '@/lib/i18n/config';
import { latinDigits } from './common';
import { cleanLocalized, parsePrice, parseWholeNumber } from './localized';
import { isEmail } from './restaurant';

type Raw = Record<string, unknown>;

function reader(raw: Raw) {
  const fields: FieldErrors = {};
  return {
    fields,
    s: (name: string) => (typeof raw[name] === 'string' ? (raw[name] as string).trim() : ''),
    on: (name: string) => raw[name] === 'on' || raw[name] === 'true' || raw[name] === true,
    add: (field: string, key: ErrorKey) => {
      if (!fields[field]) fields[field] = key;
    },
  };
}

function done<T>(fields: FieldErrors, value: T): Result<T> {
  const first = Object.values(fields)[0];
  return first ? fail(first, fields) : ok(value);
}

/** YYYY-MM-DD that is a real calendar day. */
export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** YYYY-MM */
export function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** A percentage as typed ("10", "12.5", "١٢٫٥٪"): 0 to 100 with at most two decimals, else null. */
export function parsePercent(value: string): number | null {
  const text = latinDigits(value).replace(/[\s%٪]/g, '').replace(/[,٫]/g, '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const n = Number(text);
  return n <= 100 ? n : null;
}

function wholeIn(value: string, min: number, max: number): number | null {
  const n = parseWholeNumber(value);
  return n !== null && n >= min && n <= max ? n : null;
}

// --- a subscription's terms --------------------------------------------------------------------

export const DISCOUNT_KINDS = ['none', 'percent', 'amount'] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

/** admin_update_subscription's payload. With apply_plan_prices the plan's own prices and delays win. */
export function validateTerms(raw: Raw): Result<Record<string, unknown>> {
  const { s, on, add, fields } = reader(raw);
  const payload: Record<string, unknown> = {};

  const planCode = s('plan_code').toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(planCode)) add('plan_code', 'PLAN_NOT_FOUND');
  payload.plan_code = planCode;
  const applyPlan = on('apply_plan_prices');
  payload.apply_plan_prices = applyPlan;

  const cycle = s('billing_cycle');
  if (cycle !== 'monthly' && cycle !== 'yearly') add('billing_cycle', 'INVALID_OPTION');
  payload.billing_cycle = cycle as BillingCycle;

  if (!applyPlan) {
    const setup = parsePrice(s('setup_fee'));
    if (setup === null) add('setup_fee', 'INVALID_PRICE');
    const monthly = parsePrice(s('monthly_price'));
    if (monthly === null) add('monthly_price', 'INVALID_PRICE');
    const yearlyText = s('yearly_price');
    const yearly = yearlyText ? parsePrice(yearlyText) : null;
    if (yearlyText && yearly === null) add('yearly_price', 'INVALID_PRICE');
    if (cycle === 'yearly' && !yearlyText) add('yearly_price', 'YEARLY_PRICE_MISSING');
    const overdue = wholeIn(s('overdue_days'), 0, 30);
    if (overdue === null) add('overdue_days', 'INVALID_NUMBER');
    const grace = wholeIn(s('grace_days'), 0, 60);
    if (grace === null) add('grace_days', 'INVALID_NUMBER');
    Object.assign(payload, { setup_fee: setup, monthly_price: monthly, yearly_price: yearly, overdue_days: overdue, grace_days: grace });
  }

  const kind = s('discount_kind') as DiscountKind;
  if (!(DISCOUNT_KINDS as readonly string[]).includes(kind)) add('discount_value', 'INVALID_DISCOUNT');
  const valueText = s('discount_value');
  let percent = 0;
  let amount = 0;
  if (kind === 'percent') {
    const value = parsePercent(valueText);
    if (value === null || value === 0) add('discount_value', 'INVALID_DISCOUNT');
    else percent = value;
  } else if (kind === 'amount') {
    const value = parsePrice(valueText);
    if (value === null || value === 0) add('discount_value', 'INVALID_DISCOUNT');
    else amount = value;
  }
  const endsOn = kind === 'none' ? '' : s('discount_ends_on');
  if (endsOn && !isDate(endsOn)) add('discount_ends_on', 'INVALID_DATE');
  Object.assign(payload, { discount_percent: percent, discount_amount: amount, discount_ends_on: endsOn || null });

  return done(fields, payload);
}

/** The database names both discount fields; the form has one. */
export function termsFieldErrors(fields: FieldErrors | undefined): FieldErrors | undefined {
  if (!fields) return fields;
  const out: FieldErrors = { ...fields };
  const discount = fields.discount_percent ?? fields.discount_amount;
  if (discount && !out.discount_value) out.discount_value = discount;
  delete out.discount_percent;
  delete out.discount_amount;
  return out;
}

// --- invoices and payments ---------------------------------------------------------------------

export function validateInvoice(raw: Raw): Result<{ period_start: string; due_date: string | null; include_setup_fee: boolean }> {
  const { s, on, add, fields } = reader(raw);
  const start = s('period_start');
  if (!isDate(start)) add('period_start', 'INVALID_DATE');
  const due = s('due_date');
  if (due && !isDate(due)) add('due_date', 'INVALID_DATE');
  return done(fields, { period_start: start, due_date: due || null, include_setup_fee: on('include_setup_fee') });
}

export type PaymentInput = {
  amount: number;
  method: PaymentMethodKind;
  paidOn: string;
  reference: string | null;
  note: string | null;
};

export function validatePayment(raw: Raw): Result<PaymentInput> {
  const { s, add, fields } = reader(raw);
  const amount = parsePrice(s('amount'));
  if (amount === null || amount === 0) add('amount', 'INVALID_AMOUNT');
  const method = s('method');
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) add('method', 'INVALID_METHOD');
  const paidOn = s('paid_on');
  if (!isDate(paidOn)) add('paid_on', 'INVALID_DATE');
  const reference = s('reference');
  if (reference.length > 120) add('reference', 'TEXT_TOO_LONG');
  const note = s('note');
  if (note.length > 500) add('note', 'TEXT_TOO_LONG');
  return done(fields, {
    amount: amount ?? 0,
    method: method as PaymentMethodKind,
    paidOn,
    reference: reference || null,
    note: note || null,
  });
}

/**
 * When the payment happened: the moment of recording when it is today, else noon of that day
 * (10:00 UTC is 12:00 or 13:00 in Israel, the same calendar day in every season).
 */
export function paidAtFor(paidOn: string, today: string, now = new Date()): string {
  return paidOn === today ? now.toISOString() : `${paidOn}T10:00:00.000Z`;
}

export function validateReason(raw: Raw, max: number): Result<string> {
  const { s, add, fields } = reader(raw);
  const reason = s('reason');
  if (!reason || reason.length > max) add('reason', 'REASON_REQUIRED');
  return done(fields, reason);
}

/** The official tax invoice's number as the certified invoicing service prints it (the database's rule). */
export const DOCUMENT_NUMBER = /^[A-Za-z0-9][A-Za-z0-9/._-]{0,39}$/;

/**
 * The official tax invoice recorded on one of our invoices: its number, and the Tax Authority's
 * allocation number when the invoice needed one. Both empty clears them.
 */
export function validateTaxDocument(raw: Raw): Result<{ external_doc_id: string | null; allocation_number: string | null }> {
  const { s, add, fields } = reader(raw);
  const doc = latinDigits(s('external_doc_id'));
  const allocation = latinDigits(s('allocation_number')).replace(/\s+/g, '');
  if (doc && !DOCUMENT_NUMBER.test(doc)) add('external_doc_id', 'INVALID_DOCUMENT_NUMBER');
  if (!doc && allocation) add('external_doc_id', 'REQUIRED');
  if (allocation && !/^\d{1,20}$/.test(allocation)) add('allocation_number', 'INVALID_ALLOCATION_NUMBER');
  return done(fields, { external_doc_id: doc || null, allocation_number: allocation || null });
}

// --- plans ---------------------------------------------------------------------------------------

export function validatePlan(raw: Raw, isNew: boolean): Result<Record<string, unknown>> {
  const { s, on, add, fields } = reader(raw);
  const payload: Record<string, unknown> = {};
  if (isNew) {
    const code = s('code').toLowerCase();
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(code) || code.length < 2 || code.length > 30) add('code', 'INVALID_SLUG');
    payload.code = code;
  }
  const name: LocalizedText = cleanLocalized({ ar: s('name_ar'), he: s('name_he'), en: s('name_en') });
  if (!name.ar) add('name', 'DEFAULT_TEXT_REQUIRED');
  if (Object.values(name).some((v) => (v ?? '').length > 80)) add('name', 'TEXT_TOO_LONG');
  payload.name = name;
  for (const key of ['setup_fee', 'monthly_price', 'ai_monthly_limit_usd'] as const) {
    const value = parsePrice(s(key));
    if (value === null) add(key, 'INVALID_PRICE');
    payload[key] = value;
  }
  const yearlyText = s('yearly_price');
  const yearly = yearlyText ? parsePrice(yearlyText) : null;
  if (yearlyText && yearly === null) add('yearly_price', 'INVALID_PRICE');
  payload.yearly_price = yearly;
  for (const [key, max] of [['trial_days', 90], ['overdue_days', 30], ['grace_days', 60]] as const) {
    const value = wholeIn(s(key), 0, max);
    if (value === null) add(key, 'INVALID_NUMBER');
    payload[key] = value;
  }
  payload.is_public = on('is_public');
  payload.is_active = on('is_active');
  return done(fields, payload);
}

// --- settings and expenses -----------------------------------------------------------------------

export function validateBillingSettings(raw: Raw): Result<{ tax_rate: number; payment_instructions: LocalizedText; admin_email: string | null }> {
  const { s, add, fields } = reader(raw);
  const percent = parsePercent(s('tax_percent'));
  if (percent === null || percent > 50) add('tax_percent', 'INVALID_NUMBER');
  const instructions = cleanLocalized({
    ar: s('payment_instructions_ar'),
    he: s('payment_instructions_he'),
    en: s('payment_instructions_en'),
  });
  if (Object.values(instructions).some((v) => (v ?? '').length > 1000)) add('payment_instructions', 'TEXT_TOO_LONG');
  const email = s('admin_email').toLowerCase();
  if (email && !isEmail(email)) add('admin_email', 'INVALID_EMAIL');
  return done(fields, {
    tax_rate: Math.round((percent ?? 0) * 100) / 10000,
    payment_instructions: instructions,
    admin_email: email || null,
  });
}

export function validateExpense(raw: Raw): Result<{ month: string; category: string; amount: number; note: string | null }> {
  const { s, add, fields } = reader(raw);
  const month = latinDigits(s('month'));
  if (!isMonth(month)) add('month', 'INVALID_DATE');
  const category = s('category');
  if (!category || category.length > 60) add('category', 'INVALID_TEXT');
  const amount = parsePrice(s('amount'));
  if (amount === null || amount === 0) add('amount', 'INVALID_PRICE');
  const note = s('note');
  if (note.length > 300) add('note', 'TEXT_TOO_LONG');
  return done(fields, { month, category, amount: amount ?? 0, note: note || null });
}
