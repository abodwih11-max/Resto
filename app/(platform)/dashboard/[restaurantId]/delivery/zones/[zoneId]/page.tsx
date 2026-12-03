import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { currencySymbol } from '@/lib/i18n/format';
import { branchParam, ownerPath } from '@/lib/owner/ids';
import { loadBranch, loadDashboard } from '@/lib/owner/load';
import { priceText } from '@/lib/validation/localized';
import { ZoneForm } from '../zone-form';

type Props = { params: Promise<{ restaurantId: string; zoneId: string }>; searchParams: Promise<{ branch?: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.zone');
  return { title: t('editTitle') };
}

export default async function EditZonePage({ params, searchParams }: Props) {
  const { restaurantId, zoneId } = await params;
  const { branch: branchQuery } = await searchParams;
  const data = await loadDashboard(restaurantId);
  const settings = await loadBranch(restaurantId, branchParam(branchQuery));
  const zone = settings.zones.find((z) => z.id === zoneId);
  if (!settings.can.zones || !zone) notFound();
  const t = await getTranslations('owner.zone');
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <ZoneForm
        restaurantId={restaurantId}
        branchId={settings.branch.id}
        zoneId={zone.id}
        locales={data.restaurant.enabled_locales}
        defaultLocale={data.restaurant.default_locale}
        currency={currencySymbol(data.restaurant.currency, (await getLocale()) as Locale)}
        defaults={{
          name: zone.name,
          fee: priceText(Number(zone.fee)),
          min_order: zone.min_order === null ? '' : priceText(Number(zone.min_order)),
          is_active: zone.is_active,
        }}
        cancelHref={ownerPath(restaurantId, 'delivery', { branch: settings.branch.id })}
      />
    </>
  );
}
