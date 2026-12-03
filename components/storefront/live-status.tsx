'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { OrderStatus } from '@/lib/db/types';
import { isActive, knownReason, type KnownReason } from '@/lib/orders/board';

const EVERY_MS = 20_000;
const FOR_MS = 3 * 60 * 60_000;

/**
 * The order's status on the customer's page, kept current while the order is being handled: the
 * customer sees "accepted", "ready" or a cancellation (with a listed reason) without reloading.
 */
export function LiveStatus({ token, status, reason }: { token: string; status: OrderStatus; reason: KnownReason | null }) {
  const t = useTranslations('storefront.confirmation');
  const [current, setCurrent] = useState({ status, reason });

  useEffect(() => {
    if (!isActive(current.status)) return;
    const started = Date.now();
    let stopped = false;
    let timer = 0;
    const check = async () => {
      if (stopped) return;
      if (!document.hidden) {
        try {
          const response = await fetch(`/api/v1/orders/${token}`, { cache: 'no-store' });
          if (response.ok) {
            const body = (await response.json()) as { status?: OrderStatus; cancel_reason?: string | null };
            if (body.status && body.status !== current.status) {
              setCurrent({ status: body.status, reason: knownReason(body.cancel_reason) });
              return;
            }
          }
        } catch {
          // offline for a moment: try again later
        }
      }
      if (!stopped && Date.now() - started < FOR_MS) timer = window.setTimeout(check, EVERY_MS);
    };
    timer = window.setTimeout(check, EVERY_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [token, current.status]);

  return (
    <div className="space-y-0.5 text-end" aria-live="polite">
      <p className="text-sm font-medium" data-testid="order-status">
        {t('status', { status: t(`statuses.${current.status}`) })}
      </p>
      {current.status === 'cancelled' && current.reason ? (
        <p className="text-sm text-sf-muted" data-testid="cancel-reason">
          {t('reason', { reason: t(`reasons.${current.reason}`) })}
        </p>
      ) : null}
    </div>
  );
}
