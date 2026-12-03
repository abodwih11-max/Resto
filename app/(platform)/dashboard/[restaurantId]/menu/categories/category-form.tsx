'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { ConfirmButton } from '@/components/owner/confirm-button';
import { LocalizedField } from '@/components/owner/localized-field';
import { SubmitButton } from '@/components/submit-button';
import { LinkButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import { deleteCategoryAction, saveCategoryAction } from '../actions';

type Props = {
  restaurantId: string;
  categoryId: string | null;
  locales: Locale[];
  defaultLocale: Locale;
  defaults: { name: Partial<Record<Locale, string>>; is_visible: boolean };
  cancelHref: string;
};

export function CategoryForm({ restaurantId, categoryId, locales, defaultLocale, defaults, cancelHref }: Props) {
  const t = useTranslations();
  const [state, action] = useActionState<FormState, FormData>(saveCategoryAction.bind(null, restaurantId, categoryId), {});
  const [deleteState, deleteAction] = useActionState<FormState>(
    deleteCategoryAction.bind(null, restaurantId, categoryId ?? ''),
    {},
  );
  const values = state.values;
  const name = values
    ? { ar: String(values.name_ar ?? ''), he: String(values.name_he ?? ''), en: String(values.name_en ?? '') }
    : defaults.name;
  const visible = values ? values.is_visible === 'on' : defaults.is_visible;
  const nameError = state.fields?.name ? t(`errors.${state.fields.name}`) : null;

  return (
    <div className="space-y-6">
      <form action={action} className="space-y-5 rounded-xl border border-stone-200 bg-white p-4 sm:p-6" noValidate>
        {state.error && !state.fields ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
        <LocalizedField
          // remount with the values sent back after an error
          key={JSON.stringify(name)}
          name="name"
          label={t('owner.category.name')}
          placeholder={t('owner.category.namePlaceholder')}
          locales={locales}
          defaultLocale={defaultLocale}
          values={name}
          required
          maxLength={80}
          error={nameError}
        />
        <label className="flex items-center gap-2 text-sm text-stone-800">
          <Checkbox name="is_visible" defaultChecked={visible} key={String(visible)} />
          {t('owner.category.visible')}
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <LinkButton href={cancelHref} variant="ghost">
            {t('common.cancel')}
          </LinkButton>
          <SubmitButton pendingLabel={t('common.saving')}>{t('owner.category.save')}</SubmitButton>
        </div>
      </form>

      {categoryId ? (
        <form action={deleteAction} className="space-y-2 rounded-xl border border-red-200 bg-white p-4 sm:p-6">
          <p className="text-sm font-medium text-stone-900">{t('owner.category.deleteTitle')}</p>
          <p className="text-xs text-stone-500">{t('owner.category.deleteHint')}</p>
          {deleteState.error ? <Alert tone="error">{t(`errors.${deleteState.error}`)}</Alert> : null}
          <ConfirmButton
            label={t('owner.category.delete')}
            confirmLabel={t('owner.common.confirmDelete')}
            cancelLabel={t('common.cancel')}
          />
        </form>
      ) : null}
    </div>
  );
}
