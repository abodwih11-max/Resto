import type { ReactNode } from 'react';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { BillingBanner } from '@/components/owner/billing-banner';
import { SectionTabs, type SectionTab } from '@/components/owner/section-tabs';
import { PublicModeBadge } from '@/components/status-badges';
import { buttonClasses } from '@/components/ui/button';
import { restaurantUrl } from '@/lib/env';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { loadDashboard } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';

type Props = { children: ReactNode; params: Promise<{ restaurantId: string }> };

// One restaurant's dashboard. The parent layout already checked the session; the database decides
// which sections this user may open (dashboard_get_restaurant -> can, branches).
export default async function RestaurantLayout({ children, params }: Props) {
  const { restaurantId } = await params;
  const data = await loadDashboard(restaurantId);
  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const name = pickLocalized(data.restaurant.name, locale, data.restaurant.default_locale);
  const hasBranch = data.branches.length > 0;

  const tabs: SectionTab[] = [
    { href: ownerPath(restaurantId), label: t('nav.overview'), exact: true },
    ...(data.can.orders
      ? [{ href: ownerPath(restaurantId, 'orders'), label: t('nav.orders'), badge: data.new_orders > 0 ? String(data.new_orders) : undefined }]
      : []),
    ...(data.can.menu_read
      ? [
          { href: ownerPath(restaurantId, 'menu'), label: t('nav.menu') },
          { href: ownerPath(restaurantId, 'addons'), label: t('nav.addons') },
        ]
      : []),
    ...(data.can.branding_write ? [{ href: ownerPath(restaurantId, 'branding'), label: t('nav.branding') }] : []),
    ...(hasBranch
      ? [
          { href: ownerPath(restaurantId, 'hours'), label: t('nav.hours') },
          { href: ownerPath(restaurantId, 'delivery'), label: t('nav.delivery') },
        ]
      : []),
    ...(data.can.stats ? [{ href: ownerPath(restaurantId, 'stats'), label: t('nav.stats') }] : []),
    ...(data.can.billing ? [{ href: ownerPath(restaurantId, 'billing'), label: t('nav.billing') }] : []),
    { href: ownerPath(restaurantId, 'help'), label: t('nav.help') },
    ...(data.can.restaurant_update || data.branches.some((b) => b.can_update)
      ? [{ href: ownerPath(restaurantId, 'settings'), label: t('nav.settings') }]
      : []),
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href="/dashboard" className="text-xs text-stone-500 hover:text-stone-800 hover:underline">
            {t('nav.allRestaurants')}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-lg font-semibold text-stone-900">
            <span className="min-w-0 break-words">{name}</span>
            <PublicModeBadge mode={data.public_mode} />
          </p>
        </div>
        <a href={restaurantUrl(data.restaurant.slug)} target="_blank" rel="noreferrer" className={buttonClasses('outline', 'sm')}>
          {t('nav.openPage')}
        </a>
      </div>
      <BillingBanner restaurantId={restaurantId} summary={data.billing} timeZone={data.restaurant.timezone} />
      <SectionTabs items={tabs} label={t('nav.label')} />
      <div className="mt-6">{children}</div>
    </div>
  );
}
