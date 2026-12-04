'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useState } from 'react';
import { ConfirmButton } from '@/components/owner/confirm-button';
import { SubmitButton } from '@/components/submit-button';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Input, Select, Textarea } from '@/components/ui/form';
import { PAYMENT_METHODS } from '@/lib/db/types';
import { EMPTY_STATE, type FormState } from '@/lib/owner/form-state';
import { DISCOUNT_KINDS, type DiscountKind } from '@/lib/validation/billing';
import {
  issueInvoiceAction,
  recordPaymentAction,
  reversePaymentAction,
  saveTaxDocumentAction,
  updateTermsAction,
  voidInvoiceAction,
} from './actions';

// The forms of the admin's billing page. Amounts arrive as text already formatted by the server
// (no number formatting in the browser, CLAUDE.md rule 12).

function useFormHelpers(state: FormState) {
  const t = useTranslations();
  return {
    error: (field: string) => {
      const key = state.fields?.[field];
      return key ? t(`errors.${key}`) : null;
    },
    value: (field: string, fallback = '') => {
      const v = state.values?.[field];
      return typeof v === 'string' ? v : fallback;
    },
  };
}

function GeneralError({ state }: { state: FormState }) {
  const t = useTranslations();
  if (!state.error || (state.fields && Object.keys(state.fields).length > 0)) return null;
  return <Alert tone="error">{t(`errors.${state.error}`)}</Alert>;
}

/**
 * A form that opens in place from a button and closes itself after a success (the page around it
 * refreshes with the new data), leaving a confirmation next to the button.
 */
function useClosingAction(serverAction: (prev: FormState, formData: FormData) => Promise<FormState>) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<FormState, FormData>(async (prev, formData) => {
    const next = await serverAction(prev, formData);
    if (next.done) setOpen(false);
    return next;
  }, EMPTY_STATE);
  return { open, setOpen, state, action };
}

export type TermsDefaults = {
  plan_code: string;
  billing_cycle: string;
  setup_fee: string;
  monthly_price: string;
  yearly_price: string;
  discount_kind: DiscountKind;
  discount_value: string;
  discount_ends_on: string;
  overdue_days: string;
  grace_days: string;
};

