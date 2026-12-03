import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { InlineButton } from '@/components/owner/inline-button';
import { PageNotice } from '@/components/owner/page-notice';
import { LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from '@/components/ui/display';
import type { MenuProduct } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatMoney } from '@/lib/i18n/format';
import { mediaUrl } from '@/lib/media';
import { loadDashboard, loadMenu } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { moveItemAction, setProductFlagAction } from './actions';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.menu');
  return { title: t('title') };
}

function priceLabel(product: MenuProduct, currency: string, locale: Locale, from: (price: string) => string): string {
  if (product.variants.length > 0) {
    const lowest = Math.min(...product.variants.map((v) => Number(v.price)));
    return product.variants.length > 1 ? from(formatMoney(lowest, currency, locale)) : formatMoney(lowest, currency, locale);
  }
  return formatMoney(product.base_price ?? 0, currency, locale);
}

// The menu as visitors will see it, with everything the restaurant needs on a phone: one tap to
// mark a product sold out or hidden, arrows to reorder, and links to edit.
export default async function MenuPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.menu_read) notFound();
  const menu = await loadMenu(restaurantId);
  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const fallback = data.restaurant.default_locale;
  const currency = data.restaurant.currency;
  const write = menu.can_write;
  const name = (text: Parameters<typeof pickLocalized>[0]) => pickLocalized(text, locale, fallback);

  return (
    <>
      <PageHeader
        title={t('menu.title')}
        description={t('menu.intro')}
        actions={
          write ? (
            <LinkButton href={ownerPath(restaurantId, 'menu/categories/new')} size="sm">
              {t('menu.newCategory')}
            </LinkButton>
          ) : null
        }
      />
      <PageNotice notice={notice} error={error} />
      {!write ? (
        <Alert tone="info" className="mb-6">
          {t('common.readOnly')}
        </Alert>
      ) : null}

      {menu.categories.length === 0 ? (
        <EmptyState title={t('menu.emptyTitle')}>{t('menu.emptyHint')}</EmptyState>
      ) : (
        <div className="space-y-6">
          {menu.categories.map((category, categoryIndex) => (
            <Card key={category.id} data-testid="menu-category">
              <CardHeader
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words">{name(category.name)}</span>
                    {!category.is_visible ? <Badge>{t('common.hidden')}</Badge> : null}
                  </span>
                }
                description={t('menu.productCount', { count: category.products.length })}
                actions={
                  write ? (
                    <>
                      <form action={moveItemAction.bind(null, restaurantId, 'category', category.id, -1, 'menu')}>
                        <InlineButton label={t('menu.moveCategoryUp')}>
                          <span aria-hidden="true">↑</span>
                        </InlineButton>
                      </form>
                      <form action={moveItemAction.bind(null, restaurantId, 'category', category.id, 1, 'menu')}>
                        <InlineButton label={t('menu.moveCategoryDown')}>
                          <span aria-hidden="true">↓</span>
                        </InlineButton>
                      </form>
                      <LinkButton
                        href={ownerPath(restaurantId, `menu/categories/${category.id}`)}
                        variant="outline"
                        size="sm"
                        aria-label={t('menu.editCategory', { name: name(category.name) })}
                      >
                        {t('common.edit')}
                      </LinkButton>
                    </>
                  ) : null
                }
              />
              {category.products.length === 0 ? (
                <p className="px-4 py-4 text-sm text-stone-500 sm:px-6">{t('menu.noProducts')}</p>
              ) : (
                <ul className="divide-y divide-stone-100">
                  {category.products.map((product) => {
                    const image = mediaUrl(product.images[0]?.path, 'thumb');
                    return (
                      <li key={product.id} className="space-y-3 px-4 py-3 sm:px-6" data-testid="menu-product">
                        <div className="flex items-start gap-3">
                          {image ? (
                            <Image
                              src={image}
                              alt=""
                              width={56}
                              height={56}
                              unoptimized
                              loading="lazy"
                              className="size-14 shrink-0 rounded-lg bg-stone-100 object-cover"
                            />
                          ) : (
                            <div aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-xl text-stone-400">
                              🍽
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="font-medium break-words text-stone-900">{name(product.name)}</p>
                            <p className="text-sm text-stone-600">
                              {priceLabel(product, currency, locale, (price) => t('menu.fromPrice', { price }))}
                              {product.variants.length > 1 ? ` · ${t('menu.sizeCount', { count: product.variants.length })}` : ''}
                            </p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {!product.is_available ? <Badge tone="red">{t('common.soldOut')}</Badge> : null}
                              {!product.is_visible ? <Badge>{t('common.hidden')}</Badge> : null}
                              {product.is_new ? <Badge tone="blue">{t('common.isNew')}</Badge> : null}
                              {product.is_featured ? <Badge tone="violet">{t('common.featured')}</Badge> : null}
                            </div>
                          </div>
                        </div>
                        {write ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <form action={setProductFlagAction.bind(null, restaurantId, product.id, 'is_available', !product.is_available, 'menu')}>
                              <InlineButton>{product.is_available ? t('menu.markSoldOut') : t('menu.markAvailable')}</InlineButton>
                            </form>
                            <form action={setProductFlagAction.bind(null, restaurantId, product.id, 'is_visible', !product.is_visible, 'menu')}>
                              <InlineButton>{product.is_visible ? t('menu.hide') : t('menu.show')}</InlineButton>
                            </form>
                            <form action={moveItemAction.bind(null, restaurantId, 'product', product.id, -1, 'menu')}>
                              <InlineButton label={t('menu.moveProductUp')}>
                                <span aria-hidden="true">↑</span>
                              </InlineButton>
                            </form>
                            <form action={moveItemAction.bind(null, restaurantId, 'product', product.id, 1, 'menu')}>
                              <InlineButton label={t('menu.moveProductDown')}>
                                <span aria-hidden="true">↓</span>
                              </InlineButton>
                            </form>
                            <LinkButton
                              href={ownerPath(restaurantId, `menu/products/${product.id}`)}
                              variant="outline"
                              size="sm"
                              aria-label={t('menu.editProduct', { name: name(product.name) })}
                            >
                              {t('common.edit')}
                            </LinkButton>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
              {write ? (
                <div className="border-t border-stone-100 px-4 py-3 sm:px-6">
                  <Link
                    href={ownerPath(restaurantId, 'menu/products/new', { category: category.id })}
                    className="text-sm font-medium text-brand-700 hover:underline"
                    data-testid={`add-product-${categoryIndex}`}
                  >
                    {t('menu.newProduct')}
                  </Link>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
