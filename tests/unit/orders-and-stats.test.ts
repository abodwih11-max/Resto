import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromDbError } from '@/lib/errors';
import {
  agoParts,
  arrivals,
  AUTO_CANCEL_CHOICES,
  callLink,
  canCancel,
  CANCEL_REASONS,
  cancelReasonFromForm,
  chatLink,
  isActive,
  knownReason,
  minutesSince,
  nextSteps,
  stepLabel,
} from '@/lib/orders/board';
import { blockCustomer, changeOrderStatus, getOrdersBoard } from '@/lib/services/order-board';
import { getStats } from '@/lib/services/stats';
import { parseEventBatch, recordVisitorEvents } from '@/lib/services/visitor-events';
import { addDays, daysBetween, niceMax, percent, statsRange, todayIn } from '@/lib/stats/period';
import { createTracker, visitId, visitSource, withoutSource } from '@/lib/storefront/events';
import { ORDER_STATUSES } from '@/lib/db/types';

function fakeDb(answer: { data?: unknown; error?: { code?: string; message?: string; details?: string } | null } = {}) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  return {
    calls,
    db: {
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        calls.push({ fn, args });
        return { data: answer.data ?? null, error: answer.error ?? null };
      },
    },
  };
}

describe('the orders board', () => {
  it('offers the next steps of each status, the same as the database allows', () => {
    expect(nextSteps('new')).toEqual(['accepted', 'pending_confirmation']);
    expect(nextSteps('pending_confirmation')).toEqual(['accepted']);
    expect(nextSteps('accepted')).toEqual(['preparing']);
    expect(nextSteps('preparing')).toEqual(['ready']);
    expect(nextSteps('ready')).toEqual(['completed']);
    expect(nextSteps('completed')).toEqual([]);
    expect(nextSteps('cancelled')).toEqual([]);
    expect(ORDER_STATUSES.filter(canCancel)).toEqual(['new', 'pending_confirmation', 'accepted', 'preparing', 'ready']);
    expect(ORDER_STATUSES.filter(isActive)).toEqual(ORDER_STATUSES.filter(canCancel));
  });

  it('says "ready" differently for delivery and pickup', () => {
    expect(stepLabel('ready', 'delivery')).toBe('ready_delivery');
    expect(stepLabel('ready', 'pickup')).toBe('ready_pickup');
    expect(stepLabel('accepted', 'pickup')).toBe('accepted');
  });

  it('takes a listed reason, or the words typed under "other"', () => {
    expect(cancelReasonFromForm('item_unavailable', '')).toEqual({ ok: true, reason: 'item_unavailable' });
    expect(cancelReasonFromForm('other', '  الزبون   أغلق هاتفه ')).toEqual({ ok: true, reason: 'الزبون أغلق هاتفه' });
    expect(cancelReasonFromForm('other', '   ')).toEqual({ ok: false, key: 'REASON_REQUIRED' });
    expect(cancelReasonFromForm(null, 'typed but not chosen')).toEqual({ ok: false, key: 'REASON_REQUIRED' });
    expect(cancelReasonFromForm('not_confirmed', '')).toEqual({ ok: false, key: 'REASON_REQUIRED' }); // the system's own
    expect(cancelReasonFromForm('other', 'x'.repeat(201))).toEqual({ ok: false, key: 'TEXT_TOO_LONG' });
  });

  it('shows customers only the listed reasons', () => {
    expect(knownReason('duplicate')).toBe('duplicate');
    expect(knownReason('not_confirmed')).toBe('not_confirmed');
    expect(knownReason('الزبون أغلق هاتفه')).toBeNull();
    expect(knownReason(null)).toBeNull();
  });

  it('counts minutes and words them by size', () => {
    const now = new Date('2026-12-03T12:00:00Z');
    expect(minutesSince('2026-12-03T11:54:30Z', now)).toBe(5);
    expect(minutesSince('2026-12-03T12:05:00Z', now)).toBe(0); // a clock a little ahead
    expect(agoParts(0)).toEqual({ key: 'now', count: 0 });
    expect(agoParts(45)).toEqual({ key: 'minutes', count: 45 });
    expect(agoParts(150)).toEqual({ key: 'hours', count: 2 });
    expect(agoParts(3 * 24 * 60)).toEqual({ key: 'days', count: 3 });
  });

  it('rings for orders that arrived since the board last looked, not after a reload', () => {
    expect(arrivals([1001, 1002], null)).toEqual([]);
    expect(arrivals([1001, 1004, 1003], 1002)).toEqual([1003, 1004]);
    expect(arrivals([1001], 1001)).toEqual([]);
  });

  it('links to the customer by phone and by WhatsApp', () => {
    expect(chatLink('+970591234567')).toBe('https://wa.me/970591234567');
    expect(callLink('+970 59-123 4567')).toBe('tel:+970591234567');
  });

  it('offers auto-cancel times within what the database accepts', () => {
    expect(Math.min(...AUTO_CANCEL_CHOICES)).toBeGreaterThanOrEqual(15);
    expect(Math.max(...AUTO_CANCEL_CHOICES)).toBeLessThanOrEqual(2880);
  });

  it('explains a status somebody else changed first, and a step that does not follow', () => {
    expect(fromDbError({ code: 'RO003', message: 'STALE_STATUS', details: '{"current":"accepted"}' })).toEqual({ key: 'STALE_STATUS' });
    expect(fromDbError({ code: 'RO002', message: 'INVALID_TRANSITION' })).toEqual({ key: 'ORDER_TRANSITION_NOT_ALLOWED' });
    expect(fromDbError({ code: 'RO001', message: 'REASON_REQUIRED' })).toEqual({ key: 'REASON_REQUIRED' });
  });
});

