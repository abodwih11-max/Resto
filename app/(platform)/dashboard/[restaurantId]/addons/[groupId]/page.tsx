import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { currencySymbol } from '@/lib/i18n/format';
import { loadDashboard, loadMenu } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { priceText } from '@/lib/validation/localized';
import { AddonGroupForm } from '../addon-group-form';

type Props = { params: Promise<{ restaurantId: string; groupId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.group');
  return { title: t('editTitle') };
}

export default async function EditAddonGroupPage({ params }: Props) {
  const { restaurantId, groupId } = await params;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_write) notFound();
  const menu = await loadMenu(restaurantId);
  const group = menu.addon_groups.find((g) => g.id === groupId);
  if (!group) notFound();
  const t = await getTranslations('owner.group');
  return (
    <>
      <PageHeader title={t('editTitle')} description={t('editIntro', { count: group.product_count })} />
      <AddonGroupForm
        restaurantId={restaurantId}
        locales={data.restaurant.enabled_locales}
        defaultLocale={data.restaurant.default_locale}
        currency={currencySymbol(data.restaurant.currency, (await getLocale()) as Locale)}
        cancelHref={ownerPath(restaurantId, 'addons')}
        initial={{
          id: group.id,
          name: group.name,
          required: group.min_select > 0,
          min_select: String(Math.max(group.min_select, 1)),
          max_select: group.max_select === null ? '' : String(group.max_select),
          addons: group.addons.map((a) => ({
            key: a.id,
            id: a.id,
            name: a.name,
            price: Number(a.price) > 0 ? priceText(Number(a.price)) : '',
            is_available: a.is_available,
          })),
        }}
      />
    </>
  );
}
