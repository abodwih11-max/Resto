import 'server-only';

import { revalidateTag } from 'next/cache';

// Restaurant pages are built once and kept in Next.js' cache (see lib/services/storefront.ts):
// fast for every visitor and cheap however many come. They are rebuilt when the restaurant changes
// something (these tags), and every few minutes anyway (subscription changes made by the
// database's scheduled jobs, opening hours that come and go).

/** Everything cached for one restaurant's pages. */
export function storefrontTag(restaurantId: string): string {
  return `storefront:${restaurantId}`;
}

/** What a restaurant link leads to (which restaurant, if any). */
export function storefrontLinkTag(slug: string): string {
  return `storefront-link:${slug.toLowerCase()}`;
}

/**
 * Called by every change visitors can see. The next visit waits for the new page instead of
 * getting the old one once more, so owners see their change as soon as they open their page.
 */
export function storefrontChanged(restaurantId: string): void {
  revalidateTag(storefrontTag(restaurantId), { expire: 0 });
}

/** A link that now leads elsewhere: a new restaurant took it, or a restaurant changed its link. */
export function storefrontLinkChanged(slug: string): void {
  revalidateTag(storefrontLinkTag(slug), { expire: 0 });
}
