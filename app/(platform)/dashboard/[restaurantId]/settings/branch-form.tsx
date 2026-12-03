'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { LocalizedField } from '@/components/owner/localized-field';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Fieldset, Input } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import { saveBranchSettingsAction } from '../branch-actions';

type Defaults = {
  whatsapp_e164: string;
  address: Partial<Record<Locale, string>>;
  prep_minutes: string;
  min_order: string;
  accepts_delivery: boolean;
  accepts_pickup: boolean;
};

/** How customers reach the branch and how it takes orders. */
export function BranchForm({
  restaurantId,
  branchId,
  locales,
  defaultLocale,
  currency,
  defaults,
}: {
  restaurantId: string;
  branchId: string;
  locales: Locale[];
  defaultLocale: Locale;
  currency: string;
  defaults: Defaults;
}) {
  const t = useTranslations();
  const [state, action] = useActionState<FormState, FormData>(saveBranchSettingsAction.bind(null, restaurantId, branchId), {});
  const values = state.values;
  const text = (name: string, fallback: string) => (values ? String(values[name] ?? '') : fallback);
  const checked = (name: string, fallback: boolean) => (values ? values[name] === 'on' : fallback);
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };

  return (
    <form action={action} noValidate key={JSON.stringify(values ?? {})}>
      <Fieldset legend={t('owner.settings.branch')} description={t('owner.settings.branchHint')}>
        {state.error && !state.fields ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
        <Field label={t('owner.settings.whatsapp')} htmlFor="whatsapp_e164" hint={t('owner.settings.whatsappHint')} error={error('whatsapp_e164')}>
          <Input
            {...fieldAria('whatsapp_e164', error('whatsapp_e164'), true)}
            name="whatsapp_e164"
            type="tel"
            inputMode="tel"
            dir="ltr"
            className="max-w-64"
            defaultValue={text('whatsapp_e164', defaults.whatsapp_e164)}
          />
        </Field>
        <LocalizedField
          name="address"
          label={t('owner.settings.address')}
          locales={locales}
          defaultLocale={defaultLocale}
          values={values ? { ar: text('address_ar', ''), he: text('address_he', ''), en: text('address_en', '') } : defaults.address}
          maxLength={200}
          error={error('address')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('owner.settings.prepMinutes')} htmlFor="prep_minutes" hint={t('owner.settings.prepMinutesHint')} error={error('prep_minutes')}>
            <Input
              {...fieldAria('prep_minutes', error('prep_minutes'), true)}
              name="prep_minutes"
              inputMode="numeric"
              dir="ltr"
              className="max-w-28"
              defaultValue={text('prep_minutes', defaults.prep_minutes)}
            />
          </Field>
          <Field label={t('owner.settings.minOrder', { currency })} htmlFor="min_order" hint={t('owner.settings.minOrderHint')} error={error('min_order')}>
            <Input
              {...fieldAria('min_order', error('min_order'), true)}
              name="min_order"
              inputMode="decimal"
              dir="ltr"
              className="max-w-28"
              defaultValue={text('min_order', defaults.min_order)}
            />
          </Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-stone-800">{t('owner.settings.orderTypes')}</legend>
          <div className="flex min-h-10 flex-wrap items-center gap-x-6 gap-y-2">
            <label className="flex items-center gap-2 text-sm text-stone-800">
              <Checkbox name="accepts_delivery" defaultChecked={checked('accepts_delivery', defaults.accepts_delivery)} />
              {t('owner.settings.delivery')}
            </label>
            <label className="flex items-center gap-2 text-sm text-stone-800">
              <Checkbox name="accepts_pickup" defaultChecked={checked('accepts_pickup', defaults.accepts_pickup)} />
              {t('owner.settings.pickup')}
            </label>
          </div>
          {error('order_types') ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error('order_types')}
            </p>
          ) : null}
        </fieldset>
        <div className="flex justify-end">
          <SubmitButton pendingLabel={t('common.saving')}>{t('owner.settings.saveBranch')}</SubmitButton>
        </div>
      </Fieldset>
    </form>
  );
}