export function TermsForm({
  restaurantId,
  plans,
  defaults,
  currencySign,
}: {
  restaurantId: string;
  plans: { code: string; label: string }[];
  defaults: TermsDefaults;
  currencySign: string;
}) {
  const t = useTranslations('admin.billing');
  const tc = useTranslations('common');
  const [state, action] = useActionState<FormState, FormData>(updateTermsAction.bind(null, restaurantId), EMPTY_STATE);
  const { error, value } = useFormHelpers(state);
  const [applyPlan, setApplyPlan] = useState(false);
  const [discount, setDiscount] = useState<DiscountKind>(defaults.discount_kind);

  return (
    <form action={action} className="space-y-4" noValidate data-testid="terms-form">
      {state.done ? <Alert tone="success">{t('termsSaved')}</Alert> : null}
      <GeneralError state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('plan')} htmlFor="terms-plan" error={error('plan_code')}>
          <Select {...fieldAria('terms-plan', error('plan_code'))} name="plan_code" defaultValue={value('plan_code', defaults.plan_code)}>
            {plans.map((plan) => (
              <option key={plan.code} value={plan.code}>
                {plan.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('cycle')} htmlFor="terms-cycle" error={error('billing_cycle')}>
          <Select {...fieldAria('terms-cycle', error('billing_cycle'))} name="billing_cycle" defaultValue={value('billing_cycle', defaults.billing_cycle)}>
            <option value="monthly">{t('cycleMonthly')}</option>
            <option value="yearly">{t('cycleYearly')}</option>
          </Select>
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm text-stone-800">
        <Checkbox name="apply_plan_prices" checked={applyPlan} onChange={(e) => setApplyPlan(e.target.checked)} className="mt-0.5" />
        <span>
          {t('applyPlanPrices')}
          <span className="block text-xs text-stone-500">{t('applyPlanPricesHint')}</span>
        </span>
      </label>
      <fieldset disabled={applyPlan} className="grid gap-4 disabled:opacity-50 sm:grid-cols-3">
        <legend className="sr-only">{t('prices')}</legend>
        {(['setup_fee', 'monthly_price', 'yearly_price'] as const).map((name) => (
          <Field key={name} label={`${t(name)} (${currencySign})`} htmlFor={`terms-${name}`} error={error(name)} hint={name === 'yearly_price' ? tc('optional') : undefined}>
            <Input {...fieldAria(`terms-${name}`, error(name))} name={name} inputMode="decimal" dir="ltr" defaultValue={value(name, defaults[name])} />
          </Field>
        ))}
        <Field label={t('overdueDays')} htmlFor="terms-overdue" error={error('overdue_days')} hint={t('overdueDaysHint')}>
          <Input {...fieldAria('terms-overdue', error('overdue_days'), true)} name="overdue_days" inputMode="numeric" dir="ltr" defaultValue={value('overdue_days', defaults.overdue_days)} />
        </Field>
        <Field label={t('graceDays')} htmlFor="terms-grace" error={error('grace_days')} hint={t('graceDaysHint')}>
          <Input {...fieldAria('terms-grace', error('grace_days'), true)} name="grace_days" inputMode="numeric" dir="ltr" defaultValue={value('grace_days', defaults.grace_days)} />
        </Field>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('discount')} htmlFor="terms-discount-kind">
          <Select id="terms-discount-kind" name="discount_kind" value={discount} onChange={(e) => setDiscount(e.target.value as DiscountKind)}>
            {DISCOUNT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`discountKind.${kind}`)}
              </option>
            ))}
          </Select>
        </Field>
        {discount !== 'none' ? (
          <>
            <Field label={discount === 'percent' ? t('discountPercent') : `${t('discountAmount')} (${currencySign})`} htmlFor="terms-discount-value" error={error('discount_value')}>
              <Input {...fieldAria('terms-discount-value', error('discount_value'))} name="discount_value" inputMode="decimal" dir="ltr" defaultValue={value('discount_value', defaults.discount_value)} />
            </Field>
            <Field label={t('discountEndsOn')} htmlFor="terms-discount-ends" error={error('discount_ends_on')} hint={t('discountEndsOnHint')}>
              <Input {...fieldAria('terms-discount-ends', error('discount_ends_on'), true)} name="discount_ends_on" type="date" dir="ltr" defaultValue={value('discount_ends_on', defaults.discount_ends_on)} />
            </Field>
          </>
        ) : null}
      </div>
      <p className="text-xs text-stone-500">{t('termsHint')}</p>
      <SubmitButton size="sm" pendingLabel={tc('saving')}>
        {t('saveTerms')}
      </SubmitButton>
    </form>
  );
}

