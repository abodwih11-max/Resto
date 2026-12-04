import { getTranslations } from 'next-intl/server';
import { Badge, type Tone } from '@/components/ui/display';
import type { PublicMode, SubscriptionStatus, TicketStatus } from '@/lib/db/types';

const STATUS_TONE: Record<SubscriptionStatus, Tone> = {
  pending_payment: 'amber',
  trial: 'blue',
  active: 'green',
  payment_overdue: 'amber',
  grace_period: 'red',
  suspended: 'red',
  cancelled: 'neutral',
};

const MODE_TONE: Record<PublicMode, Tone> = { live: 'green', demo: 'amber', off: 'neutral' };

export async function SubscriptionBadge({ status }: { status: SubscriptionStatus | null }) {
  const t = await getTranslations('subscriptionStatus');
  return <Badge tone={status ? STATUS_TONE[status] : 'neutral'}>{t(status ?? 'none')}</Badge>;
}

export async function PublicModeBadge({ mode }: { mode: PublicMode }) {
  const t = await getTranslations('publicMode');
  return <Badge tone={MODE_TONE[mode]}>{t(mode)}</Badge>;
}

const TICKET_TONE: Record<TicketStatus, Tone> = { open: 'amber', in_progress: 'blue', resolved: 'green', closed: 'neutral' };

export async function TicketBadge({ status }: { status: TicketStatus }) {
  const t = await getTranslations('ticketStatus');
  return <Badge tone={TICKET_TONE[status]}>{t(status)}</Badge>;
}
