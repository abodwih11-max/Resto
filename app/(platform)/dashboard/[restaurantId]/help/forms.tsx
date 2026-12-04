'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useEffect, useRef } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Alert } from '@/components/ui/display';
import { Field, fieldAria, Input, Textarea } from '@/components/ui/form';
import { EMPTY_STATE, type FormState } from '@/lib/owner/form-state';
import { openTicketAction } from './actions';

export function SupportForm({ restaurantId }: { restaurantId: string }) {
  const t = useTranslations('owner.help');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const [state, action] = useActionState<FormState, FormData>(openTicketAction.bind(null, restaurantId), EMPTY_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.done) formRef.current?.reset();
  }, [state]);
  const error = (field: string) => (state.fields?.[field] ? te(state.fields[field]!) : null);
  const value = (field: string) => (typeof state.values?.[field] === 'string' ? (state.values[field] as string) : '');

  return (
    <form ref={formRef} action={action} className="space-y-4" noValidate data-testid="support-form">
      {state.done ? <Alert tone="success">{t('sent')}</Alert> : null}
      {state.error && !state.fields ? <Alert tone="error">{te(state.error)}</Alert> : null}
      <Field label={t('subject')} htmlFor="support-subject" error={error('subject')}>
        <Input {...fieldAria('support-subject', error('subject'))} name="subject" maxLength={150} dir="auto" defaultValue={value('subject')} />
      </Field>
      <Field label={t('message')} htmlFor="support-body" error={error('body')} hint={t('messageHint')}>
        <Textarea {...fieldAria('support-body', error('body'), true)} name="body" rows={5} maxLength={5000} dir="auto" defaultValue={value('body')} />
      </Field>
      <SubmitButton size="sm" pendingLabel={tc('processing')}>
        {t('send')}
      </SubmitButton>
    </form>
  );
}
