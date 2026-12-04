// Billing words shared by the admin pages, the owner's page and the emails (safe in the browser).
import type { SubscriptionStatus, SubscriptionSummary } from '@/lib/db/types';
import { addDays } from '@/lib/stats/period';

/** Billing events the interface has a label for (admin.billingEvent.<event>); others are "a change". */
export const BILLING_EVENTS = [
  'created',
  'trial_started',
  'payment_received',
  'payment_partial',
  'period_extended',
  'payment_reversed',
  'free_period',
  'terms_changed',
  'tax_document',
  'became_payment_overdue',
  'became_grace_period',
  'became_suspended',
  'cancelled',
] as const;
export type BillingEventKey = (typeof BILLING_EVENTS)[number];

export function billingEventKey(event: string): BillingEventKey | 'other' {
  return (BILLING_EVENTS as readonly string[]).includes(event) ? (event as BillingEventKey) : 'other';
}

/** Statuses that block nothing yet but need the owner's attention. */
const BEHIND: SubscriptionStatus[] = ['payment_overdue', 'grace_period'];

export type BannerKind = 'pending_payment' | 'trial_ending' | 'renewal_soon' | 'payment_overdue' | 'grace_period' | 'suspended';

/**
 * What the dashboard banner says about the subscription, if anything: always when payment is
 * behind or the page is off, and in the last 7 days of a trial or of the paid time.
 */
export function billingBanner(summary: SubscriptionSummary | null, today: string): { kind: BannerKind; date: string | null } | null {
  if (!summary) return null;
  const within7 = (day: string | null) => !!day && day >= today && daysFrom(today, day) <= 7;
  switch (summary.status) {
    case 'pending_payment':
      return { kind: 'pending_payment', date: null };
    case 'trial':
      return within7(summary.trial_ends_on) ? { kind: 'trial_ending', date: summary.trial_ends_on } : null;
    case 'active':
      return within7(summary.period_end) ? { kind: 'renewal_soon', date: summary.period_end } : null;
    case 'suspended':
      return { kind: 'suspended', date: null };
    default:
      return BEHIND.includes(summary.status) ? { kind: summary.status as BannerKind, date: summary.suspends_on } : null;
  }
}

function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** An amount as an input shows it: "52.04", "39" (no thousands separators, Latin digits). */
export function amountText(value: number | string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// --- the finance report's period -----------------------------------------------------------------

export const FINANCE_PRESETS = ['month', 'last_month', 'quarter', 'year'] as const;
export type FinancePreset = (typeof FINANCE_PRESETS)[number];
export const MAX_FINANCE_DAYS = 1100;

const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** First day of the month that is `back` months before the month of `day`. */
function monthStart(day: string, back = 0): string {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - back);
  return date.toISOString().slice(0, 10);
}

/**
 * The period of the finance page from its address: a preset (this month by default, last month,
 * the last three months, this year) or from/to days (at most 1100 days, the database's limit).
 */
export function financePeriod(
  query: { period?: string | string[]; from?: string | string[]; to?: string | string[] },
  today: string,
): { preset: FinancePreset | 'custom'; from: string; to: string } {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const from = one(query.from);
  const to = one(query.to);
  if (isDay(from) && isDay(to) && from <= to && Date.parse(to) - Date.parse(from) <= MAX_FINANCE_DAYS * 86_400_000) {
    return { preset: 'custom', from, to };
  }
  switch (one(query.period)) {
    case 'last_month':
      return { preset: 'last_month', from: monthStart(today, 1), to: addDays(monthStart(today), -1) };
    case 'quarter':
      return { preset: 'quarter', from: monthStart(today, 2), to: today };
    case 'year':
      return { preset: 'year', from: `${today.slice(0, 4)}-01-01`, to: today };
    default:
      return { preset: 'month', from: monthStart(today), to: today };
  }
}
