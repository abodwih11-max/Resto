'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input } from '@/components/ui/form';
import { startEnrollmentAction, verifyMfaAction, type EnrollState, type VerifyState } from './actions';

function CodeForm({ factorId, next, submitLabel }: { factorId: string; next: string; submitLabel: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<VerifyState, FormData>(verifyMfaAction, {});
  const message = state.error ? t(`errors.${state.error}`) : null;
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="factor_id" value={factorId} />
      <input type="hidden" name="next" value={next} />
      <Field label={t('auth.mfa.code')} htmlFor="code" error={message}>
        <Input
          {...fieldAria('code', message)}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          dir="ltr"
          className="text-center text-lg tracking-[0.5em]"
          required
          autoFocus
        />
      </Field>
      <SubmitButton className="w-full" pendingLabel={t('auth.mfa.verifying')}>
        {submitLabel}
      </SubmitButton>
    </form>
  );
}

/** Second sign-in step for an admin who already set up an authenticator app. */
export function MfaChallengeForm({ factorId, next }: { factorId: string; next: string }) {
  const t = useTranslations('auth.mfa');
  return <CodeForm factorId={factorId} next={next} submitLabel={t('confirm')} />;
}

/** First sign-in of an admin: add the account to an authenticator app, then confirm a code. */
export function MfaEnrollForm({ next }: { next: string }) {
  const t = useTranslations();
  const [state, start] = useActionState<EnrollState>(startEnrollmentAction, {});

  if (!state.enrollment) {
    return (
      <form action={start} className="space-y-4">
        {state.error ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
        <SubmitButton className="w-full" pendingLabel={t('auth.mfa.starting')}>
          {t('auth.mfa.start')}
        </SubmitButton>
      </form>
    );
  }

  const { factorId, qrCode, secret } = state.enrollment;
  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <p className="text-sm font-medium text-stone-800">{t('auth.mfa.scan')}</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- an inline data: SVG from Supabase Auth */}
        <img src={qrCode} alt={t('auth.mfa.qrAlt')} width={180} height={180} className="mx-auto rounded-lg border border-stone-200 bg-white p-2" />
        <p className="text-xs text-stone-500">{t('auth.mfa.manual')}</p>
        <code data-testid="totp-secret" className="ltr block rounded-md bg-stone-100 px-3 py-2 text-center font-mono text-sm break-all select-all">
          {secret}
        </code>
      </div>
      <div className="space-y-3">
        <p className="text-sm font-medium text-stone-800">{t('auth.mfa.enterCode')}</p>
        <CodeForm factorId={factorId} next={next} submitLabel={t('auth.mfa.verify')} />
      </div>
    </div>
  );
}
