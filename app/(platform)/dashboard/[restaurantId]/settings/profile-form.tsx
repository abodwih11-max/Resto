'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { LocalizedField } from '@/components/owner/localized-field';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, Fieldset, Select } from '@/components/ui/form';
import { locales as allLocales, type Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import { saveRestaurantProfileAction } from '../branch-actions';

type Defaults = {
  name: Partial<Record<Locale, string>>;
  description: Partial<Record<Locale, string>>;
  enabled_locales: Locale[];
  default_locale: Locale;
  seo_title: Partial<Record<Locale, string>>;
  seo_description: Partial<Record<Locale, string>>;
};

/** The restaurant's names, short description and the languages of its page. */
export function ProfileForm({ restaurantId, defaults, link }: { restaurantId: string; defaults: Defaults; link: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<FormState, FormData>(saveRestaurantProfileAction.bind(null, restaurantId), {});
  const values = state.values;
  const enabled = values ? ((Array.isArray(values.enabled_locales) ? values.enabled_locales : []) as Locale[]) : defaults.enabled_locales;
  const main = (values && typeof values.default_locale === 'string' ? values.default_locale : defaults.default_locale) as Locale;
  const text = (prefix: string, fallback: Partial<Record<Locale, string>>) =>
    values
      ? { ar: String(values[`${prefix}_ar`] ?? ''), he: String(values[`${prefix}_he`] ?? ''), en: String(values[`${prefix}_en`] ?? '') }
      : fallback;
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
  // the fields follow the languages saved last; after changing languages, save, then fill the new ones
  const shown = defaults.enabled_locales;

  return (
    <form action={action} noValidate key={JSON.stringify(values ?? {})}>
      <Fieldset legend={t('owner.settings.restaurant')} description={t('owner.settings.restaurantHint')}>
        {state.error && !state.fields ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
        <LocalizedField
          name="name"
          label={t('owner.settings.name')}
          locales={shown}
          defaultLocale={defaults.default_locale}
          values={text('name', defaults.name)}
          required
          maxLength={100}
          error={error('name')}
        />
        <LocalizedField
          name="description"
          label={t('owner.settings.description')}
          hint={t('owner.settings.descriptionHint')}
          locales={shown}
          defaultLocale={defaults.default_locale}
          values={text('description', defaults.description)}
          multiline
          maxLength={500}
          error={error('description')}
        />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-stone-800">{t('owner.settings.languages')}</legend>
          <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-2">
            {allLocales.map((locale) => (
              <label key={locale} className="flex items-center gap-2 text-sm text-stone-800">
                <Checkbox name="enabled_locales" value={locale} defaultChecked={enabled.includes(locale)} />
                {t(`language.${locale}`)}
              </label>
            ))}
          </div>
          {error('enabled_locales') ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error('enabled_locales')}
            </p>
          ) : (
            <p className="text-xs text-stone-500">{t('owner.settings.languagesHint')}</p>
          )}
        </fieldset>
        <Field label={t('owner.settings.mainLanguage')} htmlFor="default_locale" hint={t('owner.settings.mainLanguageHint')} error={error('default_locale')}>
          <Select id="default_locale" name="default_locale" defaultValue={main} className="max-w-48">
            {allLocales.map((locale) => (
              <option key={locale} value={locale}>
                {t(`language.${locale}`)}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="space-y-4 rounded-lg border border-stone-200 p-4">
          <legend className="px-1 text-sm font-medium text-stone-800">{t('owner.settings.seo')}</legend>
          <p className="text-xs text-stone-500">{t('owner.settings.seoHint')}</p>
          <LocalizedField
            name="seo_title"
            label={t('owner.settings.seoTitle')}
            hint={t('owner.settings.seoTitleHint')}
            locales={shown}
            defaultLocale={defaults.default_locale}
            values={text('seo_title', defaults.seo_title)}
            maxLength={70}
            error={error('seo_title')}
          />
          <LocalizedField
            name="seo_description"
            label={t('owner.settings.seoDescription')}
            hint={t('owner.settings.seoDescriptionHint')}
            locales={shown}
            defaultLocale={defaults.default_locale}
            values={text('seo_description', defaults.seo_description)}
            multiline
            maxLength={160}
            error={error('seo_description')}
          />
        </fieldset>
        <div className="space-y-1">
          <p className="text-sm font-medium text-stone-800">{t('owner.settings.link')}</p>
          <p className="ltr text-sm break-all text-stone-700" dir="ltr">
            {link}
          </p>
          <p className="text-xs text-stone-500">{t('owner.settings.linkHint')}</p>
        </div>
        <div className="flex justify-end">
          <SubmitButton pendingLabel={t('common.saving')}>{t('owner.settings.saveRestaurant')}</SubmitButton>
        </div>
      </Fieldset>
    </form>
  );
}
