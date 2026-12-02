import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { SubscriptionBadge } from '@/components/status-badges';
import { buttonClasses, LinkButton } from '@/components/ui/button';
import { Alert, EmptyState, PageHeader } from '@/components/ui/display';
import { Input } from '@/components/ui/form';
import { requireAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { isSubscriptionStatus, SUBSCRIPTION_STATUSES, type RestaurantListRow, type SubscriptionStatus } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDateTime, formatDay } from '@/lib/i18n/format';
import { listRestaurants, PAGE_SIZE } from '@/lib/services/restaurants';
import { cn } from '@/lib/utils';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.list');
  return { title: t('title') };
}

type Props = { searchParams: Promise<{ q?: string; status?: string; page?: string; notice?: string }> };

function listHref(params: { q?: string; status?: SubscriptionStatus; page?: number }) {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.status) search.set('status', params.status);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  const query = search.toString();
  return query ? `/admin/restaurants?${query}` : '/admin/restaurants';
}

async function Row({ row, locale }: { row: RestaurantListRow; locale: Locale }) {
  const t = await getTranslations('admin.list');
  const until =
    row.status === 'trial' && row.trial_ends_on
      ? t('trialUntil', { date: formatDay(row.trial_ends_on, locale) })
      : row.current_period_end && row.status !== 'pending_payment'
        ? t('paidUntil', { date: formatDay(row.current_period_end, locale) })
        : null;

  return (
    <li>
      <Link
        href={`/admin/restaurants/${row.id}`}
        className="grid gap-x-6 gap-y-2 px-4 py-3 transition-colors hover:bg-stone-50 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1.4fr)_auto] sm:items-center sm:px-5"
      >
        <div className="min-w-0">
          <p className="truncate font-medium text-stone-900">{pickLocalized(row.name, locale)}</p>
          <p className="ltr truncate text-start text-xs text-stone-500">/{row.slug}</p>
        </div>
        <div className="min-w-0 text-sm">
          {row.owner ? (
            <>
              <p className="truncate text-stone-800">{row.owner.full_name || row.owner.username || row.owner.email}</p>
              <p className="ltr truncate text-start text-xs text-stone-500">{row.owner.phone || row.owner.email}</p>
            </>
          ) : (
            <p className="text-stone-400">{t('noOwner')}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SubscriptionBadge status={row.status} />
          {until ? <span className="text-xs text-stone-500">{until}</span> : null}
        </div>
        <p className="text-xs text-stone-500 sm:text-end">{formatDateTime(row.created_at, locale)}</p>
      </Link>
    </li>
  );
}

export default async function RestaurantsPage({ searchParams }: Props) {
  await requireAdmin('/admin/restaurants');
  const params = await searchParams;
  const q = (params.q ?? '').trim().slice(0, 100);
  const status = isSubscriptionStatus(params.status) ? params.status : undefined;
  const page = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1);

  const supabase = await createServerSupabase();
  const result = await listRestaurants(supabase, { search: q, status, page });
  if (!result.ok) throw new Error(`admin_list_restaurants failed: ${result.error.key}`);
  const { total, counts, rows } = result.data;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const everything = Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0);

  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;

  return (
    <>
      <PageHeader
        title={t('admin.list.title')}
        description={t('admin.list.description')}
        actions={
          <LinkButton href="/admin/restaurants/new" data-testid="new-restaurant">
            {t('admin.list.new')}
          </LinkButton>
        }
      />

      {params.notice === 'password-updated' ? (
        <Alert tone="success" className="mb-4">
          {t('notices.passwordUpdated')}
        </Alert>
      ) : null}

      <form action="/admin/restaurants" className="mb-4 flex gap-2" role="search">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <label htmlFor="q" className="sr-only">
          {t('common.search')}
        </label>
        <Input id="q" name="q" type="search" defaultValue={q} placeholder={t('admin.list.searchPlaceholder')} className="max-w-md" />
        <button type="submit" className={buttonClasses('outline')}>
          {t('common.search')}
        </button>
      </form>

      <nav aria-label={t('admin.list.statusFilter')} className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...SUBSCRIPTION_STATUSES].map((value) => {
          const count = value ? (counts[value] ?? 0) : everything;
          if (value && count === 0 && status !== value) return null;
          const active = status === value;
          return (
            <Link
              key={value ?? 'all'}
              href={listHref({ q, status: value })}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm',
                active ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100',
              )}
            >
              {value ? t(`subscriptionStatus.${value}`) : t('admin.list.all')}
              <span className={cn('text-xs', active ? 'text-stone-300' : 'text-stone-400')}>{count}</span>
            </Link>
          );
        })}
      </nav>

      {rows.length === 0 ? (
        q || status ? (
          <EmptyState title={t('admin.list.noResults')}>
            <Link href="/admin/restaurants" className="font-medium text-brand-700 hover:underline">
              {t('common.clearFilters')}
            </Link>
          </EmptyState>
        ) : (
          <EmptyState title={t('admin.list.empty')}>{t('admin.list.emptyHint')}</EmptyState>
        )
      ) : (
        <>
          <p className="mb-2 text-sm text-stone-500">{t('admin.list.total', { count: total })}</p>
          <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xs">
            <div className="hidden gap-x-6 border-b border-stone-100 bg-stone-50 px-5 py-2 text-xs font-medium text-stone-500 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1.4fr)_auto]">
              <span>{t('admin.list.colRestaurant')}</span>
              <span>{t('admin.list.colOwner')}</span>
              <span>{t('admin.list.colStatus')}</span>
              <span className="text-end">{t('admin.list.colCreated')}</span>
            </div>
            <ul className="divide-y divide-stone-100" data-testid="restaurant-list">
              {rows.map((row) => (
                <Row key={row.id} row={row} locale={locale} />
              ))}
            </ul>
          </div>
          {pages > 1 ? (
            <nav className="mt-4 flex items-center justify-between gap-2 text-sm" aria-label={t('common.pageOf', { page, pages })}>
              {page > 1 ? (
                <Link href={listHref({ q, status, page: page - 1 })} className={buttonClasses('outline', 'sm')}>
                  {t('common.previous')}
                </Link>
              ) : (
                <span />
              )}
              <span className="text-stone-500">{t('common.pageOf', { page, pages })}</span>
              {page < pages ? (
                <Link href={listHref({ q, status, page: page + 1 })} className={buttonClasses('outline', 'sm')}>
                  {t('common.next')}
                </Link>
              ) : (
                <span />
              )}
            </nav>
          ) : null}
        </>
      )}
    </>
  );
}
