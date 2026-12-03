import { getTranslations } from 'next-intl/server';
import { Badge } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { formatDateTime } from '@/lib/i18n/format';

type Status = {
  open_now: boolean;
  orders_paused_until: string | null;
  temp_closed_until: string | null;
};

/** Open or closed right now, and whether orders are paused or the branch is closed for a while. */
export async function BranchStatus({ branch, locale, timeZone }: { branch: Status; locale: Locale; timeZone?: string }) {
  const t = await getTranslations('owner.status');
  return (
    <div className="space-y-2" data-testid="branch-status">
      <Badge tone={branch.open_now ? 'green' : 'neutral'}>{branch.open_now ? t('openNow') : t('closedNow')}</Badge>
      {branch.temp_closed_until ? (
        <p className="text-sm text-amber-800">{t('closedUntil', { time: formatDateTime(branch.temp_closed_until, locale, timeZone) })}</p>
      ) : null}
      {branch.orders_paused_until ? (
        <p className="text-sm text-amber-800">{t('pausedUntil', { time: formatDateTime(branch.orders_paused_until, locale, timeZone) })}</p>
      ) : null}
    </div>
  );
}
