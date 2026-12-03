'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useEffect, useRef, useState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Input, Textarea } from '@/components/ui/form';
import { isolateLtr } from '@/lib/i18n/format';
import { generatePassword } from '@/lib/validation/password';
import {
  addNoteAction,
  cancelSubscriptionAction,
  grantTrialAction,
  sendOwnerResetAction,
  setOwnerPasswordAction,
  type ActionState,
} from '../actions';

function useFieldError(state: ActionState) {
  const t = useTranslations();
  return (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
}

function GeneralError({ state }: { state: ActionState }) {
  const t = useTranslations();
  if (!state.error || state.fields) return null;
  return <Alert tone="error">{t(`errors.${state.error}`)}</Alert>;
}

export function NoteForm({ restaurantId }: { restaurantId: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<ActionState, FormData>(addNoteAction.bind(null, restaurantId), {});
  const error = useFieldError(state);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="space-y-3" noValidate>
      <GeneralError state={state} />
      <Field label={t('admin.profile.sectionNotes')} htmlFor="note-body" error={error('body')} className="[&>label]:sr-only">
        <Textarea
          {...fieldAria('note-body', error('body'))}
          name="body"
          rows={3}
          maxLength={5000}
          placeholder={t('admin.profile.notePlaceholder')}
          defaultValue={typeof state.values?.body === 'string' ? state.values.body : ''}
        />
      </Field>
      <SubmitButton size="sm" variant="secondary" pendingLabel={t('common.saving')}>
        {t('admin.profile.addNote')}
      </SubmitButton>
    </form>
  );
}

export function TrialForm({ restaurantId }: { restaurantId: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<ActionState, FormData>(grantTrialAction.bind(null, restaurantId), {});
  const error = useFieldError(state);
  if (state.done) return <Alert tone="success">{t('admin.profile.trialGranted')}</Alert>;
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <GeneralError state={state} />
      <Field label={t('admin.profile.trialDays')} htmlFor="trial-days" error={error('days')}>
        <Input
          {...fieldAria('trial-days', error('days'))}
          name="days"
          inputMode="numeric"
          dir="ltr"
          maxLength={2}
          className="w-24"
          defaultValue={typeof state.values?.days === 'string' ? state.values.days : '14'}
        />
      </Field>
      <SubmitButton variant="outline" pendingLabel={t('common.processing')}>
        {t('admin.profile.grantTrial')}
      </SubmitButton>
    </form>
  );
}

export function CancelForm({ restaurantId }: { restaurantId: string }) {
  const t = useTranslations();
  const [state, action] = useActionState<ActionState, FormData>(cancelSubscriptionAction.bind(null, restaurantId), {});
  const [open, setOpen] = useState(false);
  const error = useFieldError(state);
  if (state.done) return <Alert tone="success">{t('admin.profile.subscriptionCancelled')}</Alert>;
  if (!open) {
    return (
      <Button variant="ghost" size="sm" className="text-red-700 hover:bg-red-50" onClick={() => setOpen(true)}>
        {t('admin.profile.cancelSubscription')}
      </Button>
    );
  }
  return (
    <form action={action} className="space-y-3 rounded-lg border border-red-200 bg-red-50/50 p-4" noValidate>
      <p className="text-sm text-red-800">{t('admin.profile.cancelHint')}</p>
      <GeneralError state={state} />
      <Field label={t('admin.profile.cancelReason')} htmlFor="cancel-reason" error={error('reason')}>
        <Input
          {...fieldAria('cancel-reason', error('reason'))}
          name="reason"
          maxLength={300}
          defaultValue={typeof state.values?.reason === 'string' ? state.values.reason : ''}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm text-stone-800">
        <Checkbox name="confirm" value="yes" aria-invalid={error('confirm') ? true : undefined} />
        {t('admin.profile.cancelConfirm')}
      </label>
      <div className="flex gap-2">
        <SubmitButton variant="danger" size="sm" pendingLabel={t('common.processing')}>
          {t('admin.profile.cancelSubscription')}
        </SubmitButton>
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

/** Password tools for one owner account: set a new password now, or email a reset link. */
export function OwnerAccountActions({ restaurantId, userId }: { restaurantId: string; userId: string }) {
  const t = useTranslations();
  const [setState, setAction] = useActionState<ActionState, FormData>(setOwnerPasswordAction.bind(null, restaurantId, userId), {});
  const [resetState, resetAction] = useActionState<ActionState>(sendOwnerResetAction.bind(null, restaurantId, userId), {});
  const [open, setOpen] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const error = useFieldError(setState);
  const fieldId = `password-${userId}`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {t('admin.profile.setPassword')}
        </Button>
        <form action={resetAction}>
          <SubmitButton variant="ghost" size="sm" pendingLabel={t('common.processing')}>
            {t('admin.profile.sendReset')}
          </SubmitButton>
        </form>
      </div>
      {resetState.done ? <Alert tone="success">{t('admin.profile.resetSent', { email: isolateLtr(resetState.email ?? '') })}</Alert> : null}
      {resetState.error ? <Alert tone="error">{t(`errors.${resetState.error}`)}</Alert> : null}
      {open ? (
        setState.done ? (
          <Alert tone="success">{t('admin.profile.passwordSet')}</Alert>
        ) : (
          <form action={setAction} className="space-y-3 rounded-lg border border-stone-200 bg-stone-50 p-4" noValidate>
            <p className="text-sm text-stone-600">{t('admin.profile.setPasswordHint')}</p>
            <GeneralError state={setState} />
            <Field label={t('admin.profile.newPassword')} htmlFor={fieldId} error={error('password')}>
              <div className="flex gap-2">
                <Input {...fieldAria(fieldId, error('password'))} ref={passwordRef} name="password" type="text" dir="ltr" autoComplete="new-password" className="font-mono" />
                <Button
                  variant="outline"
                  onClick={() => {
                    if (passwordRef.current) passwordRef.current.value = generatePassword();
                  }}
                >
                  {t('common.generate')}
                </Button>
              </div>
            </Field>
            <SubmitButton size="sm" pendingLabel={t('common.saving')}>
              {t('admin.profile.setPassword')}
            </SubmitButton>
          </form>
        )
      ) : null}
    </div>
  );
}
