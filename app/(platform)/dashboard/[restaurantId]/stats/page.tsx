import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageNotice } from '@/components/owner/page-notice';
import { BarList, ColumnChart, StatTile, type BarRow } from '@/components/owner/stats/figures';
import { buttonClasses } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from '@/components/ui/display';
import type { DashboardStats, OrderStatus } from '@/lib/db/types';
import { ORDER_STATUSES } from '@/lib/db/types';
import { PLATFORM_TIME_ZONE, pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDay, formatMoney, formatNumber } from '@/lib/i18n/format';
import { ownerPath } from '@/lib/owner/ids';
import { loadDashboard, loadStats } from '@/lib/owner/load';
import { percent, RANGE_PRESETS, statsRange, todayIn } from '@/lib/stats/period';
import { cn } from '@/lib/utils';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ range?: string; from?: string; to?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.stats');
  return { title: t('title') };
}

const KNOWN_SOURCES = ['direct', 'qr-table', 'qr-poster', 'qr-flyer', 'qr', 'search', 'social', 'other_site'] as const;

/** A day label without the year when the period is within one year ("3 كانون الأول"). */
function shortDay(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-PS-u-nu-latn' : locale === 'he' ? 'he-IL' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

// How the restaurant is doing over a period: visits, orders and money (confirmed orders only), the
// way from a visit to a handed-over order, the products people order most, and where visitors come
// from. Demonstration orders never count.
export default async function StatsPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const query = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.stats) notFound();

  const today = todayIn(data.restaurant.timezone ?? PLATFORM_TIME_ZONE);
  const range = statsRange(query, today);
  const result = await loadStats(restaurantId, range.from, range.to, null);
  if (!result.ok) {
    if (result.error.key === 'FORBIDDEN' || result.error.key === 'NOT_FOUND') notFound();
    throw new Error(`dashboard_stats failed: ${result.error.key}`);
  }
  const stats = result.data;
  const t = await getTranslations('owner.stats');
  const locale = (await getLocale()) as Locale;
  const fallback = data.restaurant.default_locale;
  const number = (value: number) => formatNumber(value, locale, 0);
  const money = (value: number) => formatMoney(value, stats.currency, locale);

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      {range.invalid ? <PageNotice error="INVALID_PERIOD" /> : null}

      <div className="mb-6 space-y-3">
        <nav aria-label={t('period.label')} className="flex flex-wrap gap-2" data-testid="period-presets">
          {RANGE_PRESETS.map((preset) => (
            <Link
              key={preset}
              href={ownerPath(restaurantId, 'stats', { range: preset })}
              aria-current={range.preset === preset ? 'page' : undefined}
              className={cn(
                'rounded-full border px-3 py-1 text-sm',
                range.preset === preset ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-300 text-stone-700 hover:bg-stone-100',
              )}
            >
              {t(`period.presets.${preset}`)}
            </Link>
          ))}
        </nav>
        <details className="group" open={range.preset === null}>
          <summary className="cursor-pointer text-sm font-medium text-brand-700">{t('period.custom')}</summary>
          <form method="get" action={ownerPath(restaurantId, 'stats')} className="mt-2 flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-sm text-stone-700">
              <span className="block">{t('period.from')}</span>
              <input type="date" name="from" defaultValue={range.from} max={today} required className="h-10 rounded-lg border border-stone-300 bg-white px-2" />
            </label>
            <label className="space-y-1 text-sm text-stone-700">
              <span className="block">{t('period.to')}</span>
              <input type="date" name="to" defaultValue={range.to} max={today} required className="h-10 rounded-lg border border-stone-300 bg-white px-2" />
            </label>
            <button type="submit" className={buttonClasses('outline', 'md')}>
              {t('period.show')}
            </button>
          </form>
        </details>
        <p className="text-sm text-stone-600" data-testid="period-shown">
          {stats.from === stats.to
            ? t('period.oneDay', { day: formatDay(stats.from, locale) })
            : t('period.between', { from: formatDay(stats.from, locale), to: formatDay(stats.to, locale) })}
        </p>
      </div>

      {stats.scope === 'products' || !stats.orders || !stats.visits ? (
        <TopProducts stats={stats} locale={locale} fallback={fallback} money={money} number={number} t={t} />
      ) : (
        <FullStats stats={stats} locale={locale} fallback={fallback} money={money} number={number} t={t} />
      )}

      <p className="mt-8 text-xs text-stone-500">{stats.scope === 'products' ? t('notes.products') : t('notes.full')}</p>
    </>
  );
}

