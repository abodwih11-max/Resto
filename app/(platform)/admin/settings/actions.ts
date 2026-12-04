'use server';

import { refresh } from 'next/cache';
import { currentAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { saveBillingSettings } from '@/lib/services/billing';
import { validateBillingSettings } from '@/lib/validation/billing';

export async function saveBillingSettingsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  if (!(await currentAdmin())) return { error: 'FORBIDDEN' };
  const values = formValues(formData);
  const input = validateBillingSettings(values);
  if (!input.ok) return { error: input.error.key, fields: input.error.fields, values };
  const result = await saveBillingSettings(await createServerSupabase(), input.data);
  if (!result.ok) {
    const state = failureState(result, values);
    // the database calls the rate tax_rate; the form asks for a percentage
    if (state.fields?.tax_rate) state.fields = { ...state.fields, tax_percent: state.fields.tax_rate };
    return state;
  }
  refresh();
  return { done: true };
}
