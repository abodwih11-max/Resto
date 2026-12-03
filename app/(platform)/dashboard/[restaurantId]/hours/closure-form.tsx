'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { LocalizedField } from '@/components/owner/localized-field';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import { addClosureAction } from '../branch-actions';

/** A planned closed period (a holiday), in the branch's own time zone. */
export function ClosureForm({
  restaurantId,
  branchId,
  locales,
  defaultLocale,
  defaults,
}: {
  restaurantId: string;
  branchId: string;
  locales: Locale[];
  defaultLocale: Locale;
  defaults: { starts_at: string; ends_at: string };
}) {
  const t = useTranslations();
  const [state, action] = useActionState<FormState, FormData>(addClosureAction.bind(null, restaurantId, branchId), {});
  const values = state.values;
  const text = (name: string, fallback = '') => (values && typeof values[name] === 'string' ? (values[name] as string) : fallback);
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
  return (
    <form action={action} className="space-y-4" noValidate key={JSON.stringify(values ?? {})}>
      {state.error && !state.fields ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('owner.closures.from')} htmlFor="starts_at" error={error('starts_at')}>
          <Input {...fieldAria('starts_at', error('starts_at'))} type="datetime-local" name="starts_at" dir="ltr" defaultValue={text('starts_at', defaults.starts_at)} />
        </Field>
        <Field label={t('owner.closures.to')} htmlFor="ends_at" error={error('ends_at')}>
          <Input {...fieldAria('ends_at', error('ends_at'))} type="datetime-local" name="ends_at" dir="ltr" defaultValue={text('ends_at', defaults.ends_at)} />
        </Field>
      </div>
      <LocalizedField
        name="reason"
        label={t('owner.closures.reason')}
        hint={t('owner.closures.reasonHint')}
        placeholder={t('owner.closures.reasonPlaceholder')}
        locales={locales}
        defaultLocale={defaultLocale}
        values={{ ar: text('reason_ar'), he: text('reason_he'), en: text('reason_en') }}
        maxLength={200}
        error={error('reason')}
      />
      <div className="flex justify-end">
        <SubmitButton pendingLabel={t('common.saving')} variant="outline">
          {t('owner.closures.add')}
        </SubmitButton>
      </div>
    </form>
  );
}