type Translate = Awaited<ReturnType<typeof getTranslations<'owner.stats'>>>;
type Parts = {
  stats: DashboardStats;
  locale: Locale;
  fallback: Locale;
  money: (value: number) => string;
  number: (value: number) => string;
  t: Translate;
};

function FullStats({ stats, locale, fallback, money, number, t }: Parts) {
  const orders = stats.orders!;
  const visits = stats.visits!;
  const daily = stats.daily ?? [];
  const funnel: BarRow[] = [
    { key: 'visitors', label: t('funnel.visitors'), value: visits.visitors, shown: number(visits.visitors) },
    { key: 'checkout', label: t('funnel.checkout'), value: visits.checkout_visitors, shown: number(visits.checkout_visitors) },
    { key: 'placed', label: t('funnel.placed'), value: orders.placed, shown: number(orders.placed) },
    { key: 'confirmed', label: t('funnel.confirmed'), value: orders.confirmed, shown: number(orders.confirmed) },
    { key: 'completed', label: t('funnel.completed'), value: orders.completed, shown: number(orders.completed) },
  ].map((row, i, rows) => {
    const share = i === 0 ? null : percent(row.value, rows[0]!.value);
    return share === null || share > 100 ? row : { ...row, note: `${share}%` };
  });
  const sources = stats.sources ?? [];
  const statuses = ORDER_STATUSES.filter((s) => (orders.by_status[s] ?? 0) > 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6" data-testid="stat-tiles">
        <StatTile testId="tile-visitors" label={t('tiles.visitors')} value={number(visits.visitors)} note={t('tiles.menuViews', { count: visits.menu_views, shown: number(visits.menu_views) })} />
        <StatTile testId="tile-confirmed" label={t('tiles.confirmed')} value={number(orders.confirmed)} note={t('tiles.ofPlaced', { shown: number(orders.placed) })} />
        <StatTile testId="tile-sales" label={t('tiles.sales')} value={money(orders.sales)} note={t('tiles.salesNote')} />
        <StatTile testId="tile-average" label={t('tiles.average')} value={orders.average === null ? '—' : money(orders.average)} />
        <StatTile testId="tile-whatsapp" label={t('tiles.whatsapp')} value={number(visits.whatsapp_opens)} note={t('tiles.whatsappNote')} />
        <StatTile
          testId="tile-cancelled"
          label={t('tiles.cancelled')}
          value={number(orders.cancelled)}
          note={orders.auto_cancelled > 0 ? t('tiles.autoCancelled', { shown: number(orders.auto_cancelled) }) : undefined}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('funnel.title')} description={t('funnel.intro')} />
          <CardBody>
            <BarList rows={funnel} testId="funnel" />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('sources.title')} description={t('sources.intro')} />
          <CardBody>
            {sources.length === 0 ? (
              <p className="text-sm text-stone-500">{t('sources.none')}</p>
            ) : (
              <BarList
                testId="sources"
                rows={sources.map((s) => ({
                  key: s.source,
                  label: (KNOWN_SOURCES as readonly string[]).includes(s.source) ? t(`sources.names.${s.source as (typeof KNOWN_SOURCES)[number]}`) : s.source,
                  value: s.visitors,
                  shown: number(s.visitors),
                }))}
              />
            )}
          </CardBody>
        </Card>
      </div>

      {daily.length > 1 ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title={t('daily.confirmedTitle')} />
            <CardBody>
              <ColumnChart
                testId="chart-confirmed"
                label={t('daily.confirmedTitle')}
                columns={daily.map((d) => ({
                  key: d.day,
                  label: shortDay(d.day, locale),
                  value: d.confirmed,
                  shown: number(d.confirmed),
                  tip: t('daily.confirmedTip', { day: formatDay(d.day, locale), shown: number(d.confirmed) }),
                }))}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('daily.visitorsTitle')} />
            <CardBody>
              <ColumnChart
                testId="chart-visitors"
                label={t('daily.visitorsTitle')}
                columns={daily.map((d) => ({
                  key: d.day,
                  label: shortDay(d.day, locale),
                  value: d.visitors,
                  shown: number(d.visitors),
                  tip: t('daily.visitorsTip', { day: formatDay(d.day, locale), shown: number(d.visitors) }),
                }))}
              />
            </CardBody>
          </Card>
        </div>
      ) : null}

      {daily.length > 1 ? (
        <details className="rounded-xl border border-stone-200 bg-white px-4 py-3 sm:px-6">
          <summary className="cursor-pointer text-sm font-medium text-brand-700">{t('daily.showTable')}</summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm" data-testid="daily-table">
              <caption className="sr-only">{t('daily.tableTitle')}</caption>
              <thead>
                <tr className="border-b border-stone-200 text-xs text-stone-500">
                  <th className="py-1.5 text-start font-medium">{t('daily.day')}</th>
                  <th className="py-1.5 text-end font-medium">{t('daily.visitors')}</th>
                  <th className="py-1.5 text-end font-medium">{t('daily.placed')}</th>
                  <th className="py-1.5 text-end font-medium">{t('daily.confirmed')}</th>
                  <th className="py-1.5 text-end font-medium">{t('daily.sales')}</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {[...daily].reverse().map((d) => (
                  <tr key={d.day} className="border-b border-stone-100 last:border-0">
                    <td className="py-1.5">{shortDay(d.day, locale)}</td>
                    <td className="py-1.5 text-end">{number(d.visitors)}</td>
                    <td className="py-1.5 text-end">{number(d.placed)}</td>
                    <td className="py-1.5 text-end">{number(d.confirmed)}</td>
                    <td className="py-1.5 text-end">{money(d.sales)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <TopProducts stats={stats} locale={locale} fallback={fallback} money={money} number={number} t={t} />
        </div>
        <Card className="min-w-0">
          <CardHeader title={t('statuses.title')} description={t('statuses.intro')} />
          <CardBody>
            {statuses.length === 0 ? (
              <p className="text-sm text-stone-500">{t('statuses.none')}</p>
            ) : (
              <BarList
                testId="statuses"
                rows={statuses.map((status: OrderStatus) => ({
                  key: status,
                  label: t(`statuses.names.${status}`),
                  value: orders.by_status[status] ?? 0,
                  shown: number(orders.by_status[status] ?? 0),
                }))}
              />
            )}
            {orders.confirmed > 0 ? (
              <p className="mt-4 text-sm text-stone-600" data-testid="order-types">
                {t('statuses.types', { delivery: number(orders.delivery), pickup: number(orders.pickup) })}
              </p>
            ) : null}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function TopProducts({ stats, locale, fallback, money, number, t }: Parts) {
  const products = stats.top_products;
  const withMoney = stats.scope === 'full';
  return (
    <Card>
      <CardHeader title={t('products.title')} description={t('products.intro')} />
      {products.length === 0 ? (
        <CardBody>
          <EmptyState title={t('products.none')} />
        </CardBody>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="top-products">
            <thead>
              <tr className="border-b border-stone-200 text-xs text-stone-500">
                <th className="w-8 px-4 py-2 text-start font-medium sm:ps-6">#</th>
                <th className="px-2 py-2 text-start font-medium">{t('products.product')}</th>
                <th className="px-2 py-2 text-end font-medium">{t('products.quantity')}</th>
                <th className="hidden px-2 py-2 text-end font-medium sm:table-cell">{t('products.orders')}</th>
                {withMoney ? <th className="px-4 py-2 text-end font-medium sm:pe-6">{t('products.sales')}</th> : null}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {products.map((product, i) => (
                <tr key={product.product_id ?? i} className="border-b border-stone-100 last:border-0">
                  <td className="px-4 py-2 text-stone-500 sm:ps-6">{i + 1}</td>
                  <td className="px-2 py-2 font-medium text-stone-900">{pickLocalized(product.name, locale, fallback)}</td>
                  <td className="px-2 py-2 text-end">{number(product.quantity)}</td>
                  <td className="hidden px-2 py-2 text-end sm:table-cell">{number(product.orders)}</td>
                  {withMoney ? <td className="px-4 py-2 text-end sm:pe-6">{money(product.sales ?? 0)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
