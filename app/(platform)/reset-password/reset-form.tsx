'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input } from '@/components/ui/form';
import { resetPasswordAction, type ResetState } from './actions';

export function ResetForm() {
  const t = useTranslations();
  const [state, action] = useActionState<ResetState, FormData>(resetPasswordAction, {});
  const message = state.error ? t(`errors.${state.error}`) : null;

  return (
    <form action={action} className="space-y-4" noValidate>
      {message && !state.field ? <Alert tone="error">{message}</Alert> : null}
      <Field label={t('auth.reset.password')} htmlFor="password" error={state.field === 'password' ? message : null}>
        <Input
          {...fieldAria('password', state.field === 'password')}
          name="password"
          type="password"
          autoComplete="new-password"
          dir="ltr"
          required
          minLength={10}
        />
      </Field>
      <Field label={t('auth.reset.confirm')} htmlFor="confirm" error={state.field === 'confirm' ? message : null}>
        <Input {...fieldAria('confirm', state.field === 'confirm')} name="confirm" type="password" autoComplete="new-password" dir="ltr" required />
      </Field>
      <SubmitButton className="w-full" pendingLabel={t('auth.reset.submitting')}>
        {t('auth.reset.submit')}
      </SubmitButton>
    </form>
  );
}
