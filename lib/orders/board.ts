import type { OrderStatus, OrderType } from '@/lib/db/types';

// Rules of the orders board, safe in the browser. The database decides what is allowed
// (private.order_transition_allowed, set_order_status); these only choose what to show.

export const ACTIVE_STATUSES = ['new', 'pending_confirmation', 'accepted', 'preparing', 'ready'] as const;

export function isActive(status: OrderStatus): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/**
 * The board's columns: orders waiting for the restaurant's answer, orders in the kitchen, and
 * orders waiting for the customer or the driver.
 */
export const BOARD_COLUMNS = [
  { key: 'answer', statuses: ['new', 'pending_confirmation'] },
  { key: 'kitchen', statuses: ['accepted', 'preparing'] },
  { key: 'ready', statuses: ['ready'] },
] as const satisfies readonly { key: string; statuses: readonly OrderStatus[] }[];

export type BoardColumnKey = (typeof BOARD_COLUMNS)[number]['key'];

/** Statuses an order can be moved forward to (cancelling is offered apart). */
export type StepStatus = 'pending_confirmation' | 'accepted' | 'preparing' | 'ready' | 'completed';

/** The forward steps a card offers. Same order as the database's. */
const NEXT_STEPS: Record<OrderStatus, StepStatus[]> = {
  new: ['accepted', 'pending_confirmation'],
  pending_confirmation: ['accepted'],
  accepted: ['preparing'],
  preparing: ['ready'],
  ready: ['completed'],
  completed: [],
  cancelled: [],
};

export function nextSteps(status: OrderStatus): StepStatus[] {
  return NEXT_STEPS[status];
}

export function canCancel(status: OrderStatus): boolean {
  return isActive(status);
}

export type StepLabel = Exclude<StepStatus, 'ready'> | 'ready_delivery' | 'ready_pickup';

/** Message key of a step's button: "ready" reads differently for delivery and pickup. */
export function stepLabel(to: StepStatus, type: OrderType): StepLabel {
  if (to === 'ready') return type === 'delivery' ? 'ready_delivery' : 'ready_pickup';
  return to;
}

/** Reasons offered when the restaurant cancels; anything else is typed as "other". */
export const CANCEL_REASONS = ['customer_request', 'no_answer', 'item_unavailable', 'too_busy', 'duplicate'] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

/** The system's reason (private.auto_cancel_orders). */
export const NOT_CONFIRMED = 'not_confirmed';

export type KnownReason = CancelReason | typeof NOT_CONFIRMED;

/** A stored reason that has a sentence in every language, or null for the staff's own words. */
export function knownReason(reason: string | null | undefined): KnownReason | null {
  if (reason === NOT_CONFIRMED) return NOT_CONFIRMED;
  return (CANCEL_REASONS as readonly string[]).includes(reason ?? '') ? (reason as CancelReason) : null;
}

export const MAX_REASON_LENGTH = 200;

/** The reason from the cancel form: a listed one, or the words typed under "other". */
export function cancelReasonFromForm(
  choice: unknown,
  other: unknown,
): { ok: true; reason: string } | { ok: false; key: 'REASON_REQUIRED' | 'TEXT_TOO_LONG' } {
  if (typeof choice === 'string' && (CANCEL_REASONS as readonly string[]).includes(choice)) return { ok: true, reason: choice };
  const text = typeof other === 'string' ? other.trim().replace(/\s+/g, ' ') : '';
  if (choice !== 'other' || text === '') return { ok: false, key: 'REASON_REQUIRED' };
  if (text.length > MAX_REASON_LENGTH) return { ok: false, key: 'TEXT_TOO_LONG' };
  return { ok: true, reason: text };
}

/** How long a branch waits before cancelling a 'new' order nobody confirmed (15 min .. 2 days). */
export const AUTO_CANCEL_CHOICES = [15, 30, 60, 120, 180, 360, 720, 1440, 2880] as const;

/** Whole minutes from `from` to `now`, never negative. */
export function minutesSince(from: string | Date, now: Date): number {
  const start = typeof from === 'string' ? new Date(from) : from;
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / 60_000));
}

/** A short "how long ago": minutes, then hours, then days (message key and the number to show). */
export function agoParts(minutes: number): { key: 'now' | 'minutes' | 'hours' | 'days'; count: number } {
  if (minutes < 1) return { key: 'now', count: 0 };
  if (minutes < 60) return { key: 'minutes', count: minutes };
  if (minutes < 48 * 60) return { key: 'hours', count: Math.floor(minutes / 60) };
  return { key: 'days', count: Math.floor(minutes / (24 * 60)) };
}

/** A WhatsApp chat with the customer (wa.me takes the number without "+"). */
export function chatLink(phone: string): string {
  return `https://wa.me/${phone.replace(/\D/g, '')}`;
}

/** The phone link of the customer's number. */
export function callLink(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

/**
 * Order numbers that arrived since the board last looked: the board rings for these. Only 'new'
 * orders count, and only above the highest number seen before (a reload is not a new order).
 */
export function arrivals(newOrderNumbers: number[], highestSeen: number | null): number[] {
  if (highestSeen === null) return [];
  return newOrderNumbers.filter((n) => n > highestSeen).sort((a, b) => a - b);
}
