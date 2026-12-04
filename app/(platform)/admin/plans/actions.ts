'use server';

import { refresh, revalidatePath } from 'next/cache';
import { currentAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { isUuid } from '@/lib/owner/ids';
import { savePlan } from '@/lib/services/billing';
import { validatePlan } from '@/lib/validation/billing';

// Creates (planId null) or edits a plan. A plan's prices reach a restaurant when it subscribes;
// existing subscriptions keep theirs until the admin applies a plan to them.
export async function savePlanAction(planId: string | null, _prev: FormState, formData: FormData): Promise<FormState> {
  if (planId !== null && !isUuid(planId)) return { error: 'NOT_FOUND' };
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validatePlan(values, planId === null);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await savePlan(await createServerSupabase(), planId ? { ...input.data, id: planId } : input.data);
  if (!result.ok) return failureState(result, values);
  revalidatePath('/admin/plans');
  refresh();
  return { done: true };
}
