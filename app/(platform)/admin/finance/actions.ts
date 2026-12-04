'use server';

import { refresh } from 'next/cache';
import { currentAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { isUuid } from '@/lib/owner/ids';
import { addExpense, deleteExpense } from '@/lib/services/billing';
import { validateExpense } from '@/lib/validation/billing';

export async function addExpenseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validateExpense(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await addExpense(await createServerSupabase(), input.data);
  if (!result.ok) return failureState(result, values);
  refresh();
  return { done: true };
}

export async function deleteExpenseAction(expenseId: string, _prev: FormState): Promise<FormState> {
  if (!isUuid(expenseId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const result = await deleteExpense(await createServerSupabase(), expenseId);
  if (!result.ok) return failureState(result);
  refresh();
  return { done: true };
}
