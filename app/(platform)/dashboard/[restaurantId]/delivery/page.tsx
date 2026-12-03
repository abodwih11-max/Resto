import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { BranchPicker } from '@/components/owner/branch-picker';
import { InlineButton } from '@/components/owner/inline-button';
import { PageNotice } from '@/components/owner/page-notice';
import { LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, EmptyState, PageHeader } from '@/components/ui/display';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatMoney } from '@/lib/i18n/format';
import { branchParam, ownerPath } from '@/lib/owner/ids';
import { loadBranch, loadDashboard } from '@/lib/owner/load';
import { setZoneActiveAction } from '../branch-actions';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ branch?: string; notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.delivery');
  return { title: t('title') };
}

// Where the branch delivers, the fee of each area and its own minimum order.
export default async function DeliveryPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { branch: branchQuery, notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  const settings = await loadBranch(restaurantId, branchParam(branchQuery));
  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const { branch, can } = settings;
  const currency = data.restaurant.currency;
  const fallback = data.restaurant.default_locale;

  return (
    <>
      <PageHeader
        title={t('delivery.title')}
        description={t('delivery.intro', { min: formatMoney(branch.min_order, currency, locale) })}
        actions={
          can.zones ? (
            <LinkButton href={ownerPath(restaurantId, 'delivery/zones/new', { branch: branch.id })} size="sm">
              {t('delivery.newZone')}
            </LinkButton>
          ) : null
        }
      />
      <BranchPicker branches={settings.branches} current={branch.id} locale={locale} fallback={fallback} />
      <PageNotice notice={notice} error={error} />
      {!branch.accepts_delivery ? (
        <Alert tone="warning" className="mb-6">
          {t('delivery.disabled')}{' '}
          {can.update ? (
            <Link href={ownerPath(restaurantId, 'settings', { branch: branch.id })} className="font-medium underline">
              {t('delivery.enableLink')}
            </Link>
          ) : null}
        </Alert>
      ) : null}
      {settings.zones.length === 0 ? (
        <EmptyState title={t('delivery.emptyTitle')}>{t('delivery.emptyHint')}</EmptyState>
      ) : (
        <Card>
          <ul className="divide-y divide-stone-100">
            {settings.zones.map((zone) => (
              <li key={zone.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6" data-testid="zone">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium text-stone-900">
                    <span className="break-words">{pickLocalized(zone.name, locale, fallback)}</span>
                    {!zone.is_active ? <Badge>{t('common.inactive')}</Badge> : null}
                  </p>
                  <p className="text-sm text-stone-600">
                    {t('delivery.fee', { fee: formatMoney(zone.fee, currency, locale) })}
                    {' · '}
                    {zone.min_order !== null
                      ? t('delivery.zoneMin', { min: formatMoney(zone.min_order, currency, locale) })
                      : t('delivery.branchMin')}
                  </p>
                </div>
                {can.zones ? (
                  <div className="flex flex-wrap gap-2">
                    <form action={setZoneActiveAction.bind(null, restaurantId, branch.id, zone.id, !zone.is_active)}>
                      <InlineButton>{zone.is_active ? t('delivery.pause') : t('delivery.activate')}</InlineButton>
                    </form>
                    <LinkButton
                      href={ownerPath(restaurantId, `delivery/zones/${zone.id}`, { branch: branch.id })}
                      variant="outline"
                      size="sm"
                      aria-label={t('delivery.editZone', { name: pickLocalized(zone.name, locale, fallback) })}
                    >
                      {t('common.edit')}
                    </LinkButton>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
