import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { SubscriptionBadge } from '@/components/status-badges';
import { Badge, Card, CardBody, CardHeader, InfoRow, PageHeader, type Tone } from '@/components/ui/display';
import type { InvoiceStatus } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDateTime, formatDay, formatMoney, formatNumber, isolateLtr } from '@/lib/i18n/format';
import { loadBilling, loadDashboard } from '@/lib/owner/load';

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.billing');
  return { title: t('title') };
}

const INVOICE_TONE: Record<InvoiceStatus, Tone> = { draft: 'neutral', issued: 'amber', partially_paid: 'amber', paid: 'green', void: 'neutral' };

// The owner's subscription: its state and dates, how to pay, the invoices and the payments. Read
// only: payments are recorded by the platform admin.
export default async function OwnerBillingPage({ params }: Props) {
  const { restaurantId } = await params;
  const data = await loadDashboard(restaurantId);
  if (!data.can.billing) notFound();
  const billing = await loadBilling(restaurantId);
  const t = await getTranslations();
  const tb = await getTranslations('owner.billing');
  const locale = (await getLocale()) as Locale;
  const sub = billing.subscription;
  const money = (amount: number, currency = sub.currency) => formatMoney(amount, currency, locale);
  const instructions = pickLocalized(billing.instructions, locale);
  const open = billing.invoices.filter((invoice) => invoice.status === 'issued' || invoice.status === 'partially_paid');
  const owed = open.reduce((sum, invoice) => sum + Number(invoice.total) - Number(invoice.paid), 0);
  const discount =
    Number(sub.discount_percent) > 0
      ? `${formatNumber(sub.discount_percent, locale)}%`
      : Number(sub.discount_amount) > 0
        ? money(sub.discount_amount)
        : null;

  return (
    <>
      <PageHeader title={tb('title')} description={tb('description')} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card data-testid="owner-subscription">
            <CardHeader title={tb('subscription')} description={tb(`statusHint.${sub.status}`)} />
            <CardBody>
              <dl className="divide-y divide-stone-100">
                <InfoRow label={tb('status')}>
                  <SubscriptionBadge status={sub.status} />
                </InfoRow>
                <InfoRow label={tb('plan')}>
                  {pickLocalized(sub.plan_name, locale)} · {sub.billing_cycle === 'yearly' ? tb('yearly') : tb('monthly')}
                </InfoRow>
                <InfoRow label={tb('price')}>
                  {sub.billing_cycle === 'yearly' && sub.yearly_price !== null
                    ? tb('perYear', { price: money(sub.yearly_price) })
                    : tb('perMonth', { price: money(sub.monthly_price) })}
                </InfoRow>
                {discount ? (
                  <InfoRow label={tb('discount')}>
                    {discount}
                    {sub.discount_ends_on ? ` · ${tb('untilDate', { date: formatDay(sub.discount_ends_on, locale) })}` : ''}
                  </InfoRow>
                ) : null}
                {sub.status === 'trial' && sub.trial_ends_on ? <InfoRow label={tb('trialEnds')}>{formatDay(sub.trial_ends_on, locale)}</InfoRow> : null}
                {sub.current_period_end ? (
                  <InfoRow label={tb('paidUntil')}>
                    <span data-testid="owner-paid-until">{formatDay(sub.current_period_end, locale)}</span>
                  </InfoRow>
                ) : null}
                {sub.suspends_on && sub.status !== 'suspended' ? <InfoRow label={tb('suspendsOn')}>{formatDay(sub.suspends_on, locale)}</InfoRow> : null}
                {owed > 0 ? (
                  <InfoRow label={tb('owed')}>
                    <span className="font-semibold text-amber-800" data-testid="owner-owed">
                      {money(owed)}
                    </span>
                  </InfoRow>
                ) : null}
              </dl>
            </CardBody>
          </Card>

          <Card data-testid="owner-invoices">
            <CardHeader title={tb('invoices')} />
            {billing.invoices.length === 0 ? (
              <CardBody className="text-sm text-stone-500">{tb('noInvoices')}</CardBody>
            ) : (
              <ul className="divide-y divide-stone-100">
                {billing.invoices.map((invoice) => (
                  <li key={invoice.invoice_no ?? invoice.issue_date} className="space-y-2 px-4 py-4 sm:px-6" data-testid="owner-invoice">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="ltr font-semibold text-stone-900">#{invoice.invoice_no}</span>
                        <Badge tone={INVOICE_TONE[invoice.status]}>{t(`admin.invoiceStatus.${invoice.status}`)}</Badge>
                      </p>
                      <p className="font-semibold text-stone-900">{money(invoice.total, invoice.currency)}</p>
                    </div>
                    <p className="text-sm text-stone-600">
                      {invoice.period_start && invoice.period_end
                        ? `${formatDay(invoice.period_start, locale)} – ${formatDay(invoice.period_end, locale)}`
                        : formatDay(invoice.issue_date, locale)}
                      {invoice.due_date && (invoice.status === 'issued' || invoice.status === 'partially_paid')
                        ? ` · ${tb('dueOn', { date: formatDay(invoice.due_date, locale) })}`
                        : ''}
                    </p>
                    {invoice.external_doc_id ? (
                      <p className="text-sm text-stone-600" data-testid="owner-tax-document">
                        {tb('taxDocument')}: <span className="ltr">{invoice.external_doc_id}</span>
                        {invoice.allocation_number ? (
                          <>
                            {' · '}
                            {tb('allocation')} <span className="ltr">{invoice.allocation_number}</span>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                    <details className="text-sm">
                      <summary className="cursor-pointer text-stone-600">{tb('details')}</summary>
                      <ul className="mt-2 space-y-1 rounded-lg bg-stone-50 p-3">
                        {invoice.items.map((item, index) => (
                          <li key={index} className="flex justify-between gap-3">
                            <span>{pickLocalized(item.description, locale)}</span>
                            <span className="tabular-nums">{money(item.amount, invoice.currency)}</span>
                          </li>
                        ))}
                        {Number(invoice.discount) > 0 ? (
                          <li className="flex justify-between gap-3 text-emerald-800">
                            <span>{tb('discount')}</span>
                            <span className="tabular-nums">−{money(invoice.discount, invoice.currency)}</span>
                          </li>
                        ) : null}
                        <li className="flex justify-between gap-3 text-stone-600">
                          <span>{tb('tax', { rate: formatNumber(Number(invoice.tax_rate) * 100, locale) })}</span>
                          <span className="tabular-nums">{money(invoice.tax_amount, invoice.currency)}</span>
                        </li>
                        {Number(invoice.paid) > 0 && invoice.status !== 'paid' ? (
                          <li className="flex justify-between gap-3 font-medium">
                            <span>{tb('paidSoFar')}</span>
                            <span className="tabular-nums">{money(invoice.paid, invoice.currency)}</span>
                          </li>
                        ) : null}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card data-testid="owner-how-to-pay">
            <CardHeader title={tb('howToPay')} />
            <CardBody className="text-sm whitespace-pre-line text-stone-800">{instructions || tb('noInstructions')}</CardBody>
          </Card>
          <Card>
            <CardHeader title={tb('payments')} />
            {billing.payments.length === 0 ? (
              <CardBody className="text-sm text-stone-500">{tb('noPayments')}</CardBody>
            ) : (
              <ul className="divide-y divide-stone-100 text-sm" data-testid="owner-payments">
                {billing.payments.map((payment, index) => (
                  <li key={index} className="px-4 py-3 sm:px-6">
                    <p className={payment.kind === 'reversal' ? 'font-semibold text-red-700' : 'font-semibold text-stone-900'}>
                      {money(payment.amount, payment.currency)}
                      <span className="ms-2 text-xs font-normal text-stone-500">
                        {payment.kind === 'reversal' ? tb('reversal') : t(`admin.paymentMethod.${payment.method}`)}
                      </span>
                    </p>
                    <p className="text-xs text-stone-500">
                      {formatDateTime(payment.paid_at, locale)}
                      {payment.invoice_no ? ` · ${isolateLtr(`#${payment.invoice_no}`)}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
