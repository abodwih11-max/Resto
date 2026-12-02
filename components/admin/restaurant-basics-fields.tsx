'use client';

import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, fieldAria, Fieldset, Input, Select } from '@/components/ui/form';
import { locales } from '@/lib/i18n/config';
import { suggestSlug } from '@/lib/validation/slug';

export const TIMEZONE_OPTIONS = ['Asia/Jerusalem', 'Asia/Hebron', 'Asia/Gaza'] as const;

type Values = Record<string, string | string[] | undefined>;

/**
 * Restaurant names, link, languages and the main branch contact: shared by the "new restaurant"
 * and "edit restaurant" forms. Uncontrolled inputs; defaults come from `values`, which the Server
 * Action sends back after a validation error.
 */
export function RestaurantBasicsFields({
  values,
  error,
  urlPrefix,
  template,
}: {
  values: Values;
  error: (field: string) => string | null;
  urlPrefix: string;
  template?: { value: string; options: readonly string[] };
}) {
  const t = useTranslations();
  const slugRef = useRef<HTMLInputElement>(null);
  const nameEnRef = useRef<HTMLInputElement>(null);
  const text = (name: string) => (typeof values[name] === 'string' ? (values[name] as string) : '');
  const enabled = Array.isArray(values.enabled_locales) ? values.enabled_locales : [];

  return (
    <>
      <Fieldset legend={t('admin.form.sectionRestaurant')} description={t('admin.form.sectionRestaurantHint')}>
        <div className="grid gap-4 sm:grid-cols-3">
          {locales.map((locale) => (
            <Field key={locale} label={t(`admin.form.name${locale === 'ar' ? 'Ar' : locale === 'he' ? 'He' : 'En'}`)} htmlFor={`name_${locale}`}>
              <Input
                {...fieldAria(`name_${locale}`, error('name'))}
                ref={locale === 'en' ? nameEnRef : undefined}
                name={`name_${locale}`}
                lang={locale}
                dir={locale === 'en' ? 'ltr' : 'rtl'}
                maxLength={100}
                defaultValue={text(`name_${locale}`)}
              />
            </Field>
          ))}
        </div>
        {error('name') ? (
          <p role="alert" className="-mt-2 text-xs font-medium text-red-600">
            {error('name')}
          </p>
        ) : null}

        <Field label={t('admin.form.slug')} htmlFor="slug" hint={t('admin.form.slugHint')} error={error('slug')}>
          <div className="flex flex-wrap items-stretch gap-2">
            <div className="ltr flex min-w-0 flex-1 items-stretch overflow-hidden rounded-lg border border-stone-300 bg-white focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-600/20">
              <span className="flex items-center bg-stone-100 px-3 text-sm text-stone-500 select-none">{urlPrefix}</span>
              <input
                {...fieldAria('slug', error('slug'), true)}
                ref={slugRef}
                name="slug"
                dir="ltr"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={40}
                defaultValue={text('slug')}
                className="h-10 min-w-0 flex-1 px-3 text-sm outline-none"
              />
            </div>
            <Button
              variant="outline"
              onClick={() => {
                const suggestion = suggestSlug(nameEnRef.current?.value ?? '');
                if (suggestion && slugRef.current) slugRef.current.value = suggestion;
              }}
            >
              {t('admin.form.suggestSlug')}
            </Button>
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('admin.form.defaultLocale')} htmlFor="default_locale" error={error('default_locale')}>
            <Select {...fieldAria('default_locale', error('default_locale'))} name="default_locale" defaultValue={text('default_locale') || 'ar'}>
              {locales.map((locale) => (
                <option key={locale} value={locale}>
                  {t(`language.${locale}`)}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium text-stone-800">{t('admin.form.enabledLocales')}</legend>
            {/* min-h, not h: on a phone the three boxes wrap onto a second line */}
            <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-2">
              {locales.map((locale) => (
                <label key={locale} className="inline-flex items-center gap-2 text-sm">
                  <Checkbox name="enabled_locales" value={locale} defaultChecked={enabled.includes(locale)} />
                  {t(`language.${locale}`)}
                </label>
              ))}
            </div>
            {error('enabled_locales') ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error('enabled_locales')}
              </p>
            ) : null}
          </fieldset>
        </div>

        {template ? (
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium text-stone-800">{t('admin.form.template')}</legend>
            <div className="flex flex-wrap gap-3">
              {template.options.map((option) => (
                <label key={option} className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm has-checked:border-brand-600 has-checked:bg-brand-50">
                  <input type="radio" name="template" value={option} defaultChecked={template.value === option} className="accent-brand-600" />
                  {t(`templates.${option as 'modern' | 'fast_food'}`)}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
      </Fieldset>

      <Fieldset legend={t('admin.form.sectionBranch')} description={t('admin.form.sectionBranchHint')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('admin.form.whatsapp')} htmlFor="whatsapp_e164" hint={t('admin.form.whatsappHint')} error={error('whatsapp_e164')}>
            <Input
              {...fieldAria('whatsapp_e164', error('whatsapp_e164'), true)}
              name="whatsapp_e164"
              type="tel"
              inputMode="tel"
              dir="ltr"
              autoComplete="off"
              placeholder="+972…"
              defaultValue={text('whatsapp_e164')}
            />
          </Field>
          <Field label={t('admin.form.timezone')} htmlFor="timezone" error={error('timezone')}>
            <Select {...fieldAria('timezone', error('timezone'))} name="timezone" defaultValue={text('timezone') || 'Asia/Jerusalem'}>
              {TIMEZONE_OPTIONS.map((zone) => (
                <option key={zone} value={zone}>
                  {t(`timezones.${zone}`)} ({zone})
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Fieldset>
    </>
  );
}
