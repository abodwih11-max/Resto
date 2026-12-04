import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PublicModeBadge, SubscriptionBadge } from '@/components/status-badges';
import { Alert, Badge, Card, CardBody, CardHeader, InfoRow, PageHeader, type Tone } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { amountText, billingEventKey } from '@/lib/billing';
import { createServerSupabase } from '@/lib/db/server';
import type { AdminBilling, EmailStatus, InvoiceStatus } from '@/lib/db/types';
import { PLATFORM_TIME_ZONE, pickLocalized, type Locale } from '@/lib/i18n/config';
import { currencySymbol, formatDateTime, formatDay, formatMoney, formatNumber, isolateLtr } from '@/lib/i18n/format';
import { isEmailTemplate } from '@/lib/notifications/render';
import { isUuid } from '@/lib/owner/ids';
import { getAdminBilling } from '@/lib/services/billing';
import { todayIn } from '@/lib/stats/period';
import { CancelForm, TrialForm } from '../forms';
import { InvoiceForm, PaymentForm, ReversePaymentForm, TaxDocumentForm, TermsForm, VoidInvoiceForm, type TermsDefaults } from './forms';

type Props = { params: Promise<{ id: string }> };

const INVOICE_TONE: Record<InvoiceStatus, Tone> = { draft: 'neutral', issued: 'amber', partially_paid: 'amber', paid: 'green', void: 'neutral' };
const EMAIL_TONE: Record<EmailStatus, Tone> = { queued: 'amber', sending: 'amber', sent: 'green', failed: 'red', cancelled: 'neutral' };

async function load(id: string): Promise<AdminBilling> {
  if (!isUuid(id)) notFound();
  const result = await getAdminBilling(await createServerSupabase(), id);
  if (!result.ok) throw new Error(`admin_get_billing failed: ${result.error.key}`);
  if (!result.data) notFound();
  return result.data;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!isUuid(id)) return {};
  const result = await getAdminBilling(await createServerSupabase(), id);
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('admin.billing');
  return result.ok && result.data ? { title: t('title', { name: pickLocalized(result.data.restaurant.name, locale) }) } : {};
}