describe('order services', () => {
  it('ask the database with the user session for the board, a step and a block', async () => {
    const fake = fakeDb({ data: { orders: [] } });
    await getOrdersBoard(fake.db, 'r1', { view: 'done', before: 1007, query: '0599' });
    await getOrdersBoard(fake.db, 'r1');
    await changeOrderStatus(fake.db, 'o1', 'new', 'cancelled', 'duplicate');
    await blockCustomer(fake.db, 'r1', '+970599111222', null);
    expect(fake.calls).toEqual([
      { fn: 'orders_board', args: { p_restaurant: 'r1', p_branch: null, p_view: 'done', p_before: 1007, p_query: '0599' } },
      { fn: 'orders_board', args: { p_restaurant: 'r1', p_branch: null, p_view: 'active', p_before: null, p_query: null } },
      { fn: 'set_order_status', args: { p_order_id: 'o1', p_expected: 'new', p_to: 'cancelled', p_reason: 'duplicate' } },
      { fn: 'customers_block', args: { p_restaurant: 'r1', p_phone: '+970599111222', p_reason: null } },
    ]);
  });

  it('turn a stale status into its explanation', async () => {
    const fake = fakeDb({ error: { code: 'RO003', message: 'STALE_STATUS' } });
    expect(await changeOrderStatus(fake.db, 'o1', 'new', 'accepted')).toEqual({ ok: false, error: { key: 'STALE_STATUS' } });
  });

  it('ask for the statistics of a period', async () => {
    const fake = fakeDb({ data: { scope: 'full' } });
    await getStats(fake.db, 'r1', { from: '2026-11-27', to: '2026-12-03' });
    expect(fake.calls[0]).toEqual({ fn: 'dashboard_stats', args: { p_restaurant: 'r1', p_from: '2026-11-27', p_to: '2026-12-03', p_branch: null } });
  });
});

