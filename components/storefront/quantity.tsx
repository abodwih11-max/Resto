'use client';

import { MAX_QUANTITY } from '@/lib/storefront/cart';
import { cn } from '@/lib/utils';

/** − 2 + : the minus removes the line at 1 when `min` is 0 (cart), stops at 1 otherwise. */
export function Quantity({ value, onChange, min = 1, lessLabel, moreLabel, size = 'md', testId }: {
  value: number;
  onChange: (value: number) => void;
  min?: 0 | 1;
  lessLabel: string;
  moreLabel: string;
  size?: 'sm' | 'md';
  testId?: string;
}) {
  const button = cn(
    'sf-button grid place-items-center border border-sf-line font-semibold text-sf-text disabled:opacity-40',
    size === 'sm' ? 'size-8 text-base' : 'size-11 text-xl',
  );
  return (
    <div className="flex items-center gap-2" data-testid={testId}>
      <button type="button" className={button} aria-label={lessLabel} disabled={value <= min} onClick={() => onChange(value - 1)}>
        <span aria-hidden>−</span>
      </button>
      <output className={cn('min-w-6 text-center font-semibold tabular-nums', size === 'sm' ? 'text-sm' : 'text-base')} aria-live="polite">
        {value}
      </output>
      <button type="button" className={button} aria-label={moreLabel} disabled={value >= MAX_QUANTITY} onClick={() => onChange(value + 1)}>
        <span aria-hidden>+</span>
      </button>
    </div>
  );
}