export default async function AdminBillingPage({ params }: Props) {
  const { id } = await params;
  await requireAdmin(`/admin/restaurants/${id}/billing`);
  const data = await load(id);
  const { restaurant, subscription: sub } = data;
  const t = await getTranslations();
  const tb = await getTranslations('admin.billing');
  const locale = (await getLocale()) as Locale;
  const name = pickLocalized(restaurant.name, locale, restaurant.default_locale);
  const money = (amount: number, currency = sub.currency) => formatMoney(amount, currency, locale);
  const sign = currencySymbol(sub.currency, locale);
  const today = todayIn(PLATFORM_TIME_ZONE);
  const cancelled = sub.status === 'cancelled';

  const discountShown =
    Number(sub.discount_percent) > 0
      ? `${formatNumber(sub.discount_percent, locale)}%`
      : Number(sub.discount_amount) > 0
        ? money(sub.discount_amount)
        : null;
  const termsDefaults: TermsDefaults = {
    plan_code: sub.plan_code,
    billing_cycle: sub.billing_cycle,
    setup_fee: amountText(sub.setup_fee),
    monthly_price: amountText(sub.monthly_price),
    yearly_price: sub.yearly_price === null ? '' : amountText(sub.yearly_price),
    discount_kind: Number(sub.discount_percent) > 0 ? 'percent' : Number(sub.discount_amount) > 0 ? 'amount' : 'none',
    discount_value: Number(sub.discount_percent) > 0 ? amountText(sub.discount_percent) : Number(sub.discount_amount) > 0 ? amountText(sub.discount_amount) : '',
    discount_ends_on: sub.discount_ends_on ?? '',
    overdue_days: String(sub.overdue_days),
    grace_days: String(sub.grace_days),
  };
  const plans = data.plans.map((plan) => ({
    code: plan.code,
    label: `${pickLocalized(plan.name, locale)} · ${tb('perMonth', { price: money(plan.monthly_price) })}${plan.is_active ? '' : ` · ${tb('planWithdrawn')}`}`,
  }));

  return (
    <>
      <PageHeader
        title={tb('title', { name })}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="ltr text-stone-600">/{restaurant.slug}</span>
            <SubscriptionBadge status={sub.status} />
            <PublicModeBadge mode={data.public_mode} />
          </span>
        }
        back={
          <Link href={`/admin/restaurants/${restaurant.id}`} className="text-sm text-stone-500 hover:text-stone-800">
            {name}
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card data-testid="subscription-card">
            <CardHeader title={tb('subscription')} description={tb(`statusHint.${sub.status}`)} />
            <CardBody className="space-y-4">
              <dl className="divide-y divide-stone-100">
                <InfoRow label={tb('status')}>
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <SubscriptionBadge status={sub.status} />
                    <span className="text-xs text-stone-500">{t('admin.profile.since', { date: formatDateTime(sub.status_changed_at, locale) })}</span>
                  </span>
                </InfoRow>
                <InfoRow label={tb('plan')}>
                  {pickLocalized(sub.plan_name, locale)} · {sub.billing_cycle === 'yearly' ? tb('cycleYearly') : tb('cycleMonthly')}
                </InfoRow>
                <InfoRow label={tb('prices')}>
                  <span data-testid="subscription-prices">
                    {tb('perMonth', { price: money(sub.monthly_price) })}
                    {sub.yearly_price !== null ? ` · ${tb('perYear', { price: money(sub.yearly_price) })}` : ''}
                    {Number(sub.setup_fee) > 0 ? ` · ${tb('setupFeeShort', { price: money(sub.setup_fee) })}` : ''}
                  </span>
                </InfoRow>
                {discountShown ? (
                  <InfoRow label={tb('discount')}>
                    {discountShown}
                    {sub.discount_ends_on ? ` · ${tb('untilDate', { date: formatDay(sub.discount_ends_on, locale) })}` : ''}
                  </InfoRow>
                ) : null}
                <InfoRow label={tb('delays')}>{tb('delaysValue', { overdue: String(sub.overdue_days), grace: String(sub.grace_days) })}</InfoRow>
                {sub.trial_ends_on ? <InfoRow label={tb('trialEnds')}>{formatDay(sub.trial_ends_on, locale)}</InfoRow> : null}
                {sub.current_period_end ? (
                  <InfoRow label={tb('paidUntil')}>
                    <span data-testid="paid-until">{formatDay(sub.current_period_end, locale)}</span>
                  </InfoRow>
                ) : null}
                {sub.overdue_since ? (
                  <>
                    <InfoRow label={tb('overdueSince')}>{formatDay(sub.overdue_since, locale)}</InfoRow>
                    {sub.grace_starts_on ? <InfoRow label={tb('graceStarts')}>{formatDay(sub.grace_starts_on, locale)}</InfoRow> : null}
                    {sub.suspends_on ? <InfoRow label={tb('suspendsOn')}>{formatDay(sub.suspends_on, locale)}</InfoRow> : null}
                  </>
                ) : null}
              </dl>
              {sub.status === 'pending_payment' ? <TrialForm restaurantId={restaurant.id} /> : null}
              {!cancelled ? <CancelForm restaurantId={restaurant.id} /> : null}
            </CardBody>
          </Card>

          {!cancelled ? (
            <Card>
              <CardHeader title={tb('terms')} description={tb('termsDescription')} />
              <CardBody>
                <TermsForm restaurantId={restaurant.id} plans={plans} defaults={termsDefaults} currencySign={sign} />
              </CardBody>
            </Card>
          ) : null}

          <Card data-testid="invoices">
            <CardHeader title={tb('invoices')} description={tb('invoicesDescription')} />
            <CardBody className="space-y-4">
              {!cancelled ? (
                <InvoiceForm
                  restaurantId={restaurant.id}
                  periodStart={sub.next_period_start}
                  setupFee={Number(sub.setup_fee) > 0 ? { shown: money(sub.setup_fee), ticked: !sub.setup_fee_invoiced } : null}
                />
              ) : null}
              {data.invoices.length === 0 ? <p className="text-sm text-stone-500">{tb('noInvoices')}</p> : null}
            </CardBody>
            {data.invoices.length > 0 ? (
              <ul className="divide-y divide-stone-100 border-t border-stone-100">
                {data.invoices.map((invoice) => {
                  const outstanding = Number(invoice.total) - Number(invoice.paid);
                  const open = invoice.status === 'issued' || invoice.status === 'partially_paid';
                  // the database voids only an invoice nothing was paid on (or all of it was reversed)
                  const canVoid = invoice.status === 'issued' && Number(invoice.paid) === 0;
                  return (
                    <li key={invoice.id} className="space-y-3 px-4 py-4 sm:px-6" data-testid="invoice" data-invoice-no={invoice.invoice_no ?? ''}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="ltr font-semibold text-stone-900">#{invoice.invoice_no ?? '—'}</span>
                          <Badge tone={INVOICE_TONE[invoice.status]}>{t(`admin.invoiceStatus.${invoice.status}`)}</Badge>
                          {invoice.by_system ? <Badge>{tb('bySystem')}</Badge> : null}
                        </p>
                        <p className="text-lg font-semibold text-stone-900" data-testid="invoice-total">
                          {money(invoice.total, invoice.currency)}
                        </p>
                      </div>
                      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                        {invoice.period_start && invoice.period_end ? (
                          <div className="flex gap-2">
                            <dt className="text-stone-500">{tb('period')}:</dt>
                            <dd>
                              {formatDay(invoice.period_start, locale)} – {formatDay(invoice.period_end, locale)}
                            </dd>
                          </div>
                        ) : null}
                        {invoice.due_date ? (
                          <div className="flex gap-2">
                            <dt className="text-stone-500">{tb('dueDate')}:</dt>
                            <dd>{formatDay(invoice.due_date, locale)}</dd>
                          </div>
                        ) : null}
                        {invoice.status !== 'void' ? (
                          <div className="flex gap-2">
                            <dt className="text-stone-500">{tb('paid')}:</dt>
                            <dd data-testid="invoice-paid">{money(invoice.paid, invoice.currency)}</dd>
                          </div>
                        ) : null}
                        {open ? (
                          <div className="flex gap-2">
                            <dt className="text-stone-500">{tb('outstanding')}:</dt>
                            <dd className="font-medium text-amber-800" data-testid="invoice-outstanding">
                              {money(outstanding, invoice.currency)}
                            </dd>
                          </div>
                        ) : null}
                        {invoice.void_reason ? (
                          <div className="flex gap-2 sm:col-span-2">
                            <dt className="text-stone-500">{tb('voidReason')}:</dt>
                            <dd>{invoice.void_reason}</dd>
                          </div>
                        ) : null}
                        {invoice.external_doc_id ? (
                          <div className="flex flex-wrap gap-x-2 sm:col-span-2">
                            <dt className="text-stone-500">{tb('taxDocument')}:</dt>
                            <dd data-testid="invoice-tax-document">
                              <span className="ltr">{invoice.external_doc_id}</span>
                              {invoice.allocation_number ? (
                                <>
                                  {' · '}
                                  {tb('allocation')} <span className="ltr">{invoice.allocation_number}</span>
                                </>
                              ) : null}
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                      <details className="text-sm">
                        <summary className="cursor-pointer text-stone-600">{tb('invoiceLines')}</summary>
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
                        </ul>
                      </details>
                      {invoice.status !== 'void' && invoice.status !== 'draft' ? (
                        <TaxDocumentForm
                          restaurantId={restaurant.id}
                          invoiceId={invoice.id}
                          current={{ external_doc_id: invoice.external_doc_id, allocation_number: invoice.allocation_number }}
                        />
                      ) : null}
                      {open || canVoid ? (
                        <div className="flex flex-wrap items-start gap-2">
                          {open ? (
                            <PaymentForm
                              restaurantId={restaurant.id}
                              invoiceId={invoice.id}
                              invoiceNo={isolateLtr(`#${invoice.invoice_no ?? ''}`)}
                              outstanding={amountText(outstanding)}
                              today={today}
                              currencySign={currencySymbol(invoice.currency, locale)}
                            />
                          ) : null}
                          {canVoid ? <VoidInvoiceForm restaurantId={restaurant.id} invoiceId={invoice.id} /> : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </Card>

          <Card data-testid="payments">
            <CardHeader title={tb('payments')} description={tb('paymentsDescription')} />
            {data.payments.length === 0 ? (
              <CardBody className="text-sm text-stone-500">{tb('noPayments')}</CardBody>
            ) : (
              <ul className="divide-y divide-stone-100">
                {data.payments.map((payment) => (
                  <li key={payment.id} className="space-y-2 px-4 py-3 sm:px-6" data-testid="payment">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className={payment.kind === 'reversal' ? 'font-semibold text-red-700' : 'font-semibold text-stone-900'}>
                          {money(payment.amount, payment.currency)}
                        </span>
                        <span className="text-sm text-stone-600">
                          {payment.kind === 'reversal' ? t('admin.profile.reversal') : t(`admin.paymentMethod.${payment.method}`)}
                        </span>
                        {payment.reversed ? <Badge tone="red">{tb('reversed')}</Badge> : null}
                      </p>
                      {payment.has_proof ? (
                        <a
                          href={`/admin/restaurants/${restaurant.id}/billing/proof/${payment.id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm text-brand-700 hover:underline"
                        >
                          {tb('viewProof')}
                        </a>
                      ) : null}
                    </div>
                    <p className="text-xs text-stone-500">
                      {formatDateTime(payment.paid_at, locale)}
                      {payment.invoice_no ? ` · ${isolateLtr(`#${payment.invoice_no}`)}` : ''}
                      {payment.reference ? ` · ${payment.reference}` : ''}
                      {payment.recorded_by_name ? ` · ${payment.recorded_by_name}` : ''}
                    </p>
                    {payment.note ? <p className="text-sm whitespace-pre-line text-stone-700">{payment.note}</p> : null}
                    {payment.kind === 'payment' && !payment.reversed ? <ReversePaymentForm restaurantId={restaurant.id} paymentId={payment.id} /> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title={tb('history')} />
            {data.events.length === 0 ? (
              <CardBody className="text-sm text-stone-500">{tb('noHistory')}</CardBody>
            ) : (
              <ol className="divide-y divide-stone-100 text-sm" data-testid="billing-history">
                {data.events.map((event) => {
                  const amount = typeof event.data.amount === 'number' || typeof event.data.amount === 'string' ? Number(event.data.amount) : null;
                  const invoiceNo = typeof event.data.invoice_no === 'number' || typeof event.data.invoice_no === 'string' ? String(event.data.invoice_no) : null;
                  return (
                    <li key={event.id} className="space-y-1 px-4 py-3 sm:px-6">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-stone-800">{t(`admin.billingEvent.${billingEventKey(event.event)}`)}</span>
                        {event.to_status && event.to_status !== event.from_status ? <SubscriptionBadge status={event.to_status} /> : null}
                      </p>
                      <p className="text-xs text-stone-500">
                        {invoiceNo ? `${isolateLtr(`#${invoiceNo}`)} · ` : ''}
                        {amount !== null && Number.isFinite(amount) ? `${money(amount)} · ` : ''}
                        {formatDateTime(event.created_at, locale)} · {event.actor_kind === 'system' ? t('admin.profile.system') : (event.actor_name ?? '')}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>

          <Card>
            <CardHeader title={tb('emails')} description={tb('emailsDescription')} />
            {data.emails.length === 0 ? (
              <CardBody className="text-sm text-stone-500">{tb('noEmails')}</CardBody>
            ) : (
              <ul className="divide-y divide-stone-100 text-sm" data-testid="billing-emails">
                {data.emails.map((email) => (
                  <li key={email.id} className="space-y-1 px-4 py-3 sm:px-6" data-template={email.template} data-status={email.status}>
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-stone-800">
                        {isEmailTemplate(email.template) ? tb(`emailTemplate.${email.template}`) : email.template}
                      </span>
                      <Badge tone={EMAIL_TONE[email.status]}>{tb(`emailStatus.${email.status}`)}</Badge>
                    </p>
                    <p className="ltr truncate text-xs text-stone-500">{email.recipient}</p>
                    <p className="text-xs text-stone-500">
                      {formatDateTime(email.sent_at ?? email.created_at, locale)}
                      {email.error && email.status !== 'sent' ? ` · ${email.error}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {cancelled ? <Alert tone="info">{tb('cancelledNote')}</Alert> : null}
        </div>
      </div>
    </>
  );
}
