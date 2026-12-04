import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { TicketBadge } from '@/components/status-badges';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/display';
import { createServerSupabase } from '@/lib/db/server';
import type { Locale } from '@/lib/i18n/config';
import { formatDateTime } from '@/lib/i18n/format';
import { loadDashboard } from '@/lib/owner/load';
import { listOwnerTickets } from '@/lib/services/support';
import { SupportForm } from './forms';

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.help');
  return { title: t('title') };
}

/** The questions of the help page, in this order (texts: owner.help.faq.<key>.q / .a). */
const FAQ = ['orders', 'menu', 'photos', 'hours', 'pause', 'qr', 'languages', 'subscription'] as const;

// Help for everyone on the restaurant's team (common questions in the interface language), and
// for those with support.use (owners) a request form that reaches the platform team, with the
// requests they sent and where each one stands.
export default async function HelpPage({ params }: Props) {
  const { restaurantId } = await params;
  const data = await loadDashboard(restaurantId);
  const t = await getTranslations('owner.help');
  const locale = (await getLocale()) as Locale;
  const tickets = data.can.support ? await listOwnerTickets(await createServerSupabase(), restaurantId) : null;
  if (tickets && !tickets.ok) throw new Error(`support_list_tickets failed: ${tickets.error.key}`);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title={t('faqTitle')} />
          <ul className="divide-y divide-stone-100" data-testid="faq">
            {FAQ.map((key) => (
              <li key={key}>
                <details className="group px-4 py-3 sm:px-6">
                  <summary className="cursor-pointer font-medium text-stone-900">{t(`faq.${key}.q`)}</summary>
                  <p className="mt-2 text-sm leading-relaxed whitespace-pre-line text-stone-700">{t(`faq.${key}.a`)}</p>
                </details>
              </li>
            ))}
          </ul>
        </Card>
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {data.can.support ? (
            <>
              <Card>
                <CardHeader title={t('askTitle')} description={t('askDescription')} />
                <CardBody>
                  <SupportForm restaurantId={restaurantId} />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title={t('requests')} />
                {tickets && tickets.ok && tickets.data.length > 0 ? (
                  <ul className="divide-y divide-stone-100" data-testid="my-tickets">
                    {tickets.data.map((ticket) => (
                      <li key={ticket.id} className="space-y-1 px-4 py-3 sm:px-6" data-testid="my-ticket" data-status={ticket.status}>
                        <p className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 font-medium break-words text-stone-900">{ticket.subject}</span>
                          <TicketBadge status={ticket.status} />
                        </p>
                        <p className="text-xs text-stone-500">{formatDateTime(ticket.created_at, locale)}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <CardBody className="text-sm text-stone-500">{t('noRequests')}</CardBody>
                )}
              </Card>
            </>
          ) : (
            <Card>
              <CardBody className="text-sm text-stone-600">{t('askOwner')}</CardBody>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
