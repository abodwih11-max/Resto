'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useRef, useState } from 'react';
import { RestaurantBasicsFields } from '@/components/admin/restaurant-basics-fields';
import { SubmitButton } from '@/components/submit-button';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Fieldset, Input, Select } from '@/components/ui/form';
import { locales } from '@/lib/i18n/config';
import { generatePassword } from '@/lib/validation/password';
import { createRestaurantAction, type ActionState } from '../actions';

export type PlanOption = { code: string; label: string };

const TEMPLATE_OPTIONS = ['modern', 'fast_food'] as const;

export function NewRestaurantForm({ plans, urlPrefix }: { plans: PlanOption[]; urlPrefix: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<ActionState, FormData>(createRestaurantAction, {});
  const values = state.values ?? { default_locale: 'ar', enabled_locales: ['ar'], timezone: 'Asia/Jerusalem', owner_mode: 'new' };
  const [ownerMode, setOwnerMode] = useState<'new' | 'existing'>(values.owner_mode === 'existing' ? 'existing' : 'new');
  const [showPassword, setShowPassword] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
  const text = (name: string) => (typeof values[name] === 'string' ? (values[name] as string) : '');

  return (
    <form action={action} className="space-y-6" noValidate>
      {state.error ? (
        <Alert tone="error" title={state.fields ? t('admin.new.errorSummary') : undefined}>
          {state.fields ? null : t(`errors.${state.error}`)}
        </Alert>
      ) : null}

      <RestaurantBasicsFields
        values={values}
        error={error}
        urlPrefix={urlPrefix}
        template={{ value: text('template') || 'modern', options: TEMPLATE_OPTIONS }}
      />

      <Fieldset legend={t('admin.form.sectionPlan')} description={t('admin.form.sectionPlanHint')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('admin.form.plan')} htmlFor="plan_code" error={error('plan_code')}>
            <Select {...fieldAria('plan_code', error('plan_code'))} name="plan_code" defaultValue={text('plan_code') || plans[0]?.code}>
              {plans.map((plan) => (
                <option key={plan.code} value={plan.code}>
                  {plan.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('admin.form.discount')} htmlFor="discount_percent" hint={t('admin.form.discountHint')} error={error('discount_percent')}>
            <Input
              {...fieldAria('discount_percent', error('discount_percent'), true)}
              name="discount_percent"
              inputMode="decimal"
              dir="ltr"
              maxLength={6}
              defaultValue={text('discount_percent')}
            />
          </Field>
        </div>
      </Fieldset>

      <Fieldset legend={t('admin.form.sectionOwner')}>
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium text-stone-800">{t('admin.form.ownerMode')}</legend>
          <div className="flex flex-wrap gap-3">
            {(['new', 'existing'] as const).map((mode) => (
              <label key={mode} className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm has-checked:border-brand-600 has-checked:bg-brand-50">
                <input
                  type="radio"
                  name="owner_mode"
                  value={mode}
                  checked={ownerMode === mode}
                  onChange={() => setOwnerMode(mode)}
                  className="accent-brand-600"
                />
                {t(mode === 'new' ? 'admin.form.ownerNew' : 'admin.form.ownerExisting')}
              </label>
            ))}
          </div>
          {ownerMode === 'existing' ? <p className="text-xs text-stone-500">{t('admin.form.ownerExistingHint')}</p> : null}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('admin.form.ownerEmail')}
            htmlFor="owner_email"
            hint={t('admin.form.ownerEmailHint')}
            error={error('owner_email') ? `${error('owner_email')}${state.fields?.owner_email === 'EMAIL_EXISTS' ? ` ${t('admin.form.emailExistsHint')}` : ''}` : null}
          >
            <Input
              {...fieldAria('owner_email', error('owner_email'), true)}
              name="owner_email"
              type="email"
              dir="ltr"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={text('owner_email')}
            />
          </Field>

          {ownerMode === 'new' ? (
            <>
              <Field label={t('admin.form.ownerName')} htmlFor="owner_name" error={error('owner_name')}>
                <Input {...fieldAria('owner_name', error('owner_name'))} name="owner_name" autoComplete="off" maxLength={100} defaultValue={text('owner_name')} />
              </Field>
              <Field label={t('admin.form.ownerUsername')} htmlFor="owner_username" hint={t('admin.form.ownerUsernameHint')} error={error('owner_username')}>
                <Input
                  {...fieldAria('owner_username', error('owner_username'), true)}
                  name="owner_username"
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={30}
                  defaultValue={text('owner_username')}
                />
              </Field>
              <Field label={t('admin.form.ownerPhone')} htmlFor="owner_phone" hint={t('common.optional')} error={error('owner_phone')}>
                <Input
                  {...fieldAria('owner_phone', error('owner_phone'), true)}
                  name="owner_phone"
                  type="tel"
                  inputMode="tel"
                  dir="ltr"
                  autoComplete="off"
                  placeholder="+972…"
                  defaultValue={text('owner_phone')}
                />
              </Field>
              <Field label={t('admin.form.ownerPassword')} htmlFor="owner_password" hint={t('admin.form.ownerPasswordHint')} error={error('owner_password')}>
                <div className="flex gap-2">
                  <Input
                    {...fieldAria('owner_password', error('owner_password'), true)}
                    ref={passwordRef}
                    name="owner_password"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="new-password"
                    className="font-mono"
                  />
                  <Button
                    variant="outline"
                    aria-label={showPassword ? t('admin.form.hidePassword') : t('admin.form.showPassword')}
                    onClick={() => setShowPassword((shown) => !shown)}
                  >
                    {showPassword ? t('common.hide') : t('common.show')}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (passwordRef.current) passwordRef.current.value = generatePassword();
                      setShowPassword(true);
                    }}
                  >
                    {t('common.generate')}
                  </Button>
                </div>
              </Field>
              <Field label={t('admin.form.ownerLocale')} htmlFor="owner_locale">
                <Select id="owner_locale" name="owner_locale" defaultValue={text('owner_locale')}>
                  <option value="">{t('admin.form.defaultLocale')}</option>
                  {locales.map((locale) => (
                    <option key={locale} value={locale}>
                      {t(`language.${locale}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          ) : null}
        </div>
      </Fieldset>

      <div className="flex justify-end">
        <SubmitButton size="lg" pendingLabel={t('admin.new.submitting')}>
          {t('admin.new.submit')}
        </SubmitButton>
      </div>
    </form>
  );
}
