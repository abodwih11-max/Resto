import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { currencySymbol } from '@/lib/i18n/format';
import { branchParam, ownerPath } from '@/lib/owner/ids';
import { loadBranch, loadDashboard } from '@/lib/owner/load';
import { ZoneForm } from '../zone-form';

type Props = { params: Promise<{ restaurantId: string }>; searchParams: Promise<{ branch?: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.zone');
  return { title: t('newTitle') };
}

export default async function NewZonePage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { branch: branchQuery } = await searchParams;
  const data = await loadDashboard(restaurantId);
  const settings = await loadBranch(restaurantId, branchParam(branchQuery));
  if (!settings.can.zones) notFound();
  const t = await getTranslations('owner.zone');
  return (
    <>
      <PageHeader title={t('newTitle')} description={t('newIntro')} />
      <ZoneForm
        restaurantId={restaurantId}
        branchId={settings.branch.id}
        zoneId={null}
        locales={data.restaurant.enabled_locales}
        defaultLocale={data.restaurant.default_locale}
        currency={currencySymbol(data.restaurant.currency, (await getLocale()) as Locale)}
        defaults={{ name: {}, fee: '', min_order: '', is_active: true }}
        cancelHref={ownerPath(restaurantId, 'delivery', { branch: settings.branch.id })}
      />
    </>
  );
}
