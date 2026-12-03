import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { loadDashboard, loadMenu } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { ProductForm } from '../product-form';
import { productFormOptions } from '../product-options';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ category?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.product');
  return { title: t('newTitle') };
}

export default async function NewProductPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { category } = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_write) notFound();
  const menu = await loadMenu(restaurantId);
  // a product always belongs to a section
  if (menu.categories.length === 0) redirect(ownerPath(restaurantId, 'menu/categories/new'));
  const t = await getTranslations('owner.product');
  const locale = (await getLocale()) as Locale;
  const options = await productFormOptions(data, menu, locale);
  const categoryId = menu.categories.some((c) => c.id === category) ? (category as string) : menu.categories[0]!.id;

  return (
    <>
      <PageHeader title={t('newTitle')} description={t('newIntro')} />
      <ProductForm
        restaurantId={restaurantId}
        options={options}
        cancelHref={ownerPath(restaurantId, 'menu')}
        groupsHref={ownerPath(restaurantId, 'addons/new')}
        initial={{
          category_id: categoryId,
          name: {},
          description: {},
          pricing: 'single',
          price: '',
          variants: [],
          addon_group_ids: [],
          is_visible: true,
          is_available: true,
          is_featured: false,
          is_new: false,
        }}
      />
    </>
  );
}
