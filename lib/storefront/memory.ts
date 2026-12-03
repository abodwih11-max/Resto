// What the visitor's browser remembers for a restaurant: the cart, the customer's details (when they
// ask for it), the chosen language, and the WhatsApp message of an order just placed. Nothing of
// this reaches the server until an order is sent. Every access is guarded: storage can be full,
// disabled or missing (private windows, old browsers), and the page must work anyway.
import { parseStoredCart, type CartLine, type OrderType } from '@/lib/storefront/cart';

const CART_DAYS = 7;

export const storageKeys = {
  cart: (restaurantId: string) => `resto:cart:${restaurantId}`,
  customer: (restaurantId: string) => `resto:customer:${restaurantId}`,
  language: (restaurantId: string) => `resto:lang:${restaurantId}`,
  order: (token: string) => `resto:order:${token}`,
};

function read(storage: 'local' | 'session', key: string): unknown {
  try {
    const raw = (storage === 'local' ? window.localStorage : window.sessionStorage).getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(storage: 'local' | 'session', key: string, value: unknown): void {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    if (value === null) target.removeItem(key);
    else target.setItem(key, JSON.stringify(value));
  } catch {
    // full or disabled storage: the visitor simply starts again next time
  }
}

export function loadCart(restaurantId: string, now = Date.now()): CartLine[] {
  const stored = read('local', storageKeys.cart(restaurantId));
  const savedAt = stored && typeof stored === 'object' ? Number((stored as { savedAt?: unknown }).savedAt) : NaN;
  if (!Number.isFinite(savedAt) || now - savedAt > CART_DAYS * 86_400_000) return [];
  return parseStoredCart(stored);
}

export function saveCart(restaurantId: string, lines: readonly CartLine[]): void {
  write('local', storageKeys.cart(restaurantId), lines.length > 0 ? { v: 1, savedAt: Date.now(), lines } : null);
}

export type RememberedCustomer = {
  name: string;
  phone: string;
  phoneCountry: string;
  address: string;
  zoneId: string | null;
  type: OrderType | null;
};

export function loadCustomer(restaurantId: string): RememberedCustomer | null {
  const stored = read('local', storageKeys.customer(restaurantId));
  if (!stored || typeof stored !== 'object') return null;
  const s = stored as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 300) : '');
  return {
    name: text(s.name),
    phone: text(s.phone),
    phoneCountry: /^[1-9][0-9]{0,2}$/.test(text(s.phoneCountry)) ? text(s.phoneCountry) : '',
    address: text(s.address),
    zoneId: typeof s.zoneId === 'string' ? s.zoneId : null,
    type: s.type === 'delivery' || s.type === 'pickup' ? s.type : null,
  };
}

export function saveCustomer(restaurantId: string, customer: RememberedCustomer | null): void {
  write('local', storageKeys.customer(restaurantId), customer);
}

export function saveLanguage(restaurantId: string, locale: string): void {
  try {
    window.localStorage.setItem(storageKeys.language(restaurantId), locale);
  } catch {
    // the choice is simply not remembered
  }
}

export type PlacedMessage = { text: string; url: string | null };

/** The full message (with the customer's phone and address) of an order this tab just placed. */
export function saveOrderMessage(token: string, message: PlacedMessage): void {
  write('session', storageKeys.order(token), message);
}

export function loadOrderMessage(token: string): PlacedMessage | null {
  const stored = read('session', storageKeys.order(token));
  if (!stored || typeof stored !== 'object') return null;
  const { text, url } = stored as Record<string, unknown>;
  if (typeof text !== 'string') return null;
  return { text, url: typeof url === 'string' && url.startsWith('https://wa.me/') ? url : null };
}