export function InvoiceForm({
  restaurantId,
  periodStart,
  setupFee,
}: {
  restaurantId: string;
  periodStart: string;
  /** the setup fee as text when the subscription has one, and whether it is ticked by default */
  setupFee: { shown: string; ticked: boolean } | null;
}) {
  const t = useTranslations('admin.billing');
  const tc = useTranslations('common');
  const { open, setOpen, state, action } = useClosingAction(issueInvoiceAction.bind(null, restaurantId));
  const { error, value } = useFormHelpers(state);
  return (
    <div className="space-y-3">
      {state.done && !open ? <Alert tone="success">{t('invoiceIssued')}</Alert> : null}
      {!open ? (
        <Button size="sm" onClick={() => setOpen(true)}>
          {t('newInvoice')}
        </Button>
      ) : (
        <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-stone-50 p-4" noValidate data-testid="invoice-form">
          <p className="text-sm text-stone-600">{t('newInvoiceHint')}</p>
          <GeneralError state={state} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('periodStart')} htmlFor="invoice-start" error={error('period_start')}>
              <Input {...fieldAria('invoice-start', error('period_start'))} name="period_start" type="date" dir="ltr" defaultValue={value('period_start', periodStart)} />
            </Field>
            <Field label={t('dueDate')} htmlFor="invoice-due" error={error('due_date')} hint={t('dueDateHint')}>
              <Input {...fieldAria('invoice-due', error('due_date'), true)} name="due_date" type="date" dir="ltr" defaultValue={value('due_date')} />
            </Field>
          </div>
          {setupFee ? (
            <label className="flex items-center gap-2 text-sm text-stone-800">
              <Checkbox name="include_setup_fee" defaultChecked={setupFee.ticked} />
              {t('includeSetupFee', { amount: setupFee.shown })}
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <SubmitButton size="sm" pendingLabel={tc('processing')}>
              {t('issueInvoice')}
            </SubmitButton>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function PaymentForm({
  restaurantId,
  invoiceId,
  invoiceNo,
  outstanding,
  today,
  currencySign,
}: {
  restaurantId: string;
  invoiceId: string;
  invoiceNo: string;
  /** the balance as typed in the amount field ("52.04") */
  outstanding: string;
  today: string;
  currencySign: string;
}) {
  const t = useTranslations('admin.billing');
  const tm = useTranslations('admin.paymentMethod');
  const tc = useTranslations('common');
  const { open, setOpen, state, action } = useClosingAction(recordPaymentAction.bind(null, restaurantId, invoiceId));
  const { error, value } = useFormHelpers(state);
  const id = (name: string) => `pay-${invoiceId}-${name}`;
  return (
    <div className="space-y-3">
      {state.done && !open ? <Alert tone="success">{t('paymentRecorded')}</Alert> : null}
      {!open ? (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          {t('recordPayment')}
        </Button>
      ) : (
        <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-stone-50 p-4" noValidate data-testid="payment-form">
          <p className="text-sm font-medium text-stone-800">{t('paymentFor', { invoice: invoiceNo })}</p>
          <GeneralError state={state} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={`${t('amount')} (${currencySign})`} htmlFor={id('amount')} error={error('amount')}>
              <Input {...fieldAria(id('amount'), error('amount'))} name="amount" inputMode="decimal" dir="ltr" defaultValue={value('amount', outstanding)} />
            </Field>
            <Field label={t('method')} htmlFor={id('method')} error={error('method')}>
              <Select {...fieldAria(id('method'), error('method'))} name="method" defaultValue={value('method', 'bank_transfer')}>
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {tm(method)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('paidOn')} htmlFor={id('paid-on')} error={error('paid_on')}>
              <Input {...fieldAria(id('paid-on'), error('paid_on'))} name="paid_on" type="date" dir="ltr" max={today} defaultValue={value('paid_on', today)} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('reference')} htmlFor={id('reference')} error={error('reference')} hint={t('referenceHint')}>
              <Input {...fieldAria(id('reference'), error('reference'), true)} name="reference" maxLength={120} dir="auto" defaultValue={value('reference')} />
            </Field>
            <Field label={t('proof')} htmlFor={id('proof')} error={error('proof')} hint={t('proofHint')}>
              <input
                {...fieldAria(id('proof'), error('proof'), true)}
                name="proof"
                type="file"
                accept="image/*,application/pdf"
                className="block w-full min-w-0 text-sm text-stone-700 file:me-3 file:rounded-md file:border-0 file:bg-stone-200 file:px-3 file:py-1.5 file:text-sm"
              />
            </Field>
          </div>
          <Field label={t('note')} htmlFor={id('note')} error={error('note')}>
            <Textarea {...fieldAria(id('note'), error('note'))} name="note" rows={2} maxLength={500} defaultValue={value('note')} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <SubmitButton size="sm" pendingLabel={tc('saving')}>
              {t('savePayment')}
            </SubmitButton>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function ReasonForm({
  action,
  state,
  idPrefix,
  hint,
  label,
  maxLength,
  testId,
}: {
  action: (formData: FormData) => void;
  state: FormState;
  idPrefix: string;
  hint: string;
  label: string;
  maxLength: number;
  testId: string;
}) {
  const t = useTranslations('admin.billing');
  const tc = useTranslations('common');
  const { error, value } = useFormHelpers(state);
  return (
    <form action={action} className="space-y-3 rounded-lg border border-red-200 bg-red-50/50 p-4" noValidate data-testid={testId}>
      <p className="text-sm text-red-800">{hint}</p>
      <GeneralError state={state} />
      <Field label={t('reason')} htmlFor={`${idPrefix}-reason`} error={error('reason')}>
        <Input {...fieldAria(`${idPrefix}-reason`, error('reason'))} name="reason" maxLength={maxLength} defaultValue={value('reason')} />
      </Field>
      <ConfirmButton label={label} confirmLabel={t('confirm')} cancelLabel={tc('cancel')} />
    </form>
  );
}

function ReasonDisclosure({
  serverAction,
  idPrefix,
  label,
  hint,
  done,
  maxLength,
  testId,
}: {
  serverAction: (prev: FormState, formData: FormData) => Promise<FormState>;
  idPrefix: string;
  label: string;
  hint: string;
  done: string;
  maxLength: number;
  testId: string;
}) {
  const { open, setOpen, state, action } = useClosingAction(serverAction);
  if (state.done && !open) return <Alert tone="success">{done}</Alert>;
  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="text-red-700 hover:bg-red-50" onClick={() => setOpen(true)}>
        {label}
      </Button>
    );
  }
  return <ReasonForm action={action} state={state} idPrefix={idPrefix} hint={hint} label={label} maxLength={maxLength} testId={testId} />;
}

export function VoidInvoiceForm({ restaurantId, invoiceId }: { restaurantId: string; invoiceId: string }) {
  const t = useTranslations('admin.billing');
  return (
    <ReasonDisclosure
      serverAction={voidInvoiceAction.bind(null, restaurantId, invoiceId)}
      idPrefix={`void-${invoiceId}`}
      label={t('voidInvoice')}
      hint={t('voidHint')}
      done={t('invoiceVoided')}
      maxLength={300}
      testId="void-form"
    />
  );
}

export function ReversePaymentForm({ restaurantId, paymentId }: { restaurantId: string; paymentId: string }) {
  const t = useTranslations('admin.billing');
  return (
    <ReasonDisclosure
      serverAction={reversePaymentAction.bind(null, restaurantId, paymentId)}
      idPrefix={`reverse-${paymentId}`}
      label={t('reversePayment')}
      hint={t('reverseHint')}
      done={t('paymentReversed')}
      maxLength={500}
      testId="reverse-form"
    />
  );
}

/**
 * The official tax invoice of one of our invoices: issued in the certified invoicing service, its
 * number (and allocation number) recorded here. Opens in place; both fields empty clears it.
 */
export function TaxDocumentForm({
  restaurantId,
  invoiceId,
  current,
}: {
  restaurantId: string;
  invoiceId: string;
  current: { external_doc_id: string | null; allocation_number: string | null };
}) {
  const t = useTranslations('admin.billing');
  const tc = useTranslations('common');
  const { open, setOpen, state, action } = useClosingAction(saveTaxDocumentAction.bind(null, restaurantId, invoiceId));
  const { error, value } = useFormHelpers(state);
  const id = (name: string) => `doc-${invoiceId}-${name}`;
  return (
    <div className="space-y-3">
      {state.done && !open ? <Alert tone="success">{t('taxDocumentSaved')}</Alert> : null}
      {!open ? (
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
          {current.external_doc_id ? t('editTaxDocument') : t('recordTaxDocument')}
        </Button>
      ) : (
        <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-stone-50 p-4" noValidate data-testid="tax-document-form">
          <p className="text-sm text-stone-700">{t('taxDocumentHint')}</p>
          <GeneralError state={state} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('docNumber')} htmlFor={id('number')} error={error('external_doc_id')}>
              <Input
                {...fieldAria(id('number'), error('external_doc_id'))}
                name="external_doc_id"
                maxLength={40}
                dir="ltr"
                autoComplete="off"
                defaultValue={value('external_doc_id', current.external_doc_id ?? '')}
              />
            </Field>
            <Field label={t('allocationNumber')} htmlFor={id('allocation')} error={error('allocation_number')} hint={t('allocationHint')}>
              <Input
                {...fieldAria(id('allocation'), error('allocation_number'), true)}
                name="allocation_number"
                inputMode="numeric"
                maxLength={20}
                dir="ltr"
                autoComplete="off"
                defaultValue={value('allocation_number', current.allocation_number ?? '')}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <SubmitButton size="sm" pendingLabel={tc('saving')}>
              {t('saveTaxDocument')}
            </SubmitButton>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              {tc('cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
