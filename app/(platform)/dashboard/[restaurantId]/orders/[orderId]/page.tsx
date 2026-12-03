import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { orderStepAction } from '@/app/(platform)/dashboard/[restaurantId]/orders/actions';
import { BlockNumber } from '@/components/owner/orders/block-number';
import { OrderStatusBadge } from '@/components/owner/orders/order-card';
import { OrderControls } from '@/components/owner/orders/order-controls';
import { PrintButton } from '@/components/owner/print-button';
import { buttonClasses } from '@/components/ui/button';
import { Badge, Card, CardBody, CardHeader, InfoRow, PageHeader } from '@/components/ui/display';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDateTime, formatDay, formatMoney } from '@/lib/i18n/format';
import { callLink, canCancel, chatLink, knownReason, nextSteps } from '@/lib/orders/board';
import { ownerPath } from '@/lib/owner/ids';
import { loadDashboard, loadOrder } from '@/lib/owner/load';
import { unblockNumberAction } from '../actions';

type Props = { params: Promise<{ restaurantId: string; orderId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { restaurantId, orderId } = await params;
  const order = await loadOrder(restaurantId, orderId);
  const t = await getTranslations('owner.orders');
  return { title: t('detail.title', { number: String(order.order_no) }) };
}

// One order with everything: the customer, the lines with their prices, the steps so far and who
// took them, the next step, and blocking the number when it is abuse.
export default async function OrderPage({ params }: Props) {
  const { restaurantId, orderId } = await params;
  const data = await loadDashboard(restaurantId);
  if (!data.can.orders) notFound();
  const order = await loadOrder(restaurantId, orderId);

  const t = await getTranslations('owner.orders');
  const locale = (await getLocale()) as Locale;
  const fallback = data.restaurant.default_locale;
  const name = (text: Parameters<typeof pickLocalized>[0]) => pickLocalized(text, locale, fallback);
  const money = (value: number) => formatMoney(value, order.currency, locale);
  const time = (value: string) => formatDateTime(value, locale, order.timezone);
  const reasonText = (value: string | null) => {
    const known = knownReason(value);
    return known ? t(`reasons.${known}`) : (value ?? '—');
  };
  const steps = order.can.update_status ? nextSteps(order.status).filter((s) => order.next.includes(s)) : [];
  const cancellable = order.can.update_status && canCancel(order.status);
  const phone = order.customer.phone ?? null;

  return (
    <>
      <PageHeader
        back={
          <Link href={ownerPath(restaurantId, 'orders')} className="text-sm text-stone-500 hover:text-stone-800 hover:underline print:hidden">
            {t('detail.back')}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('detail.title', { number: String(order.order_no) })}
            <OrderStatusBadge status={order.status} />
            {order.is_demo ? <Badge tone="violet">{t('demo')}</Badge> : null}
          </span>
        }
        description={t('detail.placed', { time: time(order.placed_at) })}
        actions={<PrintButton label={t('detail.print')} />}
      />

      <div className="print-area grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-6">
          {steps.length > 0 || cancellable ? (
            <Card className="print:hidden">
              <CardHeader title={t('detail.next')} />
              <CardBody>
                <OrderControls
                  action={orderStepAction.bind(null, restaurantId, order.order_id, order.status)}
                  steps={steps}
                  type={order.type}
                  cancellable={cancellable}
                  size="md"
                />
              </CardBody>
            </Card>
          ) : null}

          <Card>
            <CardHeader title={t('detail.items')} />
            <CardBody className="space-y-4">
              <ul className="divide-y divide-stone-100" data-testid="order-lines">
                {order.lines.map((line) => (
                  <li key={line.line_no} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0 text-sm">
                      <p className="font-medium text-stone-900">
                        <span className="font-bold">{line.quantity} ×</span> {name(line.product_name)}
                        {line.variant_name ? <span className="font-normal text-stone-600"> ({name(line.variant_name)})</span> : null}
                      </p>
                      {line.options.length > 0 ? (
                        <p className="text-stone-600">
                          {line.options
                            .map((o) => (o.price > 0 ? `${name(o.addon_name)} (+${money(o.price)})` : name(o.addon_name)))
                            .join(t('separator'))}
                        </p>
                      ) : null}
                      {line.note ? <p className="text-amber-800">{t('lineNote', { note: line.note })}</p> : null}
                    </div>
                    <p className="shrink-0 text-sm font-medium text-stone-900">{money(line.line_total)}</p>
                  </li>
                ))}
              </ul>
              <dl className="space-y-1 border-t border-stone-100 pt-3 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-stone-600">{t('detail.subtotal')}</dt>
                  <dd>{money(order.subtotal)}</dd>
                </div>
                {order.delivery_fee > 0 ? (
                  <div className="flex justify-between gap-3">
                    <dt className="text-stone-600">{t('detail.deliveryFee')}</dt>
                    <dd>{money(order.delivery_fee)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-3 text-base font-semibold">
                  <dt>{t('detail.total')}</dt>
                  <dd data-testid="order-total">{money(order.total)}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('detail.history')} />
            <CardBody>
              <ol className="space-y-3" data-testid="order-history">
                {order.history.map((step, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-stone-900">{t(`statuses.${step.to}`)}</p>
                      <p className="text-stone-500">
                        {step.actor === 'member' && step.actor_name
                          ? t('detail.by', { name: step.actor_name })
                          : t(`detail.actors.${step.actor}`)}
                        {step.reason ? ` · ${reasonText(step.reason)}` : ''}
                      </p>
                    </div>
                    <time dateTime={step.at} className="text-stone-500">
                      {time(step.at)}
                    </time>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title={t('detail.customer')} />
            <CardBody className="space-y-3">
              {order.anonymized ? <p className="text-sm text-stone-500">{t('anonymized')}</p> : null}
              <InfoRow label={t('detail.name')}>{order.customer.name || '—'}</InfoRow>
              {phone ? (
                <InfoRow label={t('detail.phone')}>
                  <span className="flex flex-wrap items-center gap-2">
                    <a href={callLink(phone)} dir="ltr" className="underline-offset-2 hover:underline" data-testid="customer-phone">
                      {phone}
                    </a>
                    <a href={chatLink(phone)} target="_blank" rel="noreferrer" className={buttonClasses('outline', 'sm', 'print:hidden')}>
                      {t('chat')}
                    </a>
                  </span>
                </InfoRow>
              ) : null}
              <InfoRow label={t('detail.type')}>{t(`types.${order.type}`)}</InfoRow>
              {order.type === 'delivery' ? (
                <InfoRow label={t('detail.address')}>
                  {order.zone ? `${name(order.zone.name)} — ` : ''}
                  {order.customer.address ?? '—'}
                </InfoRow>
              ) : null}
              <InfoRow label={t('detail.payment')}>{t(`payment.${order.payment_method}`)}</InfoRow>
              {order.customer.notes ? <InfoRow label={t('detail.notes')}>{order.customer.notes}</InfoRow> : null}
              {order.status === 'cancelled' ? (
                <InfoRow label={t('detail.cancelReason')}>
                  {order.cancelled_by === 'system' ? t('cancelledBySystem') : reasonText(order.cancel_reason)}
                </InfoRow>
              ) : null}
              {order.customer_orders && order.customer_orders.total > 0 ? (
                <p className="rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-700" data-testid="customer-orders">
                  {order.customer_orders.total === 1
                    ? t('detail.firstOrder')
                    : t('detail.customerOrders', {
                        total: order.customer_orders.total,
                        completed: order.customer_orders.completed,
                        cancelled: order.customer_orders.cancelled,
                        first: formatDay(order.customer_orders.first_at, locale),
                      })}
                </p>
              ) : null}
            </CardBody>
          </Card>

          {order.can.block && phone ? (
            <Card className="print:hidden">
              <CardHeader title={t('blocked.cardTitle')} description={t('blocked.cardIntro')} />
              <CardBody>
                {order.blocked ? (
                  <form action={unblockNumberAction.bind(null, restaurantId, phone)} className="space-y-3">
                    <p className="text-sm font-medium text-red-700" data-testid="number-blocked">
                      {t('blocked.isBlocked')}
                    </p>
                    <button type="submit" className={buttonClasses('outline', 'sm')}>
                      {t('blocked.unblock')}
                    </button>
                  </form>
                ) : (
                  <BlockNumber restaurantId={restaurantId} phone={phone} />
                )}
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
