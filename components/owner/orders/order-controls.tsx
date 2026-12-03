'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useId, useState } from 'react';
import { buttonClasses } from '@/components/ui/button';
import type { OrderActionState } from '@/app/(platform)/dashboard/[restaurantId]/orders/actions';
import type { OrderType } from '@/lib/db/types';
import { CANCEL_REASONS, MAX_REASON_LENGTH, stepLabel, type StepStatus } from '@/lib/orders/board';
import { cn } from '@/lib/utils';

type Action = (state: OrderActionState, formData: FormData) => Promise<OrderActionState>;

/**
 * The buttons that move an order: its next step(s), and cancelling with a reason. One tap per step;
 * cancelling asks for the reason first (the customer sees the listed reasons, never typed words).
 */
export function OrderControls({
  action,
  steps,
  type,
  cancellable,
  size = 'sm',
}: {
  /** orderStepAction bound to the restaurant, the order and the status shown */
  action: Action;
  steps: StepStatus[];
  type: OrderType;
  cancellable: boolean;
  size?: 'sm' | 'md';
}) {
  const t = useTranslations('owner.orders');
  const te = useTranslations('errors');
  const [state, formAction, pending] = useActionState(action, {});
  const [cancelling, setCancelling] = useState(false);
  const [choice, setChoice] = useState<string>('');
  const id = useId();

  if (steps.length === 0 && !cancellable) return null;

  return (
    <div className="space-y-2">
      {cancelling ? (
        <form action={formAction} className="space-y-3 rounded-lg border border-red-200 bg-red-50/60 p-3" data-testid="cancel-form">
          <input type="hidden" name="to" value="cancelled" />
          <fieldset className="space-y-1.5">
            <legend className="mb-1 text-sm font-semibold text-stone-900">{t('cancel.title')}</legend>
            {[...CANCEL_REASONS, 'other' as const].map((reason) => (
              <label key={reason} className="flex items-center gap-2 text-sm text-stone-800">
                <input
                  type="radio"
                  name="reason"
                  value={reason}
                  required
                  checked={choice === reason}
                  onChange={() => setChoice(reason)}
                  className="size-4 accent-red-600"
                />
                {t(`reasons.${reason}`)}
              </label>
            ))}
          </fieldset>
          {choice === 'other' ? (
            <div className="space-y-1">
              <label htmlFor={`${id}-other`} className="text-sm font-medium text-stone-800">
                {t('cancel.otherLabel')}
              </label>
              <input
                id={`${id}-other`}
                name="other"
                required
                maxLength={MAX_REASON_LENGTH}
                className="block w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              />
              <p className="text-xs text-stone-500">{t('cancel.otherHint')}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} aria-busy={pending || undefined} className={buttonClasses('danger', size)}>
              {t('cancel.confirm')}
            </button>
            <button type="button" disabled={pending} onClick={() => setCancelling(false)} className={buttonClasses('ghost', size)}>
              {t('cancel.back')}
            </button>
          </div>
        </form>
      ) : (
        <form action={formAction} className="flex flex-wrap items-center gap-2">
          {steps.map((to, i) => (
            <button
              key={to}
              type="submit"
              name="to"
              value={to}
              disabled={pending}
              aria-busy={pending || undefined}
              className={buttonClasses(i === 0 ? 'primary' : 'outline', size)}
            >
              {t(`steps.${stepLabel(to, type)}`)}
            </button>
          ))}
          {cancellable ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => setCancelling(true)}
              className={cn(buttonClasses('ghost', size), 'text-red-700')}
            >
              {t('cancel.open')}
            </button>
          ) : null}
        </form>
      )}
      {state.error ? (
        <p role="alert" className="text-sm text-red-700">
          {te(state.error)}
        </p>
      ) : null}
    </div>
  );
}
