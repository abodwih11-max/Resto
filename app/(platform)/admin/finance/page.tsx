import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { BarList, StatTile } from '@/components/owner/stats/figures';
import { SubscriptionBadge } from '@/components/status-badges';
import { buttonClasses } from '@/components/ui/button';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/display';
import { Input } from '@/components/ui/form';
import { requireAdmin } from '@/lib/auth/context';
import { FINANCE_PRESETS, financePeriod } from '@/lib/billing';
import { createServerSupabase } from '@/lib/db/server';
import { SUBSCRIPTION_STATUSES } from '@/lib/db/types';
import { PLATFORM_TIME_ZONE, type Locale } from '@/lib/i18n/config';
import { currencySymbol, formatDay, formatMoney, formatMonth, isolateLtr } from '@/lib/i18n/format';
import { getFinanceReport } from '@/lib/services/billing';
import { todayIn } from '@/lib/stats/period';
import { cn } from '@/lib/utils';
import { DeleteExpenseButton, ExpenseForm } from './forms';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.finance');
  return { title: t('title') };
}

type Props = { searchParams: Promise<{ period?: string; from?: string; to?: string }> };

export default async function FinancePage({ searchParams }: Props) {
  await requireAdmin('/admin/finance');
  const t = await getTranslations('admin.finance');
  const locale = (await getLocale()) as Locale;
  const today = todayIn(PLATFORM_TIME_ZONE);
  const period = financePeriod(await searchParams, today);
  const result = await getFinanceReport(await createServerSupabase(), period.from, period.to, PLATFORM_TIME_ZONE);
  if (!result.ok) throw new Error(`admin_finance_report failed: ${result.error.key}`);
  const report = result.data;
  const ils = (value: number) => formatMoney(value, report.currency, locale);
  // dollars as "$0.25" in every language (Arabic writes "US$")
  const usd = (value: number) => isolateLtr(formatMoney(value, 'USD', 'en'));
  const statuses = SUBSCRIPTION_STATUSES.filter((status) => (report.subscriptions[status] ?? 0) > 0);
  const live = (report.subscriptions.active ?? 0) + (report.subscriptions.trial ?? 0);
  const afterExpenses = Number(report.revenue.net) - Number(report.expenses.total);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />

      <div className="mb-6 space-y-3">
        <nav className="flex flex-wrap gap-2" aria-label={t('period')}>
          {FINANCE_PRESETS.map((preset) => (
            <Link
              key={preset}
              href={preset === 'month' ? '/admin/finance' : `/admin/finance?period=${preset}`}
              className={buttonClasses(period.preset === preset ? 'primary' : 'outline', 'sm')}
              aria-current={period.preset === preset ? 'page' : undefined}
            >
              {t(`presets.${preset}`)}
            </Link>
          ))}
        </nav>
        <form method="get" action="/admin/finance" className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-stone-600">
            {t('from')}
            <Input name="from" type="date" dir="ltr" defaultValue={period.from} className="mt-1 w-40" />
          </label>
          <label className="text-xs text-stone-600">
            {t('to')}
            <Input name="to" type="date" dir="ltr" defaultValue={period.to} className="mt-1 w-40" />
          </label>
          <button type="submit" className={buttonClasses('outline', 'sm')}>
            {t('show')}
          </button>
        </form>
        <p className="text-sm text-stone-600" data-testid="finance-period">
          {t('showing', { from: formatDay(period.from, locale), to: formatDay(period.to, locale) })}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          testId="finance-revenue"
          label={t('revenue')}
          value={ils(report.revenue.net)}
          note={t('revenueNote', {
            payments: String(report.revenue.payments),
            restaurants: String(report.revenue.restaurants),
            average: ils(report.revenue.per_restaurant),
          })}
        />
        <StatTile
          testId="finance-receivables"
          label={t('receivables')}
          value={ils(report.receivables.outstanding)}
          note={t('receivablesNote', { overdue: ils(report.receivables.overdue), invoices: String(report.receivables.invoices) })}
        />
        <StatTile
          testId="finance-renewals"
          label={t('renewals')}
          value={ils(report.renewals.amount)}
          note={t('renewalsNote', { count: String(report.renewals.count) })}
        />
        <StatTile testId="finance-live" label={t('liveRestaurants')} value={String(live)} note={t('liveNote')} />
        <StatTile testId="finance-expenses" label={t('expenses')} value={ils(report.expenses.total)} />
        <StatTile testId="finance-net" label={t('afterExpenses')} value={ils(afterExpenses)} note={t('afterExpensesNote')} />
        <StatTile testId="finance-ai" label={t('aiCost')} value={usd(report.ai_cost_usd)} note={t('aiCostNote')} />
        <StatTile
          testId="finance-reversed"
          label={t('reversed')}
          value={ils(report.revenue.reversed)}
          note={t('reversedNote')}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('byMonth')} description={t('byMonthNote')} />
          <CardBody>
            {report.monthly.length === 0 ? (
              <p className="text-sm text-stone-500">{t('noPayments')}</p>
            ) : (
              <BarList
                testId="finance-months"
                rows={report.monthly.map((month) => ({
                  key: month.month,
                  label: formatMonth(month.month, locale),
                  value: Math.max(Number(month.net), 0),
                  shown: ils(month.net),
                }))}
              />
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title={t('subscriptions')} />
          <CardBody>
            {statuses.length === 0 ? (
              <p className="text-sm text-stone-500">{t('noSubscriptions')}</p>
            ) : (
              <ul className="space-y-2" data-testid="finance-statuses">
                {statuses.map((status) => (
                  <li key={status} className="flex items-center justify-between gap-3">
                    <Link href={`/admin/restaurants?status=${status}`} className="hover:underline">
                      <SubscriptionBadge status={status} />
                    </Link>
                    <span className="font-semibold text-stone-900 tabular-nums">{String(report.subscriptions[status] ?? 0)}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title={t('expensesTitle')} description={t('expensesDescription')} />
        <CardBody className="space-y-6">
          <ExpenseForm month={today.slice(0, 7)} currencySign={currencySymbol('ILS', locale)} />
          {report.expenses.items.length === 0 ? (
            <p className="text-sm text-stone-500">{t('noExpenses')}</p>
          ) : (
            <ul className="divide-y divide-stone-100" data-testid="expenses">
              {report.expenses.items.map((item) => (
                <li key={item.id} className={cn('flex flex-wrap items-center justify-between gap-3 py-3')} data-testid="expense">
                  <div className="min-w-0">
                    <p className="font-medium text-stone-900">
                      {item.category} · <span className="tabular-nums">{ils(item.amount)}</span>
                    </p>
                    <p className="text-xs text-stone-500">
                      {formatMonth(item.month, locale)}
                      {item.note ? ` · ${item.note}` : ''}
                    </p>
                  </div>
                  <DeleteExpenseButton expenseId={item.id} />
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </>
  );
}
