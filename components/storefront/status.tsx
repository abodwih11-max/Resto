'use client';

import { useTranslations } from 'next-intl';
import type { Locale } from '@/lib/i18n/config';
import { describeMoment } from '@/lib/storefront/hours';
import type { BranchState } from '@/lib/storefront/status';
import { cn } from '@/lib/utils';

/** "Open now", "Closed now, opens tomorrow at 09:00", "Orders paused until 20:30"... */
export function useStateText(): (state: BranchState, now: Date, timeZone: string, locale: Locale) => string {
  const t = useTranslations('storefront');
  return (state, now, timeZone, locale) => {
    const when = (at: Date) => {
      const parts = describeMoment(at, now, timeZone, locale);
      return t(`when.${parts.when}`, { time: parts.time, day: parts.day });
    };
    switch (state.kind) {
      case 'open':
        return t('status.open');
      case 'paused':
        return t('status.paused', { when: when(state.until) });
      case 'back':
        return state.at ? t('status.back', { when: when(state.at) }) : t('status.closed');
      case 'closed':
        return state.opens ? t('status.opens', { when: when(state.opens) }) : t('status.closed');
    }
  };
}

export function StatusLine({ state, text, className }: { state: BranchState; text: string; className?: string }) {
  const tone = state.kind === 'open' ? 'bg-emerald-500' : state.kind === 'paused' ? 'bg-amber-500' : 'bg-red-500';
  return (
    <p className={cn('flex items-center gap-2 text-sm font-medium', className)} data-testid="branch-status" data-state={state.kind}>
      <span className={cn('size-2.5 shrink-0 rounded-full', tone)} aria-hidden />
      <span>{text}</span>
    </p>
  );
}
