import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { InlineButton } from '@/components/owner/inline-button';
import { PageNotice } from '@/components/owner/page-notice';
import { LinkButton } from '@/components/ui/button';
import { Alert, Card, EmptyState, PageHeader } from '@/components/ui/display';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatMoney } from '@/lib/i18n/format';
import { addonRule } from '@/lib/owner/addon-rule';
import { loadDashboard, loadMenu } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { moveItemAction } from '../menu/actions';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.addons');
  return { title: t('title') };
}

// Add-on groups ("choose your sauce", "extras") are shared: one group can appear with many products.
export default async function AddonsPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_read) notFound();
  const menu = await loadMenu(restaurantId);
  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const fallback = data.restaurant.default_locale;
  const write = menu.can_write;

  return (
    <>
      <PageHeader
        title={t('addons.title')}
        description={t('addons.intro')}
        actions={
          write ? (
            <LinkButton href={ownerPath(restaurantId, 'addons/new')} size="sm">
              {t('addons.newGroup')}
            </LinkButton>
          ) : null
        }
      />
      <PageNotice notice={notice} error={error} />
      {!write ? (
        <Alert tone="info" className="mb-6">
          {t('common.readOnly')}
        </Alert>
      ) : null}
      {menu.addon_groups.length === 0 ? (
        <EmptyState title={t('addons.emptyTitle')}>{t('addons.emptyHint')}</EmptyState>
      ) : (
        <div className="space-y-4">
          {menu.addon_groups.map((group) => {
            const rule = addonRule(group.min_select, group.max_select);
            return (
              <Card key={group.id} className="px-4 py-4 sm:px-6" data-testid="addon-group">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium break-words text-stone-900">{pickLocalized(group.name, locale, fallback)}</p>
                    <p className="text-sm text-stone-600">{t(`addons.rule.${rule.key}`, rule)}</p>
                    <p className="text-xs text-stone-500">{t('addons.usedBy', { count: group.product_count })}</p>
                  </div>
                  {write ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <form action={moveItemAction.bind(null, restaurantId, 'addon_group', group.id, -1, 'addons')}>
                        <InlineButton label={t('addons.moveUp')}>
                          <span aria-hidden="true">↑</span>
                        </InlineButton>
                      </form>
                      <form action={moveItemAction.bind(null, restaurantId, 'addon_group', group.id, 1, 'addons')}>
                        <InlineButton label={t('addons.moveDown')}>
                          <span aria-hidden="true">↓</span>
                        </InlineButton>
                      </form>
                      <LinkButton
                        href={ownerPath(restaurantId, `addons/${group.id}`)}
                        variant="outline"
                        size="sm"
                        aria-label={t('addons.editGroup', { name: pickLocalized(group.name, locale, fallback) })}
                      >
                        {t('common.edit')}
                      </LinkButton>
                    </div>
                  ) : null}
                </div>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {group.addons.map((addon) => (
                    <li
                      key={addon.id}
                      className={`rounded-full border px-3 py-1 text-xs ${addon.is_available ? 'border-stone-200 text-stone-700' : 'border-stone-200 text-stone-400 line-through'}`}
                    >
                      {pickLocalized(addon.name, locale, fallback)}
                      {' · '}
                      {Number(addon.price) > 0 ? `+${formatMoney(addon.price, data.restaurant.currency, locale)}` : t('addons.free')}
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
