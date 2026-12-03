'use client';

import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Template } from '@/lib/db/types';
import { formatMoney } from '@/lib/i18n/format';
import { fromCents, makeLine, orderTypes, type CartLine } from '@/lib/storefront/cart';
import { weekdayName, weekTable, localClock } from '@/lib/storefront/hours';
import { saveLanguage } from '@/lib/storefront/memory';
import { menuPartsOf, parseMenuPath, productPath, storefrontPath, type RestaurantRef } from '@/lib/storefront/paths';
import { branchState, canOrder, type BranchState } from '@/lib/storefront/status';
import { findProduct, productIndex, type BranchView, type CategoryView, type MenuView, type ProductView } from '@/lib/storefront/view';
import { cn } from '@/lib/utils';
import { CheckoutSheet } from './checkout-sheet';
import { useCart, useNow } from './hooks';
import { useVisitTracker } from './use-visit-tracker';
import { Photo } from './photo';
import { ProductCard } from './product-card';
import { ProductSheet } from './product-sheet';
import { StatusLine, useStateText } from './status';

type Props = {
  view: MenuView;
  template: Template;
  /** when the server built the page: the first render in the browser uses the same clock */
  renderedAt: number;
  /** a section link (/abu-ali/shawarma): the page opens scrolled to it */
  initialSection: string | null;
};

