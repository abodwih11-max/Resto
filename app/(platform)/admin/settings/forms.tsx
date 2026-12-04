'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input, Textarea } from '@/components/ui/form';
import { EMPTY_STATE, type FormState } from '@/lib/owner/form-state';
import { saveBillingSettingsAction } from './actions';

export type SettingsDefaults = {
  tax_percent: string;
  payment_instructions_ar: string;
  payment_instructions_he: string;
  payment_instructions_en: string;
  admin_email: string;
};

export function BillingSettingsForm({ defaults }: { defaults: SettingsDefaults }) {
  const t = useTranslations('admin.settings');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const [state, action] = useActionState<FormState, FormData>(saveBillingSettingsAction, EMPTY_STATE);
  const error = (field: string) => (state.fields?.[field] ? te(state.fields[field]!) : null);
  const value = (field: keyof SettingsDefaults) => (typeof state.values?.[field] === 'string' ? (state.values[field] as string) : defaults[field]);
  const languages = [
    ['ar', t('instructionsAr'), 'rtl'],
    ['he', t('instructionsHe'), 'rtl'],
    ['en', t('instructionsEn'), 'ltr'],
  ] as const;

  return (
    <form action={action} className="space-y-5" noValidate data-testid="billing-settings">
      {state.done ? <Alert tone="success">{t('saved')}</Alert> : null}
      {state.error && !state.fields ? <Alert tone="error">{te(state.error)}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('taxPercent')} htmlFor="settings-tax" error={error('tax_percent')} hint={t('taxPercentHint')}>
          <Input {...fieldAria('settings-tax', error('tax_percent'), true)} name="tax_percent" inputMode="decimal" dir="ltr" defaultValue={value('tax_percent')} />
        </Field>
        <Field label={t('adminEmail')} htmlFor="settings-email" error={error('admin_email')} hint={t('adminEmailHint')}>
          <Input {...fieldAria('settings-email', error('admin_email'), true)} name="admin_email" type="email" dir="ltr" autoComplete="email" defaultValue={value('admin_email')} />
        </Field>
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-stone-800">{t('instructions')}</legend>
        <p className="text-xs text-stone-500">{t('instructionsHint')}</p>
        {error('payment_instructions') ? <p className="text-sm text-red-700">{error('payment_instructions')}</p> : null}
        {languages.map(([lang, label, dir]) => (
          <Field key={lang} label={label} htmlFor={`settings-instructions-${lang}`}>
            <Textarea
              id={`settings-instructions-${lang}`}
              name={`payment_instructions_${lang}`}
              lang={lang}
              dir={dir}
              rows={4}
              maxLength={1000}
              defaultValue={value(`payment_instructions_${lang}`)}
            />
          </Field>
        ))}
      </fieldset>
      <SubmitButton size="sm" pendingLabel={tc('saving')}>
        {t('save')}
      </SubmitButton>
    </form>
  );
}
