'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { addLine, priceCart, setLineQuantity, type CartLine } from '@/lib/storefront/cart';
import { loadCart, saveCart, storageKeys } from '@/lib/storefront/memory';
import type { ProductView } from '@/lib/storefront/view';

/**
 * The time, starting from the moment the page was built (so the server's HTML and the first
 * render in the browser agree), then the browser's clock, every half minute.
 */
export function useNow(renderedAt: number, everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date(renderedAt));
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, everyMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return now;
}

export type Cart = ReturnType<typeof useCart>;

/** The cart, kept in this browser per restaurant (and in step with other tabs). */
export function useCart(restaurantId: string, products: Map<string, ProductView>) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    // the server has no cart: read it once the page is in the browser
    const first = window.setTimeout(() => {
      setLines(loadCart(restaurantId));
      setLoaded(true);
    }, 0);
    const key = storageKeys.cart(restaurantId);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key) setLines(loadCart(restaurantId));
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener('storage', onStorage);
    };
  }, [restaurantId]);

  const priced = useMemo(() => priceCart(lines, products), [lines, products]);

  const update = useCallback(
    (change: (current: CartLine[]) => CartLine[]) => {
      setLines((current) => {
        // lines that can no longer be ordered leave the cart with the next change
        const valid = current.filter((line) => priceCart([line], products).lines.length === 1);
        const next = change(valid);
        saveCart(restaurantId, next);
        return next;
      });
    },
    [restaurantId, products],
  );

  return {
    loaded,
    lines: priced.lines,
    dropped: priced.dropped,
    subtotalCents: priced.subtotalCents,
    count: priced.count,
    add: useCallback((line: CartLine) => update((current) => addLine(current, line)), [update]),
    setQuantity: useCallback((key: string, quantity: number) => update((current) => setLineQuantity(current, key, quantity)), [update]),
    clear: useCallback(() => update(() => []), [update]),
    /** forget lines that can no longer be ordered (after the visitor saw the notice) */
    cleanUp: useCallback(() => update((current) => current), [update]),
  };
}
