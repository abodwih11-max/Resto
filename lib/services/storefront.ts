import 'server-only';

import { unstable_cache } from 'next/cache';
import { cache } from 'react';
import { storefrontLinkTag, storefrontTag } from '@/lib/cache';
import { createVisitorSupabase } from '@/lib/db/server';
import type { Storefront } from '@/lib/db/types';
import { isRestaurantSlug } from '@/lib/storefront/paths';

// The restaurant page's data, read the way any visitor may (get_storefront, publishable key) and
// cached by Next.js. Two layers, so a change made from the dashboard (which knows the restaurant's
// id, not its link) refreshes the page at once:
//   1. link -> restaurant id      kept a day; refreshed when an admin changes or assigns a link
//   2. the page data              tagged with the restaurant id (storefrontChanged) and refreshed
//                                 every few minutes anyway
// Both tags also land on the cached pages that used them, so the pages are rebuilt too.

/** Seconds before a restaurant page is rebuilt even without a change from the dashboard. */
export const STOREFRONT_REFRESH_SECONDS = 300;

async function fetchStorefront(slug: string): Promise<Storefront | null> {
  const { data, error } = await createVisitorSupabase().rpc('get_storefront', { p_slug: slug });
  if (error) throw new Error(`get_storefront failed: ${error.code ?? ''} ${error.message ?? ''}`);
  return (data as Storefront | null) ?? null;
}

class NotPublished extends Error {}

function restaurantIdOf(slug: string): Promise<string> {
  return unstable_cache(
    async () => {
      const data = await fetchStorefront(slug);
      // unknown and switched-off links are not remembered: they may come alive at any moment
      if (!data) throw new NotPublished(slug);
      return data.restaurant.id;
    },
    ['storefront-id', slug],
    { tags: [storefrontLinkTag(slug)], revalidate: 86_400 },
  )();
}

/** The published restaurant behind a link, or null (unknown, suspended, archived). */
export const loadStorefront = cache(async (slug: string): Promise<Storefront | null> => {
  const link = slug.toLowerCase();
  if (!isRestaurantSlug(link)) return null;
  let restaurantId: string;
  try {
    restaurantId = await restaurantIdOf(link);
  } catch (error) {
    if (error instanceof NotPublished) return null;
    throw error;
  }
  return unstable_cache(() => fetchStorefront(link), ['storefront', link], {
    tags: [storefrontTag(restaurantId), storefrontLinkTag(link)],
    revalidate: STOREFRONT_REFRESH_SECONDS,
  })();
});
