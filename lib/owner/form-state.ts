import type { ErrorKey, FieldErrors, Result } from '@/lib/errors';

/** What a dashboard Server Action returns to its form. */
export type FormState = {
  error?: ErrorKey;
  fields?: FieldErrors;
  /** what the form shows again after an error (uncontrolled forms) */
  values?: Record<string, string | string[]>;
  done?: boolean;
};

export const EMPTY_STATE: FormState = {};

/** Every text field of a form, multi-valued ones as arrays (to show them again after an error). */
export function formValues(formData: FormData, multi: string[] = []): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value !== 'string' || key.startsWith('$ACTION')) continue;
    if (multi.includes(key)) {
      const list = out[key];
      out[key] = [...(Array.isArray(list) ? list : []), value];
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function failureState(result: Result<unknown>, values?: Record<string, string | string[]>): FormState {
  if (result.ok) return { done: true };
  return { error: result.error.key, fields: result.error.fields, values };
}
