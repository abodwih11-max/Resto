import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import { loadDashboard, loadMenu } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { CategoryForm } from '../category-form';

type Props = { params: Promise<{ restaurantId: string; categoryId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.category');
  return { title: t('editTitle') };
}

export default async function EditCategoryPage({ params }: Props) {
  const { restaurantId, categoryId } = await params;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_write) notFound();
  const menu = await loadMenu(restaurantId);
  const category = menu.categories.find((c) => c.id === categoryId);
  if (!category) notFound();
  const t = await getTranslations('owner.category');
  return (
    <>
      <PageHeader title={t('editTitle')} />
      <CategoryForm
        restaurantId={restaurantId}
        categoryId={category.id}
        locales={data.restaurant.enabled_locales}
        defaultLocale={data.restaurant.default_locale}
        defaults={{ name: category.name, is_visible: category.is_visible }}
        cancelHref={ownerPath(restaurantId, 'menu')}
      />
    </>
  );
}