export function Storefront({ view, template, renderedAt, initialSection }: Props) {
  const t = useTranslations('storefront');
  const locale = view.locale;
  const ref: RestaurantRef = useMemo(() => ({ slug: view.restaurant.slug, default_locale: view.restaurant.defaultLocale }), [view]);
  const products = useMemo(() => productIndex(view), [view]);
  const cart = useCart(view.restaurant.id, products);
  const now = useNow(renderedAt);
  const branch = view.branch;
  const state: BranchState | null = branch ? branchState(branch, now) : null;
  const describeState = useStateText();
  const stateText = state && branch ? describeState(state, now, branch.timing.timezone, locale) : '';
  const money = useCallback((amount: number) => formatMoney(amount, view.restaurant.currency, locale), [view.restaurant.currency, locale]);

  // The open product comes from the address (/abu-ali/<section>/<product>): links can be shared,
  // and the phone's back button closes the sheet.
  const pathname = usePathname();
  const menuParts = menuPartsOf(pathname, ref);
  const target = parseMenuPath(menuParts);
  const openProduct = target?.kind === 'product' ? findProduct(view, target.product) : null;
  const pushed = useRef(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const tracker = useVisitTracker(view.restaurant.id, branch?.id ?? null, locale);
  const openProductId = openProduct?.id ?? null;

  useEffect(() => {
    if (openProductId) tracker.track({ event: 'product_view', product_id: openProductId });
  }, [openProductId, tracker]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (initialSection) document.getElementById(`section-${initialSection}`)?.scrollIntoView();
  }, [initialSection]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function showProduct(product: ProductView) {
    pushed.current = true;
    window.history.pushState(null, '', productPath(ref, locale, product.categorySlug, product.slug));
  }

  function closeProduct() {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else {
      window.history.replaceState(null, '', storefrontPath(ref, locale));
    }
  }

  function addToCart(line: CartLine, product: ProductView) {
    cart.add(line);
    tracker.track({ event: 'add_to_cart', product_id: product.id });
    setToast(t('product.added', { name: product.name }));
  }

  const closedNotice = state && !canOrder(state) ? stateText : null;

  return (
    <>
      {view.mode === 'demo' ? (
        <div className="flex flex-wrap items-center justify-center gap-2 bg-sf-text px-4 py-2 text-center text-xs text-sf-bg" data-testid="demo-banner">
          <span className="rounded-full bg-sf-bg px-2 py-0.5 font-semibold text-sf-text">{t('demo.badge')}</span>
          <span>{t('demo.note')}</span>
        </div>
      ) : null}

      <Header view={view} branch={branch} state={state} stateText={stateText} menuParts={menuParts} money={money} now={now} />

      {view.categories.length > 0 ? <SectionNav categories={view.categories} /> : null}

      <main className={cn('mx-auto max-w-3xl px-4 pt-4', cart.count > 0 ? 'pb-32' : 'pb-16')}>
        {view.categories.length === 0 ? <p className="py-16 text-center text-sf-muted">{t('menu.empty')}</p> : null}
        <div className="space-y-8">
          {view.categories.map((category) => (
            <section key={category.id} id={`section-${category.slug}`} className="sf-section" aria-labelledby={`title-${category.slug}`}>
              <h2 id={`title-${category.slug}`} className="mb-3 text-lg font-bold">
                {category.name}
              </h2>
              <div className={template === 'fast_food' ? 'grid grid-cols-2 gap-3 sm:grid-cols-3' : 'grid gap-3 md:grid-cols-2'}>
                {category.products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    template={template}
                    href={productPath(ref, locale, product.categorySlug, product.slug)}
                    money={money}
                    onOpen={() => showProduct(product)}
                    onQuickAdd={() => addToCart(quickLine(product), product)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </main>

      {cart.loaded && cart.count > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => {
              setCheckoutOpen(true);
              tracker.track({ event: 'checkout_start' });
            }}
            className="sf-button mx-auto flex h-14 w-full max-w-3xl items-center justify-between gap-3 bg-sf-primary px-5 font-bold text-sf-on-primary shadow-lg"
            data-testid="cart-bar"
          >
            <span className="flex items-center gap-2">
              <span className="grid min-w-7 place-items-center rounded-full bg-sf-on-primary px-1.5 text-sm text-sf-primary">{cart.count}</span>
              <span>{t('cart.view')}</span>
            </span>
            <span>{money(fromCents(cart.subtotalCents))}</span>
          </button>
        </div>
      ) : null}

      {toast ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-4" role="status" aria-live="polite">
          <p className="rounded-full bg-sf-text px-4 py-2 text-sm font-medium text-sf-bg shadow-lg">{toast}</p>
        </div>
      ) : null}

      <ProductSheet
        product={openProduct}
        money={money}
        notice={closedNotice}
        onClose={closeProduct}
        onAdd={(line) => {
          const product = products.get(line.productId);
          if (product) addToCart(line, product);
          closeProduct();
        }}
      />

      {branch && state ? (
        <CheckoutSheet
          open={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          view={view}
          branch={branch}
          cart={cart}
          state={state}
          stateText={stateText}
          money={money}
        />
      ) : null}
    </>
  );
}

/** A product without sizes or options goes straight to the cart (its only size, if one). */
function quickLine(product: ProductView): CartLine {
  return makeLine(product.id, { variantId: product.variants.find((v) => v.available)?.id ?? null, addonIds: [] }, 1, '');
}

function Header({ view, branch, state, stateText, menuParts, money, now }: {
  view: MenuView;
  branch: BranchView | null;
  state: BranchState | null;
  stateText: string;
  menuParts: string[];
  money: (amount: number) => string;
  now: Date;
}) {
  const t = useTranslations('storefront');
  const languages = useTranslations('language');
  const { restaurant } = view;
  const ref = { slug: restaurant.slug, default_locale: restaurant.defaultLocale };
  const types = branch ? orderTypes(branch) : [];
  const fees = branch && types.includes('delivery') ? branch.zones.map((z) => z.fee) : [];
  const lowestFee = fees.length > 0 ? Math.min(...fees) : null;
  const deliveryText =
    lowestFee === null ? null
      : lowestFee > 0 ? t('info.deliveryFrom', { fee: money(lowestFee) })
      : fees.every((fee) => fee === 0) ? t('info.freeDelivery')
      : t('info.freeSome');

  return (
    <header>
      <div className="relative">
        {restaurant.cover ? (
          <Photo src={restaurant.cover} alt="" width={1600} height={600} loading="eager" fetchPriority="high" className="h-40 w-full object-cover sm:h-56" />
        ) : (
          <div className="h-24 w-full bg-sf-primary sm:h-32" aria-hidden />
        )}
        {restaurant.enabledLocales.length > 1 ? (
          <nav aria-label={languages('label')} className="absolute end-3 top-3 flex gap-1 rounded-full bg-black/45 p-1 backdrop-blur-sm">
            {restaurant.enabledLocales.map((code) => (
              <a
                key={code}
                href={storefrontPath(ref, code, ...menuParts)}
                hrefLang={code}
                lang={code}
                aria-current={code === view.locale ? 'true' : undefined}
                onClick={() => saveLanguage(restaurant.id, code)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-semibold text-white',
                  code === view.locale && 'bg-white text-black',
                )}
              >
                {languages(code)}
              </a>
            ))}
          </nav>
        ) : null}
      </div>

      <div className="mx-auto max-w-3xl px-4">
        <div className="flex items-end gap-3">
          {restaurant.logo ? (
            <Photo
              src={restaurant.logo}
              alt=""
              width={160}
              height={160}
              loading="eager"
              className="relative -mt-10 size-20 shrink-0 rounded-2xl border-4 border-sf-bg bg-sf-bg object-cover shadow-sm"
            />
          ) : null}
          <h1 className={cn('min-w-0 text-2xl font-bold leading-tight', restaurant.logo ? 'pb-1' : 'pt-4')}>{restaurant.name}</h1>
        </div>
        {restaurant.description ? <p className="mt-2 text-sf-muted">{restaurant.description}</p> : null}

        {branch && state ? (
          <div className="mt-3 space-y-2">
            <StatusLine state={state} text={stateText} />
            <ul className="flex flex-wrap gap-2 text-xs" aria-label={t('hours.title')}>
              <Chip>{t('info.prep', { minutes: branch.prepMinutes, shown: String(branch.prepMinutes) })}</Chip>
              {types.length === 0 ? <Chip>{t('info.noOrders')}</Chip> : null}
              {deliveryText ? <Chip>{deliveryText}</Chip> : null}
              {types.length === 1 && types[0] === 'pickup' ? <Chip>{t('info.pickupOnly')}</Chip> : null}
              {branch.minOrder > 0 ? <Chip>{t('info.minOrder', { amount: money(branch.minOrder) })}</Chip> : null}
            </ul>
            <Hours branch={branch} locale={view.locale} now={now} />
          </div>
        ) : null}
      </div>
    </header>
  );
}

function Chip({ children }: { children: string }) {
  return <li className="rounded-full bg-sf-surface px-3 py-1 font-medium">{children}</li>;
}

function Hours({ branch, locale, now }: { branch: BranchView; locale: MenuView['locale']; now: Date }) {
  const t = useTranslations('storefront.hours');
  const today = localClock(now, branch.timing.timezone).dow;
  const week = weekTable(branch.timing.hours);
  if (week.every((day) => day.shifts.length === 0) && !branch.address) return null;
  return (
    <details className="group rounded-xl bg-sf-surface px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium marker:text-sf-muted">{t('title')}</summary>
      <table className="mt-2 w-full">
        <tbody>
          {week.map(({ day, shifts }) => (
            <tr key={day} className={cn(day === today && 'font-semibold')}>
              <th scope="row" className="py-0.5 text-start font-[inherit]">
                {weekdayName(day, locale)}
                {day === today ? <span className="text-sf-muted"> · {t('today')}</span> : null}
              </th>
              <td className="py-0.5 text-end">
                {shifts.length === 0 ? (
                  <span className="text-sf-muted">{t('closed')}</span>
                ) : shifts.length === 1 && shifts[0]!.opens === '00:00' && shifts[0]!.closes === '24:00' ? (
                  t('allDay')
                ) : (
                  <span dir="ltr">{shifts.map((s) => `${s.opens}–${s.closes}`).join(', ')}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {branch.address ? (
        <p className="mt-2 border-t border-sf-line pt-2">
          <span className="text-sf-muted">{t('address')}: </span>
          {branch.address}
        </p>
      ) : null}
    </details>
  );
}

/** Section chips under the header; the one in view is highlighted as the visitor scrolls. */
function SectionNav({ categories }: { categories: CategoryView[] }) {
  const t = useTranslations('storefront.menu');
  const [active, setActive] = useState<string | null>(categories[0]?.slug ?? null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const sections = categories
      .map((c) => document.getElementById(`section-${c.slug}`))
      .filter((el): el is HTMLElement => el !== null);
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const first = visible[0];
        if (first) setActive(first.target.id.replace(/^section-/, ''));
      },
      { rootMargin: '-80px 0px -60% 0px' },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [categories]);

  useEffect(() => {
    const chip = listRef.current?.querySelector<HTMLElement>(`[data-section="${active}"]`);
    chip?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [active]);

  if (categories.length < 2) return null;
  return (
    <nav aria-label={t('sections')} className="sticky top-0 z-20 border-b border-sf-line bg-sf-bg/95 backdrop-blur">
      <ul ref={listRef} className="sf-chips mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 py-2.5">
        {categories.map((category) => (
          <li key={category.id} className="shrink-0">
            <a
              href={`#section-${category.slug}`}
              data-section={category.slug}
              aria-current={active === category.slug ? 'true' : undefined}
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(`section-${category.slug}`)?.scrollIntoView({ behavior: 'smooth' });
                setActive(category.slug);
              }}
              className={cn(
                'sf-button block whitespace-nowrap px-4 py-1.5 text-sm font-semibold',
                active === category.slug ? 'bg-sf-primary text-sf-on-primary' : 'bg-sf-surface text-sf-text',
              )}
            >
              {category.name}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
