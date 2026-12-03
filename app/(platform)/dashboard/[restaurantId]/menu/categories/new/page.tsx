import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import { loadDashboard } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { CategoryForm } from '../category-form';

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.category');
  return { title: t('newTitle') };
}

export default async function NewCategoryPage({ params }: Props) {
  const { restaurantId } = await params;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_write) notFound();
  const t = await getTranslations('owner.category');
  return (
    <>
      <PageHeader title={t('newTitle')} description={t('newIntro')} />
      <CategoryForm
        restaurantId={restaurantId}
        categoryId={null}
        locales={data.restaurant.enabled_locales}
        defaultLocale={data.restaurant.default_locale}
        defaults={{ name: {}, is_visible: true }}
        cancelHref={ownerPath(restaurantId, 'menu')}
      />
    </>
  );
}
