'use server';

import { refresh } from 'next/cache';
import { currentAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { isTicketStatus } from '@/lib/db/types';
import { failureState, type FormState } from '@/lib/owner/form-state';
import { isUuid } from '@/lib/owner/ids';
import { setTicketStatus } from '@/lib/services/support';

export async function setTicketStatusAction(ticketId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  if (!isUuid(ticketId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const status = formData.get('status');
  if (!isTicketStatus(status)) return { error: 'INVALID_OPTION' };
  const result = await setTicketStatus(await createServerSupabase(), ticketId, status);
  if (!result.ok) return failureState(result);
  refresh();
  return { done: true };
}
