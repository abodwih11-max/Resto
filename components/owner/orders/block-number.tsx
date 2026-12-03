'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useEffect, useId, useRef, useState } from 'react';
import { blockNumberAction, type BlockState } from '@/app/(platform)/dashboard/[restaurantId]/orders/actions';
import { buttonClasses } from '@/components/ui/button';
import { MAX_REASON_LENGTH } from '@/lib/orders/board';
import { CUSTOMER_PHONE_COUNTRIES } from '@/lib/validation/phone';
import { cn } from '@/lib/utils';

/**
 * Blocks a phone number. On an order's page the number is the order's (asks once more first); on
 * the list of blocked numbers it is typed, local numbers taking the chosen country code.
 */
export function BlockNumber({ restaurantId, phone, country }: { restaurantId: string; phone?: string; country?: string }) {
  const t = useTranslations('owner.orders.blocked');
  const te = useTranslations('errors');
  const [state, formAction, pending] = useActionState<BlockState, FormData>(blockNumberAction.bind(null, restaurantId), {});
  const [open, setOpen] = useState(!phone);
  const form = useRef<HTMLFormElement>(null);
  const id = useId();

  // after blocking from the list, empty the form for the next number
  useEffect(() => {
    if (state.done && !phone) form.current?.reset();
  }, [state.done, phone]);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={cn(buttonClasses('outline', 'sm'), 'text-red-700')}>
        {t('block')}
      </button>
    );
  }

  const error = (field: 'phone' | 'reason') =>
    state.error && (state.field === field || (!state.field && field === 'phone')) ? te(state.error as 'UNEXPECTED') : null;

  return (
    <form ref={form} action={formAction} className="space-y-3" data-testid="block-form" noValidate>
      {phone ? (
        <input type="hidden" name="phone" value={phone} />
      ) : (
        <div className="space-y-1">
          <label htmlFor={`${id}-phone`} className="text-sm font-medium text-stone-800">
            {t('phone')}
          </label>
          <div className="flex gap-2">
            <select
              name="country"
              defaultValue={country ?? CUSTOMER_PHONE_COUNTRIES[0]}
              aria-label={t('country')}
              className="h-10 rounded-lg border border-stone-300 bg-white px-2 text-sm"
              dir="ltr"
            >
              {CUSTOMER_PHONE_COUNTRIES.map((code) => (
                <option key={code} value={code}>
                  +{code}
                </option>
              ))}
            </select>
            <input
              id={`${id}-phone`}
              name="phone"
              type="tel"
              inputMode="tel"
              dir="ltr"
              required
              aria-invalid={error('phone') ? true : undefined}
              aria-describedby={error('phone') ? `${id}-phone-error` : undefined}
              className="h-10 min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 text-sm"
            />
          </div>
          {error('phone') ? (
            <p id={`${id}-phone-error`} className="text-sm text-red-700">
              {error('phone')}
            </p>
          ) : null}
        </div>
      )}
      <div className="space-y-1">
        <label htmlFor={`${id}-reason`} className="text-sm font-medium text-stone-800">
          {t('reason')}
        </label>
        <input
          id={`${id}-reason`}
          name="reason"
          maxLength={MAX_REASON_LENGTH}
          aria-invalid={state.field === 'reason' ? true : undefined}
          className="block h-10 w-full rounded-lg border border-stone-300 bg-white px-3 text-sm"
        />
        <p className="text-xs text-stone-500">{t('reasonHint')}</p>
        {state.field === 'reason' && state.error ? <p className="text-sm text-red-700">{te(state.error as 'UNEXPECTED')}</p> : null}
      </div>
      {phone && state.error && !state.field ? <p className="text-sm text-red-700">{te(state.error as 'UNEXPECTED')}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} aria-busy={pending || undefined} className={buttonClasses('danger', 'sm')}>
          {phone ? t('confirm') : t('add')}
        </button>
        {phone ? (
          <button type="button" disabled={pending} onClick={() => setOpen(false)} className={buttonClasses('ghost', 'sm')}>
            {t('back')}
          </button>
        ) : null}
      </div>
      {state.done && !phone ? (
        <p role="status" className="text-sm text-emerald-700">
          {t('added')}
        </p>
      ) : null}
    </form>
  );
}
