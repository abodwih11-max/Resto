import type { Locale } from '@/lib/i18n/config';

// Visit statistics from the restaurant page: what visitors looked at and did, without personal
// data. The browser keeps a random visit id for one day (a new one every day); the server hashes it
// with a secret and the restaurant's id before anything is stored, so a stored visit cannot be
// linked to a person, to another day, or to another restaurant. No IP address, phone or name.

export const VISITOR_EVENTS = ['menu_view', 'product_view', 'add_to_cart', 'checkout_start', 'whatsapp_open'] as const;
export type VisitorEvent = (typeof VISITOR_EVENTS)[number];

export type TrackedEvent = {
  event: VisitorEvent;
  product_id?: string | null;
  /** where the visit came from (menu_view only) */
  source?: string | null;
  locale?: Locale | null;
};

/** What POST /api/v1/events receives. */
export type EventBatch = {
  restaurant_id: string;
  branch_id: string | null;
  /** the browser's random visit id of the day (hashed by the server) */
  visit: string;
  events: TrackedEvent[];
};

export const EVENTS_PATH = '/api/v1/events';
export const MAX_EVENTS_PER_BATCH = 20;
export const SOURCE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const VISIT_PATTERN = /^[A-Za-z0-9-]{16,64}$/;

/** Sources the QR codes of the dashboard put in the address (?src=...). */
export const QR_SOURCES = ['qr-table', 'qr-poster', 'qr-flyer', 'qr'] as const;

const SEARCH_SITE = /(^|\.)(google|bing|yahoo|duckduckgo|yandex|ecosia|baidu)\.[a-z.]{2,}$/;
const SOCIAL_SITE =
  /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|tiktok\.com|twitter\.com|x\.com|t\.co|snapchat\.com|linkedin\.com|lnkd\.in|youtube\.com|youtu\.be|whatsapp\.com|wa\.me|telegram\.org|t\.me|threads\.net|pinterest\.com)$/;

/**
 * Where a visit came from: the ?src= a QR code or a shared link carries; otherwise the kind of
 * site that linked here ('search', 'social', 'other_site'); null when the address was opened
 * directly (typed, a WhatsApp chat, an app), which the statistics call "direct".
 */
export function visitSource(search: string, referrer: string, ownHost: string): string | null {
  const src = (new URLSearchParams(search).get('src') ?? '').trim().toLowerCase();
  if (SOURCE_PATTERN.test(src)) return src;
  if (!referrer) return null;
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host || host === ownHost.toLowerCase()) return null;
  if (SEARCH_SITE.test(host)) return 'search';
  if (SOCIAL_SITE.test(host)) return 'social';
  return 'other_site';
}

/** The address without ?src= (so a link copied from the page does not carry the QR's source). */
export function withoutSource(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has('src')) return null;
  url.searchParams.delete('src');
  return `${url.pathname}${url.search}${url.hash}`;
}

function localDay(now: Date): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

const VISIT_KEY = 'resto:visit';

/** The visit id of the day in this browser (a new random one every day). */
export function visitId(storage: Pick<Storage, 'getItem' | 'setItem'> | null, now = new Date()): string {
  const day = localDay(now);
  try {
    const saved = JSON.parse(storage?.getItem(VISIT_KEY) ?? 'null') as { id?: unknown; day?: unknown } | null;
    if (saved && saved.day === day && typeof saved.id === 'string' && VISIT_PATTERN.test(saved.id)) return saved.id;
  } catch {
    // unreadable: start a new visit
  }
  const id = randomId();
  try {
    storage?.setItem(VISIT_KEY, JSON.stringify({ id, day }));
  } catch {
    // private browsing: one id per page load is still fine
  }
  return id;
}

export type Tracker = { track: (event: TrackedEvent) => void; flush: () => void };

/**
 * Collects the page's events and sends them in small batches: a second after the last one, and
 * at once when the visitor leaves the page (sendBeacon survives closing the tab). Statistics never
 * get in the visitor's way: every failure is ignored.
 */
export function createTracker(context: { restaurantId: string; branchId: string | null }, delayMs = 1000): Tracker {
  const pending: TrackedEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const send = (events: TrackedEvent[]) => {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      storage = null;
    }
    const batch: EventBatch = { restaurant_id: context.restaurantId, branch_id: context.branchId, visit: visitId(storage), events };
    const body = JSON.stringify(batch);
    try {
      // a string goes as text/plain: no preflight, and the server checks where it comes from
      if (navigator.sendBeacon?.(EVENTS_PATH, body)) return;
    } catch {
      // fall through to fetch
    }
    void fetch(EVENTS_PATH, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain;charset=UTF-8' } }).catch(
      () => undefined,
    );
  };

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    while (pending.length > 0) send(pending.splice(0, MAX_EVENTS_PER_BATCH));
  };

  return {
    track(event) {
      pending.push(event);
      if (pending.length >= MAX_EVENTS_PER_BATCH) {
        flush();
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    flush,
  };
}
