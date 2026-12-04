'use client';

import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { Select } from '@/components/ui/form';
import { TICKET_STATUSES, type TicketStatus } from '@/lib/db/types';
import { EMPTY_STATE, type FormState } from '@/lib/owner/form-state';
import { setTicketStatusAction } from './actions';

export function TicketStatusForm({ ticketId, status }: { ticketId: string; status: TicketStatus }) {
  const t = useTranslations('admin.support');
  const ts = useTranslations('ticketStatus');
  const te = useTranslations('errors');
  const tc = useTranslations('common');
  const [state, action] = useActionState<FormState, FormData>(setTicketStatusAction.bind(null, ticketId), EMPTY_STATE);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2" data-testid="ticket-status-form">
      <label className="sr-only" htmlFor={`ticket-${ticketId}`}>
        {t('status')}
      </label>
      <Select id={`ticket-${ticketId}`} name="status" defaultValue={status} className="w-auto">
        {TICKET_STATUSES.map((value) => (
          <option key={value} value={value}>
            {ts(value)}
          </option>
        ))}
      </Select>
      <SubmitButton size="sm" variant="outline" pendingLabel={tc('saving')}>
        {t('setStatus')}
      </SubmitButton>
      {state.done ? <span className="text-xs text-emerald-700">{t('statusSaved')}</span> : null}
      {state.error ? <span className="text-xs text-red-700">{te(state.error)}</span> : null}
    </form>
  );
}
