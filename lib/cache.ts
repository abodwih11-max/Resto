import 'server-only';

import { revalidateTag } from 'next/cache';

// The restaurant page (milestone 5) caches its data under this tag, so it stays fast for every
// visitor and is rebuilt only after the restaurant changes something.
export function storefrontTag(restaurantId: string): string {
  return `storefront:${restaurantId}`;
}

/** Called by every dashboard change that visitors can see. */
export function storefrontChanged(restaurantId: string): void {
  revalidateTag(storefrontTag(restaurantId), 'max');
}
