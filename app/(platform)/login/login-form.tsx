'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input } from '@/components/ui/form';
import { loginAction, type LoginState } from './actions';

export function LoginForm({ next }: { next: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<LoginState, FormData>(loginAction, {});

  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next} />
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
      <Field label={t('auth.login.password')} htmlFor="password">
        <Input {...fieldAria('password', state.error === 'REQUIRED')} name="password" type="password" autoComplete="current-password" dir="ltr" required />
      </Field>
      <SubmitButton className="w-full" pendingLabel={t('auth.login.submitting')}>
        {t('auth.login.submit')}
      </SubmitButton>
    </form>
  );
}
