'use client';

import { useEffect, useMemo } from 'react';
import type { Locale } from '@/lib/i18n/config';
import { createTracker, visitSource, withoutSource, type Tracker } from '@/lib/storefront/events';

/**
 * Visit statistics of the restaurant page (lib/storefront/events.ts): one menu view per page load,
 * with where the visit came from; the caller adds what the visitor does. The QR code's ?src= is
 * taken off the address, so a link copied from the page does not carry it.
 */
export function useVisitTracker(restaurantId: string, branchId: string | null, locale: Locale): Tracker {
  const tracker = useMemo(() => createTracker({ restaurantId, branchId }), [restaurantId, branchId]);

  useEffect(() => {
    const source = visitSource(window.location.search, document.referrer, window.location.host);
    tracker.track({ event: 'menu_view', source, locale });
    const clean = withoutSource(window.location.href);
    if (clean) window.history.replaceState(window.history.state, '', clean);

    const leave = () => tracker.flush();
    const hidden = () => {
      if (document.visibilityState === 'hidden') tracker.flush();
    };
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', hidden);
      tracker.flush();
    };
  }, [tracker, locale]);

  return tracker;
}
