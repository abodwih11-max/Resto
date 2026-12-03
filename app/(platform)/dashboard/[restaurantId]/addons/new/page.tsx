import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { currencySymbol } from '@/lib/i18n/format';
import { loadDashboard } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { AddonGroupForm } from '../addon-group-form';

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.group');
  return { title: t('newTitle') };
}

export default async function NewAddonGroupPage({ params }: Props) {
  const { restaurantId } = await params;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_write) notFound();
  const t = await getTranslations('owner.group');
  return (
    <>
      <PageHeader title={t('newTitle')} description={t('newIntro')} />
      <AddonGroupForm
        restaurantId={restaurantId}
        locales={data.restaurant.enabled_locales}
        defaultLocale={data.restaurant.default_locale}
        currency={currencySymbol(data.restaurant.currency, (await getLocale()) as Locale)}
        cancelHref={ownerPath(restaurantId, 'addons')}
        initial={{ name: {}, required: false, min_select: '1', max_select: '', addons: [] }}
      />
    </>
  );
}
