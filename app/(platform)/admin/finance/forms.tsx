'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useEffect, useRef } from 'react';
import { ConfirmButton } from '@/components/owner/confirm-button';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input } from '@/components/ui/form';
import { EMPTY_STATE, type FormState } from '@/lib/owner/form-state';
import { addExpenseAction, deleteExpenseAction } from './actions';

export function ExpenseForm({ month, currencySign }: { month: string; currencySign: string }) {
  const t = useTranslations('admin.finance');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const [state, action] = useActionState<FormState, FormData>(addExpenseAction, EMPTY_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) formRef.current?.reset();
  }, [state]);
  const error = (field: string) => (state.fields?.[field] ? te(state.fields[field]!) : null);
  const value = (field: string, fallback = '') => (typeof state.values?.[field] === 'string' ? (state.values[field] as string) : fallback);

  return (
    <form ref={formRef} action={action} className="space-y-3" noValidate data-testid="expense-form">
      {state.done ? <Alert tone="success">{t('expenseAdded')}</Alert> : null}
      {state.error && !state.fields ? <Alert tone="error">{te(state.error)}</Alert> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('month')} htmlFor="expense-month" error={error('month')}>
          <Input {...fieldAria('expense-month', error('month'))} name="month" type="month" dir="ltr" defaultValue={value('month', month)} />
        </Field>
        <Field label={`${t('amount')} (${currencySign})`} htmlFor="expense-amount" error={error('amount')}>
          <Input {...fieldAria('expense-amount', error('amount'))} name="amount" inputMode="decimal" dir="ltr" defaultValue={value('amount')} />
        </Field>
        <Field label={t('category')} htmlFor="expense-category" error={error('category')} hint={t('categoryHint')}>
          <Input {...fieldAria('expense-category', error('category'), true)} name="category" maxLength={60} defaultValue={value('category')} />
        </Field>
        <Field label={t('note')} htmlFor="expense-note" error={error('note')} hint={tc('optional')}>
          <Input {...fieldAria('expense-note', error('note'), true)} name="note" maxLength={300} defaultValue={value('note')} />
        </Field>
      </div>
      <SubmitButton size="sm" pendingLabel={tc('saving')}>
        {t('addExpense')}
      </SubmitButton>
    </form>
  );
}

export function DeleteExpenseButton({ expenseId }: { expenseId: string }) {
  const t = useTranslations('admin.finance');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const [state, action] = useActionState<FormState>(deleteExpenseAction.bind(null, expenseId), EMPTY_STATE);
  return (
    <form action={action} className="inline-flex flex-wrap items-center gap-2">
      <ConfirmButton label={t('deleteExpense')} confirmLabel={t('deleteConfirm')} cancelLabel={tc('cancel')} />
      {state.error ? <span className="text-xs text-red-700">{te(state.error)}</span> : null}
    </form>
  );
}
