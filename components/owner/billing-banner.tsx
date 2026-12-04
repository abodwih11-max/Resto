import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Alert } from '@/components/ui/display';
import { billingBanner, type BannerKind } from '@/lib/billing';
import type { SubscriptionSummary } from '@/lib/db/types';
import { PLATFORM_TIME_ZONE, type Locale } from '@/lib/i18n/config';
import { formatDay } from '@/lib/i18n/format';
import { ownerPath } from '@/lib/owner/ids';
import { todayIn } from '@/lib/stats/period';

const TONE: Record<BannerKind, 'info' | 'warning' | 'error'> = {
  pending_payment: 'info',
  trial_ending: 'info',
  renewal_soon: 'info',
  payment_overdue: 'warning',
  grace_period: 'warning',
  suspended: 'error',
};

/**
 * The subscription's state above every dashboard page, for those who see billing (owners): when
 * a payment is due or late, when the page is off, and in the last week of a trial or paid period.
 */
export async function BillingBanner({
  restaurantId,
  summary,
  timeZone,
}: {
  restaurantId: string;
  summary: SubscriptionSummary | null;
  timeZone: string | null;
}) {
  const banner = billingBanner(summary, todayIn(timeZone ?? PLATFORM_TIME_ZONE));
  if (!banner) return null;
  const t = await getTranslations('owner.billing.banner');
  const locale = (await getLocale()) as Locale;
  return (
    <div className="mb-4" data-testid="billing-banner" data-kind={banner.kind}>
      <Alert tone={TONE[banner.kind]}>
        <span>{t(banner.kind, { date: banner.date ? formatDay(banner.date, locale) : '' })}</span>{' '}
        <Link href={ownerPath(restaurantId, 'billing')} className="font-medium underline">
          {t('open')}
        </Link>
      </Alert>
    </div>
  );
}
