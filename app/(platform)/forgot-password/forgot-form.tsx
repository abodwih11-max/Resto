'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input } from '@/components/ui/form';
import { forgotPasswordAction, type ForgotState } from './actions';

export function ForgotForm() {
  const t = useTranslations();
  const [state, action] = useActionState<ForgotState, FormData>(forgotPasswordAction, {});

  if (state.sent) {
    return (
      <Alert tone="success" title={t('auth.forgot.sentTitle')}>
        {t('auth.forgot.sentBody')}
      </Alert>
    );
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.error ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
      <Field label={t('auth.login.identifier')} htmlFor="identifier">
        <Input
          {...fieldAria('identifier', state.error === 'REQUIRED')}
          name="identifier"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          dir="ltr"
          required
          defaultValue={state.identifier}
        />
      </Field>
      <SubmitButton className="w-full" pendingLabel={t('auth.forgot.submitting')}>
        {t('auth.forgot.submit')}
      </SubmitButton>
    </form>
  );
}