describe('the statistics period', () => {
  it('knows today in the restaurant time zone', () => {
    const lateEvening = new Date('2026-12-03T22:30:00Z'); // 00:30 on the 4th in Hebron
    expect(todayIn('Asia/Hebron', lateEvening)).toBe('2026-12-04');
    expect(todayIn('UTC', lateEvening)).toBe('2026-12-03');
  });

  it('counts calendar days', () => {
    expect(addDays('2026-12-03', -6)).toBe('2026-11-27');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(daysBetween('2026-11-27', '2026-12-03')).toBe(7);
  });

  it('reads presets and chosen days from the address, and falls back to a week', () => {
    const today = '2026-12-03';
    expect(statsRange({}, today)).toEqual({ from: '2026-11-27', to: today, preset: '7', invalid: false });
    expect(statsRange({ range: 'today' }, today)).toEqual({ from: today, to: today, preset: 'today', invalid: false });
    expect(statsRange({ range: '90' }, today)).toMatchObject({ from: '2026-09-05', preset: '90' });
    expect(statsRange({ range: '365' }, today)).toMatchObject({ preset: '7' });
    expect(statsRange({ from: '2026-11-01', to: '2026-11-30' }, today)).toEqual({ from: '2026-11-01', to: '2026-11-30', preset: null, invalid: false });
    expect(statsRange({ from: '2026-12-02', to: '2026-11-20' }, today)).toMatchObject({ preset: '7', invalid: true });
    expect(statsRange({ from: '2026-12-01', to: '2026-12-05' }, today)).toMatchObject({ invalid: true }); // the future
    expect(statsRange({ from: '2025-01-01', to: '2026-12-01' }, today)).toMatchObject({ invalid: true }); // over a year
    expect(statsRange({ from: '2026-02-30', to: '2026-03-01' }, today)).toMatchObject({ invalid: true });
    expect(statsRange({ from: ['2026-11-01'], to: '2026-11-02' }, today)).toMatchObject({ invalid: true });
  });

  it('rounds a chart scale and shares', () => {
    expect([0, 1, 3, 5, 7, 12, 37, 180, 999].map(niceMax)).toEqual([1, 1, 3, 5, 10, 20, 50, 200, 1000]);
    expect(percent(1, 2)).toBe(50);
    expect(percent(1, 3)).toBe(33);
    expect(percent(3, 0)).toBeNull();
  });
});

describe('visitor events', () => {
  it('tell where a visit came from without personal data', () => {
    const own = 'resto.example';
    expect(visitSource('?src=qr-table', '', own)).toBe('qr-table');
    expect(visitSource('?src=QR-Poster', '', own)).toBe('qr-poster');
    expect(visitSource('?src=<script>', 'https://www.google.com/', own)).toBe('search');
    expect(visitSource('', 'https://www.google.ps/', own)).toBe('search');
    expect(visitSource('', 'https://l.facebook.com/l.php?u=x', own)).toBe('social');
    expect(visitSource('', 'https://t.co/abc', own)).toBe('social');
    expect(visitSource('', 'https://dropbox.com/x', own)).toBe('other_site'); // not "x.com"
    expect(visitSource('', 'https://resto.example/abu-ali', own)).toBeNull();
    expect(visitSource('', '', own)).toBeNull();
    expect(visitSource('', 'not a url', own)).toBeNull();
  });

  it('take the QR mark off the address', () => {
    expect(withoutSource('https://resto.example/abu-ali?src=qr-table')).toBe('/abu-ali');
    expect(withoutSource('https://resto.example/abu-ali/en?src=qr&x=1#menu')).toBe('/abu-ali/en?x=1#menu');
    expect(withoutSource('https://resto.example/abu-ali')).toBeNull();
  });

  it('keep one random visit id per day in the browser', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const first = visitId(storage, new Date(2026, 11, 3, 9));
    expect(first).toMatch(/^[A-Za-z0-9-]{16,64}$/);
    expect(visitId(storage, new Date(2026, 11, 3, 23))).toBe(first);
    expect(visitId(storage, new Date(2026, 11, 4, 0, 5))).not.toBe(first);
    expect(visitId(null)).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  });

  describe('the page tracker', () => {
    const sent: string[] = [];
    beforeEach(() => {
      vi.useFakeTimers();
      sent.length = 0;
      vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => undefined } });
      vi.stubGlobal('navigator', { sendBeacon: (_url: string, body: string) => (sent.push(body), true) });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('sends events in small batches, a second after the last one or when the page is left', () => {
      const tracker = createTracker({ restaurantId: 'r1', branchId: 'b1' });
      tracker.track({ event: 'menu_view', source: 'qr' });
      tracker.track({ event: 'product_view', product_id: 'p1' });
      expect(sent).toHaveLength(0);
      vi.advanceTimersByTime(1000);
      expect(sent).toHaveLength(1);
      const batch = JSON.parse(sent[0]!);
      expect(batch).toMatchObject({ restaurant_id: 'r1', branch_id: 'b1', events: [{ event: 'menu_view', source: 'qr' }, { event: 'product_view', product_id: 'p1' }] });
      tracker.track({ event: 'checkout_start' });
      tracker.flush();
      expect(sent).toHaveLength(2);
      for (let i = 0; i < 25; i += 1) tracker.track({ event: 'add_to_cart', product_id: 'p1' });
      tracker.flush();
      expect(sent.slice(2).map((b) => JSON.parse(b).events.length)).toEqual([20, 5]);
    });
  });

  it('accept only well-formed batches, keeping the source of menu views only', () => {
    const id = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const batch = parseEventBatch({
      restaurant_id: id.toUpperCase(),
      visit: 'v-0123456789abcdef',
      events: [{ event: 'menu_view', source: 'qr-table', locale: 'ar' }, { event: 'add_to_cart', product_id: id, source: 'qr' }],
    });
    expect(batch).toEqual({
      restaurant_id: id,
      branch_id: null,
      visit: 'v-0123456789abcdef',
      events: [
        { event: 'menu_view', product_id: null, source: 'qr-table', locale: 'ar' },
        { event: 'add_to_cart', product_id: id, source: null, locale: null },
      ],
    });
    expect(parseEventBatch({ restaurant_id: id, visit: 'v-0123456789abcdef', events: [{ event: 'order_placed' }] })).toBeNull();
    expect(parseEventBatch({ restaurant_id: id, visit: 'short', events: [{ event: 'menu_view' }] })).toBeNull();
    expect(parseEventBatch({ restaurant_id: id, visit: 'v-0123456789abcdef', events: [] })).toBeNull();
    expect(parseEventBatch({ restaurant_id: 'nope', visit: 'v-0123456789abcdef', events: [{ event: 'menu_view' }] })).toBeNull();
    expect(parseEventBatch({ restaurant_id: id, visit: 'v-0123456789abcdef', events: [{ event: 'menu_view', source: 'Q R' }] })).toBeNull();
  });

  it('store a hashed visit tied to the restaurant and the day, and report the limit', async () => {
    const fake = fakeDb({ data: 2 });
    const hash = (purpose: string, value: string) => `${purpose}(${value})`;
    const batch = { restaurant_id: 'r1', branch_id: null, visit: 'v-0123456789abcdef', events: [{ event: 'menu_view' as const }] };
    expect(await recordVisitorEvents({ db: fake.db, hash }, batch, '10.0.0.1', new Date('2026-12-03T10:00:00Z'))).toBe('recorded');
    expect(fake.calls[0]).toEqual({
      fn: 'record_storefront_events',
      args: { p: { restaurant_id: 'r1', branch_id: null, session_hash: 'visit(r1:2026-12-03:v-0123456789abcdef)', limit_key: 'events_ip(10.0.0.1)', events: batch.events } },
    });
    expect(await recordVisitorEvents({ db: fakeDb({ data: -1 }).db, hash }, batch, '10.0.0.1')).toBe('limited');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await recordVisitorEvents({ db: fakeDb({ error: { code: '500', message: 'down' } }).db, hash }, batch, '10.0.0.1')).toBe('failed');
    errors.mockRestore();
  });
});

