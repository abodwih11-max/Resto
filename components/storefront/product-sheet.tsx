'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatLocale } from '@/lib/i18n/format';
import {
  checkSelection,
  defaultSelection,
  makeLine,
  MAX_ITEM_NOTE,
  toggleAddon,
  unitCents,
  fromCents,
  type CartLine,
  type Selection,
} from '@/lib/storefront/cart';
import type { GroupView, ProductView } from '@/lib/storefront/view';
import { cn } from '@/lib/utils';
import { Badge } from './product-card';
import { Photo } from './photo';
import { Quantity } from './quantity';
import { CloseButton, Sheet } from './sheet';

type Props = {
  product: ProductView | null;
  money: (amount: number) => string;
  /** shown above the add button when ordering is not possible right now */
  notice: string | null;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
};

export function ProductSheet({ product, money, notice, onClose, onAdd }: Props) {
  return (
    <Sheet open={product !== null} onClose={onClose} labelledBy="product-title" testId="product-sheet">
      {product ? <ProductForm key={product.id} product={product} money={money} notice={notice} onClose={onClose} onAdd={onAdd} /> : null}
    </Sheet>
  );
}

function ProductForm({ product, money, notice, onClose, onAdd }: Props & { product: ProductView }) {
  const t = useTranslations('storefront.product');
  const locale = useLocale();
  const [selection, setSelection] = useState<Selection>(() => defaultSelection(product));
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);

  const check = checkSelection(product, selection);
  const unit = unitCents(product, selection);
  const total = unit === null ? null : unit * quantity;
  const soldOut = useTranslations('storefront.menu')('soldOut');
  const missing = [
    ...(check.sizeMissing ? [t('size')] : []),
    ...check.groups.map((g) => g.name),
  ];

  function add() {
    if (!check.ok) {
      setTried(true);
      const first = check.sizeMissing ? 'product-sizes' : check.groups[0] ? `group-${check.groups[0].groupId}` : null;
      if (first) document.getElementById(first)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    onAdd(makeLine(product.id, selection, quantity, note));
  }

  return (
    <div className="flex max-h-[inherit] flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative">
          {product.image ? (
            <Photo src={product.image.full} alt={product.image.alt} width={1200} height={900} loading="eager" className="aspect-[4/3] max-h-72 w-full object-cover" />
          ) : null}
          <div className={cn('flex items-start justify-between gap-3 px-4 pt-4', product.image && 'absolute inset-x-0 top-0 justify-end')}>
            {product.image ? null : <ProductTitle product={product} />}
            <CloseButton label={t('close')} onClick={onClose} />
          </div>
        </div>

        <div className="space-y-5 p-4">
          {product.image ? <ProductTitle product={product} /> : null}
          {product.description ? <p className="text-sm text-sf-muted">{product.description}</p> : null}
          {!product.available ? <p className="rounded-xl bg-sf-surface p-3 text-sm font-medium">{t('unavailable')}</p> : null}

          {product.variants.length > 0 ? (
            <fieldset id="product-sizes" className="space-y-2" aria-invalid={tried && check.sizeMissing ? true : undefined}>
              <legend className="mb-2 flex w-full items-center justify-between gap-2 font-semibold">
                <span>{t('size')}</span>
                <span className={cn('text-xs font-medium', tried && check.sizeMissing ? 'text-red-600' : 'text-sf-muted')}>{t('required')}</span>
              </legend>
              {product.variants.map((variant) => (
                <label
                  key={variant.id}
                  className={cn(
                    'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-sf-line px-3',
                    selection.variantId === variant.id && 'border-sf-accent',
                    !variant.available && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <input
                    type="radio"
                    name="size"
                    value={variant.id}
                    className="size-5 accent-[var(--sf-primary)]"
                    checked={selection.variantId === variant.id}
                    disabled={!variant.available}
                    onChange={() => setSelection({ ...selection, variantId: variant.id })}
                  />
                  <span className="flex-1">{variant.name}</span>
                  <span className="text-sm font-medium">{variant.available ? money(variant.price) : soldOut}</span>
                </label>
              ))}
            </fieldset>
          ) : null}

          {product.groups.map((group) => (
            <GroupChoice
              key={group.id}
              group={group}
              selection={selection}
              invalid={tried && check.groups.some((g) => g.groupId === group.id)}
              money={money}
              onToggle={(addonId) => setSelection(toggleAddon(product, selection, group.id, addonId))}
            />
          ))}

          <div className="space-y-1.5">
            <label htmlFor="product-note" className="block text-sm font-semibold">
              {t('note')}
            </label>
            <textarea
              id="product-note"
              value={note}
              maxLength={MAX_ITEM_NOTE}
              rows={2}
              placeholder={t('notePlaceholder')}
              onChange={(event) => setNote(event.target.value)}
              className="block w-full rounded-xl border border-sf-line bg-sf-bg px-3 py-2 text-base placeholder:text-sf-muted focus:border-sf-accent focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div className="space-y-2 border-t border-sf-line bg-sf-bg p-4">
        {tried && !check.ok && missing.length > 0 ? (
          <p className="text-sm font-medium text-red-600" role="alert">
            {t('missing', { groups: new Intl.ListFormat(formatLocale(locale), { type: 'conjunction' }).format(missing) })}
          </p>
        ) : null}
        {notice ? <p className="text-sm text-sf-muted">{notice}</p> : null}
        <div className="flex items-center gap-3">
          <Quantity value={quantity} onChange={setQuantity} lessLabel={t('less')} moreLabel={t('more')} />
          <button
            type="button"
            onClick={add}
            disabled={!product.available}
            className="sf-button h-12 min-w-0 flex-1 bg-sf-primary px-4 font-semibold text-sf-on-primary disabled:opacity-50"
            data-testid="add-to-cart"
          >
            {total === null ? t('addPlain') : t('add', { price: money(fromCents(total)) })}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProductTitle({ product }: { product: ProductView }) {
  const t = useTranslations('storefront.menu');
  return (
    <div className="min-w-0 space-y-1.5">
      <h2 id="product-title" className="text-xl font-bold leading-snug">
        {product.name}
      </h2>
      {product.isNew || product.isFeatured ? (
        <div className="flex gap-1.5">
          {product.isNew ? <Badge tone="accent">{t('new')}</Badge> : null}
          {product.isFeatured ? <Badge tone="accent">{t('featured')}</Badge> : null}
        </div>
      ) : null}
    </div>
  );
}

function ruleOf(group: GroupView): { key: 'pickOne' | 'pickExactly' | 'pickAtLeast' | 'pickUpTo' | 'pickBetween'; values: Record<string, string> } | null {
  const { min, max } = group;
  if (max === 1) return { key: 'pickOne', values: {} };
  if (min > 0 && max === min) return { key: 'pickExactly', values: { count: String(min) } };
  if (min > 0 && max === null) return { key: 'pickAtLeast', values: { min: String(min) } };
  if (min === 0 && max !== null) return { key: 'pickUpTo', values: { max: String(max) } };
  if (min > 0 && max !== null) return { key: 'pickBetween', values: { min: String(min), max: String(max) } };
  return null;
}

function GroupChoice({ group, selection, invalid, money, onToggle }: {
  group: GroupView;
  selection: Selection;
  invalid: boolean;
  money: (amount: number) => string;
  onToggle: (addonId: string) => void;
}) {
  const t = useTranslations('storefront.product');
  const soldOut = useTranslations('storefront.menu')('soldOut');
  const rule = ruleOf(group);
  const single = group.min === 1 && group.max === 1;
  return (
    <fieldset id={`group-${group.id}`} className="space-y-2" aria-invalid={invalid || undefined} data-testid="option-group">
      <legend className="mb-2 flex w-full items-center justify-between gap-2">
        <span className="font-semibold">{group.name}</span>
        <span className={cn('text-xs font-medium', invalid ? 'text-red-600' : 'text-sf-muted')}>
          {rule ? `${t(rule.key, rule.values)} · ` : ''}
          {group.min > 0 ? t('required') : t('optional')}
        </span>
      </legend>
      {group.addons.map((addon) => {
        const chosen = selection.addonIds.includes(addon.id);
        return (
          <label
            key={addon.id}
            className={cn(
              'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-sf-line px-3',
              chosen && 'border-sf-accent',
              !addon.available && 'cursor-not-allowed opacity-50',
            )}
          >
            <input
              type={single ? 'radio' : 'checkbox'}
              name={`group-${group.id}`}
              value={addon.id}
              className="size-5 accent-[var(--sf-primary)]"
              checked={chosen}
              disabled={!addon.available}
              onChange={() => onToggle(addon.id)}
            />
            <span className="flex-1">{addon.name}</span>
            {addon.available ? (
              addon.price > 0 ? <span className="text-sm text-sf-muted">{t('plus', { price: money(addon.price) })}</span> : null
            ) : (
              <span className="text-xs text-sf-muted">{soldOut}</span>
            )}
          </label>
        );
      })}
    </fieldset>
  );
}
