import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { BranchPicker } from '@/components/owner/branch-picker';
import { InlineButton } from '@/components/owner/inline-button';
import { BoardLive } from '@/components/owner/orders/board-live';
import { OrderCard } from '@/components/owner/orders/order-card';
import { PageNotice } from '@/components/owner/page-notice';
import { buttonClasses } from '@/components/ui/button';
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from '@/components/ui/display';
import { Select } from '@/components/ui/form';
import type { BoardBranch, BoardOrder, BoardView } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatClock } from '@/lib/i18n/format';
import { AUTO_CANCEL_CHOICES, BOARD_COLUMNS } from '@/lib/orders/board';
import { branchParam, ownerPath } from '@/lib/owner/ids';
import { loadDashboard, loadOrdersBoard } from '@/lib/owner/load';
import { PAUSE_OPTIONS } from '@/lib/validation/branch';
import { cn } from '@/lib/utils';
import { pauseOrdersAction } from '../branch-actions';
import { autoCancelAction } from './actions';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ view?: string; branch?: string; before?: string; q?: string; notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.orders');
  return { title: t('title') };
}

function pauseLabel(minutes: number): 'm15' | 'm30' | 'h1' | 'h2' {
  return ({ 15: 'm15', 30: 'm30', 60: 'h1', 120: 'h2' } as const)[minutes as 15] ?? 'h1';
}

/** "6 hours", "30 minutes", "2 days" for the auto-cancel choices. */
function waitLabel(minutes: number): { key: 'minutes' | 'hours' | 'days'; count: number } {
  if (minutes < 60) return { key: 'minutes', count: minutes };
  if (minutes < 1440) return { key: 'hours', count: minutes / 60 };
  return { key: 'days', count: minutes / 1440 };
}