describe('order and statistics texts', () => {
  const load = (locale: string) => JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8'));

  it('name every reason, step and status in every language', () => {
    for (const locale of ['ar', 'he', 'en']) {
      const m = load(locale);
      for (const reason of [...CANCEL_REASONS, 'not_confirmed', 'other']) expect(m.owner.orders.reasons[reason], `${locale} ${reason}`).toBeTruthy();
      for (const reason of [...CANCEL_REASONS, 'not_confirmed']) expect(m.storefront.confirmation.reasons[reason], `${locale} ${reason}`).toBeTruthy();
      for (const status of ORDER_STATUSES) expect(m.owner.orders.statuses[status]).toBeTruthy();
    }
  });

  it('word Arabic counts the Arabic way, with Latin digits', () => {
    const t = createTranslator({ locale: 'ar', messages: load('ar') });
    const ago = (count: number) => t('owner.orders.ago.minutes', { count, shown: String(count) });
    expect(ago(1)).toBe('منذ دقيقة');
    expect(ago(2)).toBe('منذ دقيقتين');
    expect(ago(5)).toBe('منذ 5 دقائق');
    expect(ago(15)).toBe('منذ 15 دقيقة');
    expect(t('owner.orders.autoCancel.hours', { count: 2, shown: '2' })).toBe('ساعتين');
    expect(t('owner.orders.autoCancel.hours', { count: 6, shown: '6' })).toBe('6 ساعات');
  });
});
