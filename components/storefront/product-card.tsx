'use client';

import { useTranslations } from 'next-intl';
import type { MouseEvent } from 'react';
import type { Template } from '@/lib/db/types';
import type { ProductView } from '@/lib/storefront/view';
import { cn } from '@/lib/utils';
import { Photo } from './photo';

type Props = {
  product: ProductView;
  template: Template;
  href: string;
  money: (amount: number) => string;
  /** opens the product sheet (the address changes to the product's own link) */
  onOpen: () => void;
  /** adds straight to the cart: products without sizes or options */
  onQuickAdd: () => void;
};

function opensInPlace(event: MouseEvent) {
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);
}

export function ProductCard({ product, template, href, money, onOpen, onQuickAdd }: Props) {
  const t = useTranslations('storefront.menu');
  const price = product.price === null ? null : product.priceFrom ? t('from', { price: money(product.price) }) : money(product.price);
  const grid = template === 'fast_food';

  const title = (
    <h3 className={cn('font-semibold leading-snug', grid ? 'text-sm' : 'text-base')}>
      {/* the whole card opens the product; a real link, so it can be shared and crawled */}
      <a
        href={href}
        className="after:absolute after:inset-0 after:rounded-[inherit] after:content-['']"
        onClick={(event) => {
          if (!opensInPlace(event)) return;
          event.preventDefault();
          onOpen();
        }}
      >
        {product.name}
      </a>
    </h3>
  );

  const badges =
    product.isNew || product.isFeatured || !product.available ? (
      <div className="flex flex-wrap gap-1.5">
        {!product.available ? <Badge tone="muted">{t('soldOut')}</Badge> : null}
        {product.isNew ? <Badge tone="accent">{t('new')}</Badge> : null}
        {product.isFeatured ? <Badge tone="accent">{t('featured')}</Badge> : null}
      </div>
    ) : null;

  const action = product.available ? (
    <button
      type="button"
      className="sf-button relative z-10 grid size-10 shrink-0 place-items-center bg-sf-primary text-2xl leading-none text-sf-on-primary shadow-sm"
      aria-label={product.needsChoice ? t('choose', { name: product.name }) : t('add', { name: product.name })}
      onClick={product.needsChoice ? onOpen : onQuickAdd}
      data-testid="quick-add"
    >
      <span aria-hidden>+</span>
    </button>
  ) : null;

  const footer = (
    <div className="mt-auto flex items-center justify-between gap-2 pt-2">
      {price ? <p className="text-sm font-semibold text-sf-accent">{price}</p> : <span />}
      {action}
    </div>
  );

  if (grid) {
    return (
      <article className={cn('sf-card relative flex flex-col overflow-hidden', !product.available && 'opacity-70')} data-testid="product-card" data-product={product.slug}>
        {product.image ? (
          <Photo src={product.image.thumb} alt={product.image.alt} width={480} height={360} className="aspect-[4/3] w-full object-cover" />
        ) : (
          <div className="grid aspect-[4/3] w-full place-items-center bg-sf-surface text-3xl" aria-hidden>
            🍽️
          </div>
        )}
        <div className="flex flex-1 flex-col gap-1 p-3">
          {title}
          {badges}
          {product.description ? <p className="line-clamp-2 text-xs text-sf-muted">{product.description}</p> : null}
          {footer}
        </div>
      </article>
    );
  }

  return (
    <article className={cn('sf-card relative flex gap-3 p-3', !product.available && 'opacity-70')} data-testid="product-card" data-product={product.slug}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {title}
        {badges}
        {product.description ? <p className="line-clamp-2 text-sm text-sf-muted">{product.description}</p> : null}
        {footer}
      </div>
      {product.image ? (
        <Photo
          src={product.image.thumb}
          alt={product.image.alt}
          width={480}
          height={480}
          className="size-[var(--sf-thumb)] shrink-0 self-start rounded-xl object-cover"
        />
      ) : null}
    </article>
  );
}

export function Badge({ tone, children }: { tone: 'accent' | 'muted'; children: string }) {
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium',
        tone === 'accent' ? 'bg-sf-primary text-sf-on-primary' : 'bg-sf-surface text-sf-muted',
      )}
    >
      {children}
    </span>
  );
}