// The restaurant's orders as they come in: what needs an answer, what is in the kitchen, what is
// ready; and the finished ones. The page refreshes itself (BoardLive) and rings for new orders.
export default async function OrdersPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const sp = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.orders) notFound();

  const view: BoardView = sp.view === 'done' ? 'done' : 'active';
  const branchId = branchParam(sp.branch);
  const before = typeof sp.before === 'string' && /^[1-9][0-9]{0,11}$/.test(sp.before) ? Number(sp.before) : null;
  const query = view === 'done' && typeof sp.q === 'string' ? sp.q.trim().slice(0, 60) : '';
  const board = await loadOrdersBoard(restaurantId, { branchId, view, before, query: query || null });

  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const fallback = data.restaurant.default_locale;
  const renderedAt = Date.parse(board.now);
  const branchesById = new Map(board.branches.map((b) => [b.id, b]));
  const several = board.branches.length > 1;
  const tabQuery = (next: BoardView) => ({ view: next === 'done' ? 'done' : null, branch: branchId });

  const card = (order: BoardOrder) => {
    const branch = branchesById.get(order.branch_id);
    return (
      <OrderCard
        key={order.id}
        order={order}
        restaurantId={restaurantId}
        locale={locale}
        fallback={fallback}
        currency={board.currency}
        timeZone={branch?.timezone ?? 'Asia/Jerusalem'}
        renderedAt={renderedAt}
        canUpdate={branch?.can_update_status ?? false}
      />
    );
  };

  return (
    <>
      <PageHeader
        title={t('orders.title')}
        description={t('orders.intro')}
        actions={
          board.can_block ? (
            <Link href={ownerPath(restaurantId, 'orders/blocked')} className={buttonClasses('outline', 'sm')}>
              {t('orders.blocked.link')}
            </Link>
          ) : null
        }
      />
      {several ? (
        <BranchPicker branches={board.branches} current={branchId ?? ''} locale={locale} fallback={fallback} />
      ) : null}
      <PageNotice notice={sp.notice} error={sp.error} />
      <BoardLive restaurantId={restaurantId} branchId={branchId} version={board.version} newNumbers={board.new_numbers} />

      <div className="mb-4 space-y-2">
        {board.branches.map((branch) => (
          <ReceivingOrders key={branch.id} branch={branch} restaurantId={restaurantId} locale={locale} fallback={fallback} named={several} />
        ))}
      </div>

      <nav aria-label={t('orders.views')} className="mb-4 flex gap-2">
        {(['active', 'done'] as const).map((tab) => (
          <Link
            key={tab}
            href={ownerPath(restaurantId, 'orders', tabQuery(tab))}
            aria-current={view === tab ? 'page' : undefined}
            className={cn(
              'rounded-full border px-4 py-1.5 text-sm font-medium',
              view === tab ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-300 text-stone-700 hover:bg-stone-100',
            )}
          >
            {tab === 'active' ? t('orders.tabs.active', { count: board.counts.active, shown: String(board.counts.active) }) : t('orders.tabs.done')}
          </Link>
        ))}
      </nav>

      {view === 'active' ? (
        board.orders.length === 0 ? (
          <EmptyState title={t('orders.empty.title')}>{t('orders.empty.body')}</EmptyState>
        ) : (
          <div className="grid gap-4 lg:grid-cols-3" data-testid="order-board">
            {BOARD_COLUMNS.map((column) => {
              const orders = board.orders.filter((o) => (column.statuses as readonly string[]).includes(o.status));
              return (
                <section key={column.key} aria-labelledby={`column-${column.key}`} className="min-w-0 space-y-3" data-column={column.key}>
                  <h2 id={`column-${column.key}`} className="flex items-center gap-2 text-sm font-semibold text-stone-700">
                    {t(`orders.columns.${column.key}`)}
                    <span className="rounded-full bg-stone-200 px-2 text-xs text-stone-700">{orders.length}</span>
                  </h2>
                  {orders.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-stone-300 px-3 py-6 text-center text-sm text-stone-500">
                      {t('orders.columnEmpty')}
                    </p>
                  ) : (
                    orders.map(card)
                  )}
                </section>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-4">
          <form method="get" action={ownerPath(restaurantId, 'orders')} className="flex flex-wrap gap-2" role="search">
            <input type="hidden" name="view" value="done" />
            {branchId ? <input type="hidden" name="branch" value={branchId} /> : null}
            <label htmlFor="order-search" className="sr-only">
              {t('orders.search.label')}
            </label>
            <input
              id="order-search"
              name="q"
              type="search"
              defaultValue={query}
              maxLength={60}
              placeholder={t('orders.search.placeholder')}
              className="h-10 min-w-0 flex-1 rounded-lg border border-stone-300 bg-white px-3 text-sm"
            />
            <button type="submit" className={buttonClasses('outline', 'md')}>
              {t('orders.search.submit')}
            </button>
          </form>
          {board.orders.length === 0 ? (
            <EmptyState title={query ? t('orders.search.none') : t('orders.done.empty')} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2" data-testid="order-list">
              {board.orders.map(card)}
            </div>
          )}
          {board.has_more ? (
            <Link
              href={ownerPath(restaurantId, 'orders', {
                view: 'done',
                branch: branchId,
                q: query || null,
                before: String(board.orders[board.orders.length - 1]?.order_no ?? ''),
              })}
              className={buttonClasses('outline', 'md', 'w-full')}
            >
              {t('orders.done.more')}
            </Link>
          ) : null}
        </div>
      )}

      {board.branches.some((b) => b.can_settings) ? (
        <Card className="mt-8">
          <CardHeader title={t('orders.autoCancel.title')} description={t('orders.autoCancel.intro')} />
          <CardBody className="space-y-4">
            {board.branches
              .filter((b) => b.can_settings)
              .map((branch) => (
                <form
                  key={branch.id}
                  action={autoCancelAction.bind(null, restaurantId, branch.id)}
                  className="flex flex-wrap items-end gap-2"
                  data-testid="auto-cancel-form"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <label htmlFor={`auto-cancel-${branch.id}`} className="text-sm font-medium text-stone-800">
                      {several
                        ? t('orders.autoCancel.labelBranch', { branch: pickLocalized(branch.name, locale, fallback) })
                        : t('orders.autoCancel.label')}
                    </label>
                    <Select id={`auto-cancel-${branch.id}`} name="minutes" defaultValue={String(branch.auto_cancel_new_minutes)}>
                      {AUTO_CANCEL_CHOICES.map((minutes) => {
                        const { key, count } = waitLabel(minutes);
                        return (
                          <option key={minutes} value={minutes}>
                            {t(`orders.autoCancel.${key}`, { count, shown: String(count) })}
                          </option>
                        );
                      })}
                    </Select>
                  </div>
                  <InlineButton className="h-10 px-4">{t('orders.autoCancel.save')}</InlineButton>
                </form>
              ))}
          </CardBody>
        </Card>
      ) : null}
    </>
  );
}

/** Whether a branch takes orders now, with the buttons to pause and resume (busy evenings). */
async function ReceivingOrders({
  branch,
  restaurantId,
  locale,
  fallback,
  named,
}: {
  branch: BoardBranch;
  restaurantId: string;
  locale: Locale;
  fallback: Locale;
  named: boolean;
}) {
  const t = await getTranslations('owner');
  const paused = branch.orders_paused_until;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2',
        paused ? 'border-amber-300 bg-amber-50' : 'border-stone-200 bg-white',
      )}
      data-testid="receiving-orders"
      data-paused={paused ? 'true' : 'false'}
    >
      <p className="text-sm text-stone-800">
        {named ? <span className="font-semibold">{pickLocalized(branch.name, locale, fallback)}: </span> : null}
        {paused
          ? t('orders.pause.pausedUntil', { time: formatClock(paused, locale, branch.timezone) })
          : t('orders.pause.receiving')}
      </p>
      {branch.can_pause ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {paused ? (
            <form action={pauseOrdersAction.bind(null, restaurantId, branch.id, 0)}>
              <InlineButton variant="primary">{t('hours.resume')}</InlineButton>
            </form>
          ) : (
            <>
              <span className="text-xs text-stone-500">{t('orders.pause.for')}</span>
              {PAUSE_OPTIONS.map((minutes) => (
                <form key={minutes} action={pauseOrdersAction.bind(null, restaurantId, branch.id, minutes)}>
                  <InlineButton>{t(`durations.${pauseLabel(minutes)}`)}</InlineButton>
                </form>
              ))}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
