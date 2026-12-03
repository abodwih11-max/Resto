import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ConfirmButton } from '@/components/owner/confirm-button';
import { BlockNumber } from '@/components/owner/orders/block-number';
import { PageNotice } from '@/components/owner/page-notice';
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from '@/components/ui/display';
import type { Locale } from '@/lib/i18n/config';
import { formatDay } from '@/lib/i18n/format';
import { ownerPath } from '@/lib/owner/ids';
import { loadBlockedCustomers, loadBranch, loadDashboard } from '@/lib/owner/load';
import { countryCodeOf, CUSTOMER_PHONE_COUNTRIES } from '@/lib/validation/phone';
import { unblockNumberAction } from '../actions';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.orders.blocked');
  return { title: t('title') };
}

// Numbers that may not order from this restaurant (prank or abusive orders). place_order refuses
// them; other restaurants are not affected.
export default async function BlockedNumbersPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.block) notFound();
  const blocked = await loadBlockedCustomers(restaurantId);
  const t = await getTranslations('owner.orders');
  const locale = (await getLocale()) as Locale;

  // local numbers are typed with the restaurant's own country code first
  const main = data.branches.length > 0 ? await loadBranch(restaurantId, null) : null;
  const own = main ? countryCodeOf(main.branch.whatsapp_e164) : null;
  const country = own && (CUSTOMER_PHONE_COUNTRIES as readonly string[]).includes(own) ? own : undefined;

  return (
    <>
      <PageHeader
        back={
          <Link href={ownerPath(restaurantId, 'orders')} className="text-sm text-stone-500 hover:text-stone-800 hover:underline">
            {t('detail.back')}
          </Link>
        }
        title={t('blocked.title')}
        description={t('blocked.intro')}
      />
      <PageNotice error={error} />
      <div className="space-y-6">
        <Card>
          <CardHeader title={t('blocked.addTitle')} />
          <CardBody>
            <BlockNumber restaurantId={restaurantId} country={country} />
          </CardBody>
        </Card>
        {blocked.length === 0 ? (
          <EmptyState title={t('blocked.empty')} />
        ) : (
          <Card>
            <CardHeader title={t('blocked.listTitle', { count: blocked.length })} />
            <ul className="divide-y divide-stone-100" data-testid="blocked-list">
              {blocked.map((entry) => (
                <li key={entry.phone} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold text-stone-900">
                      <span dir="ltr">{entry.phone}</span>
                    </p>
                    {entry.reason ? <p className="break-words text-stone-700">{entry.reason}</p> : null}
                    <p className="text-xs text-stone-500">
                      {entry.created_by
                        ? t('blocked.byOn', { name: entry.created_by, date: formatDay(entry.created_at, locale) })
                        : t('blocked.on', { date: formatDay(entry.created_at, locale) })}
                    </p>
                  </div>
                  <form action={unblockNumberAction.bind(null, restaurantId, entry.phone)}>
                    <ConfirmButton label={t('blocked.unblock')} confirmLabel={t('blocked.unblockConfirm')} cancelLabel={t('blocked.back')} />
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
