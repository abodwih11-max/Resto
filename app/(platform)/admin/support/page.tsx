import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { TicketBadge } from '@/components/status-badges';
import { buttonClasses } from '@/components/ui/button';
import { Card, EmptyState, PageHeader } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { isTicketStatus, TICKET_STATUSES, type TicketStatus } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDateTime } from '@/lib/i18n/format';
import { listAdminTickets } from '@/lib/services/support';
import { TicketStatusForm } from './forms';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.support');
  return { title: t('title') };
}

type Props = { searchParams: Promise<{ status?: string }> };

// Every restaurant's help requests, waiting ones first; the team sets where each one stands.
export default async function SupportPage({ searchParams }: Props) {
  await requireAdmin('/admin/support');
  const { status: raw } = await searchParams;
  const status: TicketStatus | null = isTicketStatus(raw) ? raw : null;
  const t = await getTranslations('admin.support');
  const ts = await getTranslations('ticketStatus');
  const locale = (await getLocale()) as Locale;
  const result = await listAdminTickets(await createServerSupabase(), status);
  if (!result.ok) throw new Error(`admin_list_tickets failed: ${result.error.key}`);
  const tickets = result.data;

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <nav className="mb-6 flex flex-wrap gap-2" aria-label={t('filter')}>
        <Link href="/admin/support" className={buttonClasses(status === null ? 'primary' : 'outline', 'sm')} aria-current={status === null ? 'page' : undefined}>
          {t('all')}
        </Link>
        {TICKET_STATUSES.map((value) => (
          <Link
            key={value}
            href={`/admin/support?status=${value}`}
            className={buttonClasses(status === value ? 'primary' : 'outline', 'sm')}
            aria-current={status === value ? 'page' : undefined}
          >
            {ts(value)}
          </Link>
        ))}
      </nav>
      {tickets.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <Card>
          <ul className="divide-y divide-stone-100" data-testid="tickets">
            {tickets.map((ticket) => (
              <li key={ticket.id} className="space-y-2 px-4 py-4 sm:px-6" data-testid="ticket" data-status={ticket.status}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 font-medium break-words text-stone-900">{ticket.subject}</p>
                  <TicketBadge status={ticket.status} />
                </div>
                <p className="text-xs text-stone-500">
                  <Link href={`/admin/restaurants/${ticket.restaurant.id}`} className="font-medium text-brand-700 hover:underline">
                    {pickLocalized(ticket.restaurant.name, locale, ticket.restaurant.default_locale)}
                  </Link>
                  {ticket.from_name ? ` · ${ticket.from_name}` : ''}
                  {ticket.from_email ? (
                    <>
                      {' · '}
                      <a href={`mailto:${ticket.from_email}`} className="ltr hover:underline">
                        {ticket.from_email}
                      </a>
                    </>
                  ) : null}
                  {` · ${formatDateTime(ticket.created_at, locale)}`}
                </p>
                <p className="text-sm whitespace-pre-line break-words text-stone-700" dir="auto">
                  {ticket.body}
                </p>
                <TicketStatusForm ticketId={ticket.id} status={ticket.status} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
