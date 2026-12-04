'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Input } from '@/components/ui/form';
import { EMPTY_STATE, type FormState } from '@/lib/owner/form-state';
import { savePlanAction } from './actions';

export type PlanDefaults = {
  code: string;
  name_ar: string;
  name_he: string;
  name_en: string;
  setup_fee: string;
  monthly_price: string;
  yearly_price: string;
  trial_days: string;
  overdue_days: string;
  grace_days: string;
  ai_monthly_limit_usd: string;
  is_public: boolean;
  is_active: boolean;
};

export const NEW_PLAN: PlanDefaults = {
  code: '',
  name_ar: '',
  name_he: '',
  name_en: '',
  setup_fee: '0',
  monthly_price: '',
  yearly_price: '',
  trial_days: '0',
  overdue_days: '3',
  grace_days: '7',
  ai_monthly_limit_usd: '5',
  is_public: false,
  is_active: true,
};

/** A plan's form, opened from its button; it closes itself once saved. */
export function PlanForm({ planId, defaults, openLabel, currencySign }: { planId: string | null; defaults: PlanDefaults; openLabel: string; currencySign: string }) {
  const t = useTranslations('admin.plans');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<FormState, FormData>(async (prev, formData) => {
    const next = await savePlanAction(planId, prev, formData);
    if (next.done) setOpen(false);
    return next;
  }, EMPTY_STATE);
  const error = (field: string) => (state.fields?.[field] ? te(state.fields[field]!) : null);
  const value = (field: keyof PlanDefaults) => {
    const v = state.values?.[field];
    return typeof v === 'string' ? v : String(defaults[field]);
  };
  const checked = (field: 'is_public' | 'is_active') => (state.values ? state.values[field] === 'on' : defaults[field]);
  const id = (name: string) => `plan-${planId ?? 'new'}-${name}`;

  if (!open) {
    return (
      <div className="space-y-3">
        {state.done ? <Alert tone="success">{t('saved')}</Alert> : null}
        <Button variant={planId ? 'outline' : 'primary'} size="sm" onClick={() => setOpen(true)}>
          {openLabel}
        </Button>
      </div>
    );
  }

  const text = (name: keyof PlanDefaults, label: string, extra: { hint?: string; numeric?: boolean; decimal?: boolean } = {}) => (
    <Field label={label} htmlFor={id(name)} error={error(name)} hint={extra.hint}>
      <Input
        {...fieldAria(id(name), error(name), extra.hint)}
        name={name}
        dir={extra.numeric || extra.decimal || name === 'code' ? 'ltr' : undefined}
        inputMode={extra.decimal ? 'decimal' : extra.numeric ? 'numeric' : undefined}
        defaultValue={value(name)}
      />
    </Field>
  );

  return (
    <form action={action} className="space-y-4 rounded-lg border border-stone-200 bg-stone-50 p-4" noValidate data-testid="plan-form">
      {state.error && !state.fields ? <Alert tone="error">{te(state.error)}</Alert> : null}
      {planId === null ? text('code', t('code'), { hint: t('codeHint') }) : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t('nameAr')} htmlFor={id('name_ar')} error={error('name')}>
          <Input {...fieldAria(id('name_ar'), error('name'))} name="name_ar" lang="ar" dir="rtl" maxLength={80} defaultValue={value('name_ar')} />
        </Field>
        <Field label={t('nameHe')} htmlFor={id('name_he')} hint={tc('optional')}>
          <Input {...fieldAria(id('name_he'), null, true)} name="name_he" lang="he" dir="rtl" maxLength={80} defaultValue={value('name_he')} />
        </Field>
        <Field label={t('nameEn')} htmlFor={id('name_en')} hint={tc('optional')}>
          <Input {...fieldAria(id('name_en'), null, true)} name="name_en" lang="en" dir="ltr" maxLength={80} defaultValue={value('name_en')} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {text('setup_fee', `${t('setupFee')} (${currencySign})`, { decimal: true })}
        {text('monthly_price', `${t('monthlyPrice')} (${currencySign})`, { decimal: true })}
        {text('yearly_price', `${t('yearlyPrice')} (${currencySign})`, { decimal: true, hint: tc('optional') })}
        {text('trial_days', t('trialDays'), { numeric: true, hint: t('trialDaysHint') })}
        {text('overdue_days', t('overdueDays'), { numeric: true })}
        {text('grace_days', t('graceDays'), { numeric: true })}
        {text('ai_monthly_limit_usd', t('aiLimit'), { decimal: true, hint: t('aiLimitHint') })}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-stone-800">
        <label className="flex items-center gap-2">
          <Checkbox name="is_public" defaultChecked={checked('is_public')} />
          {t('isPublic')}
        </label>
        <label className="flex items-center gap-2">
          <Checkbox name="is_active" defaultChecked={checked('is_active')} />
          {t('isActive')}
        </label>
      </div>
      <p className="text-xs text-stone-500">{t('pricesHint')}</p>
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="sm" pendingLabel={tc('saving')}>
          {t('save')}
        </SubmitButton>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          {tc('cancel')}
        </Button>
      </div>
    </form>
  );
}
