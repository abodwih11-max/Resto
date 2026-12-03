import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, type Tone } from '@/components/ui/display';
import { buttonClasses } from '@/components/ui/button';
import { orderStepAction } from '@/app/(platform)/dashboard/[restaurantId]/orders/actions';
import type { BoardOrder, BoardOrderLine, OrderStatus } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatClock, formatMoney } from '@/lib/i18n/format';
import { callLink, canCancel, chatLink, knownReason, nextSteps } from '@/lib/orders/board';
import { ownerPath } from '@/lib/owner/ids';
import { cn } from '@/lib/utils';
import { OrderControls } from './order-controls';
import { Since } from './since';

const STATUS_TONES: Record<OrderStatus, Tone> = {
  new: 'amber',
  pending_confirmation: 'blue',
  accepted: 'violet',
  preparing: 'violet',
  ready: 'green',
  completed: 'neutral',
  cancelled: 'red',
};

export async function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const t = await getTranslations('owner.orders.statuses');
  return (
    <Badge tone={STATUS_TONES[status]} data-testid="order-status">
      {t(status)}
    </Badge>
  );
}

/** "2 × Double burger (Large)" and, below, the chosen options and the line's note. */
export async function BoardLines({ lines, locale, fallback }: { lines: BoardOrderLine[]; locale: Locale; fallback: Locale }) {
  const t = await getTranslations('owner.orders');
  return (
    <ul className="space-y-1.5" data-testid="order-lines">
      {lines.map((line) => {
        const variant = line.variant_name ? pickLocalized(line.variant_name, locale, fallback) : '';
        const options = line.options.map((o) => pickLocalized(o, locale, fallback));
        return (
          <li key={line.line_no} className="text-sm leading-snug">
            <p className="font-medium text-stone-900">
              <span className="font-bold">{line.quantity} ×</span> {pickLocalized(line.product_name, locale, fallback)}
              {variant ? <span className="font-normal text-stone-600"> ({variant})</span> : null}
            </p>
            {options.length > 0 ? <p className="text-stone-600">{options.join(t('separator'))}</p> : null}
            {line.note ? <p className="text-amber-800">{t('lineNote', { note: line.note })}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** One order on the board: everything needed to prepare and hand it over, and its next step. */
export async function OrderCard({
  order,
  restaurantId,
  locale,
  fallback,
  currency,
  timeZone,
  renderedAt,
  canUpdate,
}: {
  order: BoardOrder;
  restaurantId: string;
  locale: Locale;
  fallback: Locale;
  currency: string;
  timeZone: string;
  renderedAt: number;
  canUpdate: boolean;
}) {
  const t = await getTranslations('owner.orders');
  const money = (value: number) => formatMoney(value, currency, locale);
  const reason = order.status === 'cancelled' ? knownReason(order.cancel_reason) : null;
  const steps = canUpdate ? nextSteps(order.status) : [];
  const cancellable = canUpdate && canCancel(order.status);
  const now = new Date(renderedAt);

  return (
    <article
      className={cn(
        'space-y-3 rounded-xl border bg-white p-3 shadow-xs sm:p-4',
        order.status === 'new' ? 'border-amber-300 ring-1 ring-amber-200' : 'border-stone-200',
      )}
      data-testid="order-card"
      data-order={order.order_no}
      data-status={order.status}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={ownerPath(restaurantId, `orders/${order.id}`)}
            className="text-lg font-bold text-stone-900 hover:underline"
            aria-label={t('openOrder', { number: String(order.order_no) })}
          >
            <span dir="ltr">#{order.order_no}</span>
          </Link>
          <OrderStatusBadge status={order.status} />
          <Badge tone="neutral">{t(`types.${order.type}`)}</Badge>
          {order.is_demo ? <Badge tone="violet">{t('demo')}</Badge> : null}
        </div>
        <p className="text-sm text-stone-500">
          <time dateTime={order.placed_at}>{formatClock(order.placed_at, locale, timeZone, now)}</time>
          {' · '}
          <Since at={order.placed_at} renderedAt={renderedAt} />
        </p>
      </header>

      {order.customer_name || order.customer_phone ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="min-w-0 font-semibold break-words text-stone-900">{order.customer_name ?? t('anonymized')}</p>
          {order.customer_phone ? (
            <div className="flex flex-wrap items-center gap-2">
              <a href={callLink(order.customer_phone)} dir="ltr" className="text-stone-700 underline-offset-2 hover:underline">
                {order.customer_phone}
              </a>
              <a href={chatLink(order.customer_phone)} target="_blank" rel="noreferrer" className={buttonClasses('outline', 'sm')}>
                {t('chat')}
              </a>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-stone-500">{t('anonymized')}</p>
      )}

      <BoardLines lines={order.lines} locale={locale} fallback={fallback} />

      {order.type === 'delivery' ? (
        <p className="rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-800">
          <span className="font-medium">
            {order.zone_name ? t('deliverTo', { zone: pickLocalized(order.zone_name, locale, fallback) }) : t('deliverToAddress')}
          </span>{' '}
          {order.address}
        </p>
      ) : null}
      {order.notes ? <p className="text-sm text-amber-800">{t('orderNote', { note: order.notes })}</p> : null}

      <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-stone-100 pt-2 text-sm">
        <p className="text-stone-600">{t(`payment.${order.payment_method}`)}</p>
        <p className="font-semibold text-stone-900">
          {t('total', { amount: money(order.total) })}
          {order.delivery_fee > 0 ? (
            <span className="font-normal text-stone-500"> {t('withDelivery', { amount: money(order.delivery_fee) })}</span>
          ) : null}
        </p>
      </div>

      {order.status === 'new' && order.auto_cancel_at ? (
        <p className="text-xs text-stone-500">
          {t('autoCancelAt', { time: formatClock(order.auto_cancel_at, locale, timeZone, now) })}
        </p>
      ) : null}
      {order.status === 'cancelled' ? (
        <p className="text-sm text-red-700" data-testid="cancel-reason">
          {order.cancelled_by === 'system'
            ? t('cancelledBySystem')
            : t('cancelledBecause', { reason: reason ? t(`reasons.${reason}`) : (order.cancel_reason ?? '') })}
        </p>
      ) : null}

      {steps.length > 0 || cancellable ? (
        <OrderControls
          action={orderStepAction.bind(null, restaurantId, order.id, order.status)}
          steps={steps}
          type={order.type}
          cancellable={cancellable}
        />
      ) : null}
    </article>
  );
}
