'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { LocalizedField } from '@/components/owner/localized-field';
import { SubmitButton } from '@/components/submit-button';
import { LinkButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Input } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import { saveZoneAction } from '../../branch-actions';

type Props = {
  restaurantId: string;
  branchId: string;
  zoneId: string | null;
  locales: Locale[];
  defaultLocale: Locale;
  currency: string;
  defaults: { name: Partial<Record<Locale, string>>; fee: string; min_order: string; is_active: boolean };
  cancelHref: string;
};

export function ZoneForm({ restaurantId, branchId, zoneId, locales, defaultLocale, currency, defaults, cancelHref }: Props) {
  const t = useTranslations();
  const [state, action] = useActionState<FormState, FormData>(saveZoneAction.bind(null, restaurantId, branchId, zoneId), {});
  const values = state.values;
  const text = (name: string, fallback: string) => (values ? String(values[name] ?? '') : fallback);
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
  const name = values ? { ar: text('name_ar', ''), he: text('name_he', ''), en: text('name_en', '') } : defaults.name;

  return (
    <form action={action} className="space-y-5 rounded-xl border border-stone-200 bg-white p-4 sm:p-6" noValidate key={JSON.stringify(values ?? {})}>
      {state.error && !state.fields ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
      <LocalizedField
        name="name"
        label={t('owner.zone.name')}
        placeholder={t('owner.zone.namePlaceholder')}
        locales={locales}
        defaultLocale={defaultLocale}
        values={name}
        required
        maxLength={60}
        error={error('name')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('owner.zone.fee', { currency })} htmlFor="fee" hint={t('owner.zone.feeHint')} error={error('fee')}>
          <Input {...fieldAria('fee', error('fee'), true)} name="fee" inputMode="decimal" dir="ltr" className="max-w-32" defaultValue={text('fee', defaults.fee)} />
        </Field>
        <Field label={t('owner.zone.minOrder', { currency })} htmlFor="min_order" hint={t('owner.zone.minOrderHint')} error={error('min_order')}>
          <Input
            {...fieldAria('min_order', error('min_order'), true)}
            name="min_order"
            inputMode="decimal"
            dir="ltr"
            className="max-w-32"
            defaultValue={text('min_order', defaults.min_order)}
          />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-stone-800">
        <Checkbox name="is_active" defaultChecked={values ? values.is_active === 'on' : defaults.is_active} />
        {t('owner.zone.active')}
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <LinkButton href={cancelHref} variant="ghost">
          {t('common.cancel')}
        </LinkButton>
        <SubmitButton pendingLabel={t('common.saving')}>{t('owner.zone.save')}</SubmitButton>
      </div>
    </form>
  );
}
