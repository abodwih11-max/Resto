'use client';

import { useTranslations } from 'next-intl';
import { useNow } from '@/components/storefront/hooks';
import { agoParts, minutesSince } from '@/lib/orders/board';

/** "5 minutes ago", kept current while the page stays open. */
export function Since({ at, renderedAt }: { at: string; renderedAt: number }) {
  const t = useTranslations('owner.orders.ago');
  const now = useNow(renderedAt);
  const { key, count } = agoParts(minutesSince(at, now));
  return <span suppressHydrationWarning>{t(key, { count, shown: String(count) })}</span>;
}
