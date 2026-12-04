'use server';

import { refresh } from 'next/cache';
import { after } from 'next/server';
import { currentUser } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { sendQueuedEmailsNow } from '@/lib/notifications/send-now';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { isUuid } from '@/lib/owner/ids';
import { openTicket } from '@/lib/services/support';
import { validateTicket } from '@/lib/validation/support';

// A help request from the restaurant's dashboard. The database checks support.use (owners) and
// queues an email to the platform team, sent right after the response.
export async function openTicketAction(restaurantId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const values = formValues(formData);
  const input = validateTicket(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await openTicket(await createServerSupabase(), restaurantId, input.data);
  if (!result.ok) return failureState(result, values);
  after(async () => {
    await sendQueuedEmailsNow();
  });
  refresh();
  return { done: true };
}
