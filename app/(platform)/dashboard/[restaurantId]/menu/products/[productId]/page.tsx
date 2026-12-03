import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageNotice } from '@/components/owner/page-notice';
import { PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { pickLocalized } from '@/lib/i18n/config';
import { loadDashboard, loadMenu } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { priceText } from '@/lib/validation/localized';
import { DeleteProductForm } from '../delete-product-form';
import { ProductForm } from '../product-form';
import { productFormOptions } from '../product-options';
import { ProductPhotos } from '../product-photos';

type Props = {
  params: Promise<{ restaurantId: string; productId: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.product');
  return { title: t('editTitle') };
}

export default async function EditProductPage({ params, searchParams }: Props) {
  const { restaurantId, productId } = await params;
  const { notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_write) notFound();
  const menu = await loadMenu(restaurantId);
  const category = menu.categories.find((c) => c.products.some((p) => p.id === productId));
  const product = category?.products.find((p) => p.id === productId);
  if (!category || !product) notFound();
  const t = await getTranslations('owner.product');
  const locale = (await getLocale()) as Locale;
  const options = await productFormOptions(data, menu, locale);
  const sizes = product.variants.length > 0;

  return (
    <>
      <PageHeader title={pickLocalized(product.name, locale, data.restaurant.default_locale) || t('editTitle')} description={t('editIntro')} />
      <PageNotice notice={notice} error={error} />
      <div className="space-y-6">
        <ProductPhotos restaurantId={restaurantId} productId={product.id} images={product.images} />
        <ProductForm
          restaurantId={restaurantId}
          options={options}
          cancelHref={ownerPath(restaurantId, 'menu')}
          groupsHref={ownerPath(restaurantId, 'addons/new')}
          initial={{
            id: product.id,
            category_id: category.id,
            name: product.name,
            description: product.description,
            pricing: sizes ? 'sizes' : 'single',
            price: priceText(product.base_price),
            variants: product.variants.map((v) => ({
              key: v.id,
              id: v.id,
              name: v.name,
              price: priceText(Number(v.price)),
              is_default: v.is_default,
            })),
            addon_group_ids: product.addon_group_ids,
            is_visible: product.is_visible,
            is_available: product.is_available,
            is_featured: product.is_featured,
            is_new: product.is_new,
          }}
        />
        <DeleteProductForm restaurantId={restaurantId} productId={product.id} />
      </div>
    </>
  );
}
