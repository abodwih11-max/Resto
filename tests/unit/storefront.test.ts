import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderReceipt, Storefront } from '@/lib/db/types';
import { orderErrorFromDb, type DbError } from '@/lib/errors';
import { formatMoney } from '@/lib/i18n/format';
import { checkoutProblems, cleanText, orderRequest, type CheckoutInput } from '@/lib/orders/checkout';
import { parseOrderRequest, placeOrderArgument, requestProblems } from '@/lib/orders/request';
import { buildOrderMessage, whatsappUrl, type Translate } from '@/lib/orders/whatsapp';
import { getOrderConfirmation, placeOrder } from '@/lib/services/orders';
import type { RpcClient } from '@/lib/services/rpc';
import {
  addLine,
  checkSelection,
  defaultSelection,
  deliveryFeeCents,
  lineKey,
  makeLine,
  minimumCents,
  orderTypes,
  parseStoredCart,
  priceCart,
  setLineQuantity,
  toggleAddon,
  unitCents,
} from '@/lib/storefront/cart';
import { describeMoment, isOpenAt, nextOpening, weekTable, zonedMoment, type BranchTiming } from '@/lib/storefront/hours';
import { loadCart, loadCustomer, loadOrderMessage, saveCart, saveCustomer, saveOrderMessage } from '@/lib/storefront/memory';
import { menuPartsOf, pageLanguage, parseMenuPath, productPath, storefrontPath, isRestaurantSlug } from '@/lib/storefront/paths';
import { jsonLd, pageMetadata, structuredData } from '@/lib/storefront/seo';
import { sitemapXml } from '@/lib/storefront/sitemap';
import { branchState } from '@/lib/storefront/status';
import { storefrontTheme } from '@/lib/storefront/theme';
import { findProduct, menuView, productIndex, type ProductView } from '@/lib/storefront/view';
import { countryCodeOf, nationalPhone, normalizeCustomerPhone } from '@/lib/validation/phone';

// ---------------------------------------------------------------------------------------------
// A small restaurant: two sections with products, one empty section, a branch with two zones.

const RID = '10000000-0000-4000-8000-000000000001';
const BID = '20000000-0000-4000-8000-000000000001';
const Z1 = '30000000-0000-4000-8000-000000000001';
const Z2 = '30000000-0000-4000-8000-000000000002';
const P1 = '40000000-0000-4000-8000-000000000001';
const P2 = '40000000-0000-4000-8000-000000000002';
const P3 = '40000000-0000-4000-8000-000000000003';
const V1 = '50000000-0000-4000-8000-000000000001';
const V2 = '50000000-0000-4000-8000-000000000002';
const G1 = '60000000-0000-4000-8000-000000000001';
const G2 = '60000000-0000-4000-8000-000000000002';
const A1 = '70000000-0000-4000-8000-000000000001';
const A2 = '70000000-0000-4000-8000-000000000002';
const A3 = '70000000-0000-4000-8000-000000000003';
const A4 = '70000000-0000-4000-8000-000000000004';
const A5 = '70000000-0000-4000-8000-000000000005';
const SITE = 'https://menu.example';

const everyDay = (opens: string, closes: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens, closes }));

function fixture(overrides: Partial<Storefront> = {}): Storefront {
  return {
    mode: 'live',
    restaurant: {
      id: RID,
      slug: 'abu-ali',
      name: { ar: 'أبو علي', en: 'Abu Ali' },
      description: { ar: 'شاورما وبرغر على الفحم' },
      default_locale: 'ar',
      enabled_locales: ['ar', 'en'],
      currency: 'ILS',
      seo: {},
    },
    branding: {
      template: 'modern',
      colors: { primary: '#c2410c', background: '#ffffff', text: '#1c1917' },
      font: 'plex',
      button_style: 'rounded',
      card_style: 'elevated',
      image_size: 'medium',
      logo_path: `${RID}/branding/logo-aaaaaaaa.webp`,
      cover_path: `${RID}/branding/cover-bbbbbbbb.webp`,
    },
    branches: [
      {
        id: BID,
        name: { ar: 'الفرع الرئيسي' },
        is_main: true,
        whatsapp_e164: '+970591234567',
        address: { ar: 'رام الله، شارع الإرسال' },
        latitude: 31.9,
        longitude: 35.2,
        timezone: 'Asia/Jerusalem',
        prep_minutes: 20,
        min_order: 30,
        accepts_delivery: true,
        accepts_pickup: true,
        open_now: true,
        orders_paused: false,
        orders_paused_until: null,
        temp_closed_until: null,
        closures: [],
        hours: everyDay('10:00:00', '23:00:00'),
        zones: [
          { id: Z1, name: { ar: 'البيرة', en: 'Al-Bireh' }, fee: 10, min_order: 50 },
          { id: Z2, name: { ar: 'رام الله' }, fee: 0, min_order: null },
        ],
      },
    ],
    categories: [
      {
        id: '80000000-0000-4000-8000-000000000001',
        slug: 'burgers',
        name: { ar: 'برغر', en: 'Burgers' },
        products: [
          {
            id: P1,
            slug: 'double-burger',
            kind: 'simple',
            name: { ar: 'برغر دبل', en: 'Double burger' },
            description: { ar: 'قطعتا لحم وجبنة' },
            base_price: null,
            is_featured: true,
            is_new: false,
            is_available: true,
            images: [{ path: `${RID}/products/p1-cccccccc.webp`, alt: {} }],
            variants: [
              { id: V1, name: { ar: 'وسط', en: 'Medium' }, price: 32, is_default: true, is_available: true },
              { id: V2, name: { ar: 'كبير', en: 'Large' }, price: 38.5, is_default: false, is_available: true },
            ],
            addon_groups: [
              {
                id: G1,
                name: { ar: 'الصلصة', en: 'Sauce' },
                min_select: 1,
                max_select: 1,
                addons: [
                  { id: A1, name: { ar: 'ثوم', en: 'Garlic' }, price: 0, is_available: true },
                  { id: A2, name: { ar: 'حار', en: 'Hot' }, price: 0, is_available: true },
                ],
              },
              {
                id: G2,
                name: { ar: 'إضافات', en: 'Extras' },
                min_select: 0,
                max_select: 2,
                addons: [
                  { id: A3, name: { ar: 'جبنة', en: 'Cheese' }, price: 5, is_available: true },
                  { id: A4, name: { ar: 'بيض', en: 'Egg' }, price: 4, is_available: true },
                  { id: A5, name: { ar: 'لحم مقدد', en: 'Bacon' }, price: 7, is_available: false },
                ],
              },
            ],
          },
          {
            id: P2,
            slug: 'fries',
            kind: 'simple',
            name: { ar: 'بطاطا', en: 'Fries' },
            description: {},
            base_price: 12.5,
            is_featured: false,
            is_new: true,
            is_available: true,
            images: [],
            variants: [],
            addon_groups: [],
          },
        ],
      },
      {
        id: '80000000-0000-4000-8000-000000000002',
        slug: 'drinks',
        name: { ar: 'مشروبات', en: 'Drinks' },
        products: [
          {
            id: P3,
            slug: 'cola',
            kind: 'simple',
            name: { ar: 'كولا' },
            description: {},
            base_price: 6,
            is_featured: false,
            is_new: false,
            is_available: false,
            images: [],
            variants: [],
            addon_groups: [],
          },
        ],
      },
      { id: '80000000-0000-4000-8000-000000000003', slug: 'soon', name: { ar: 'قريباً' }, products: [] },
    ],
    ...overrides,
  };
}

function load(locale: string) {
  return JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8'));
}

function translator(locale: 'ar' | 'he' | 'en', namespace: string): Translate {
  const t = createTranslator({ locale, messages: load(locale), namespace: namespace as never, onError: (e) => { throw e; } });
  return (key, values) => (t as unknown as (k: string, v?: object) => string)(key, values);
}

const view = menuView(fixture(), 'ar');
const products = productIndex(view);
const burger = products.get(P1)!;
const fries = products.get(P2)!;
const branch = view.branch!;

// ---------------------------------------------------------------------------------------------

describe('restaurant page addresses', () => {
  const ref = { slug: 'abu-ali', default_locale: 'ar' as const };

  it('reads the menu part of an address', () => {
    expect(parseMenuPath(undefined)).toEqual({ kind: 'home' });
    expect(parseMenuPath(['burgers'])).toEqual({ kind: 'category', category: 'burgers' });
    expect(parseMenuPath(['Burgers', 'double-burger'])).toEqual({ kind: 'product', category: 'burgers', product: 'double-burger' });
    expect(parseMenuPath(['a', 'b', 'c'])).toBeNull();
    expect(parseMenuPath(['bad_slug'])).toBeNull();
    expect(parseMenuPath(['%D8%A8'])).toBeNull();
  });

  it('knows the language of a page, and when the address names the main one needlessly', () => {
    const restaurant = { default_locale: 'ar' as const, enabled_locales: ['ar' as const, 'en' as const] };
    expect(pageLanguage('_', restaurant)).toEqual({ locale: 'ar', redundant: false });
    expect(pageLanguage('en', restaurant)).toEqual({ locale: 'en', redundant: false });
    expect(pageLanguage('ar', restaurant)).toEqual({ locale: 'ar', redundant: true });
    expect(pageLanguage('he', restaurant)).toBeNull();
    expect(pageLanguage('fr', restaurant)).toBeNull();
  });

  it('builds short public addresses: no language for the main one', () => {
    expect(storefrontPath(ref, 'ar')).toBe('/abu-ali');
    expect(storefrontPath(ref, 'en')).toBe('/abu-ali/en');
    expect(productPath(ref, 'ar', 'burgers', 'double-burger')).toBe('/abu-ali/burgers/double-burger');
    expect(productPath(ref, 'en', 'burgers', 'double-burger')).toBe('/abu-ali/en/burgers/double-burger');
  });

  it('finds the menu part in the browser address', () => {
    expect(menuPartsOf('/abu-ali', ref)).toEqual([]);
    expect(menuPartsOf('/abu-ali/en/burgers/fries', ref)).toEqual(['burgers', 'fries']);
    expect(menuPartsOf('/abu-ali/burgers', ref)).toEqual(['burgers']);
    expect(menuPartsOf('/other/burgers', ref)).toEqual([]);
  });

  it('accepts restaurant links of the platform rules only', () => {
    expect(isRestaurantSlug('abu-ali')).toBe(true);
    expect(isRestaurantSlug('ab')).toBe(false);
    expect(isRestaurantSlug('favicon.ico')).toBe(false);
    expect(isRestaurantSlug('Abu-Ali')).toBe(false);
  });
});

describe('the menu as the page shows it', () => {
  it('uses the visitor language and falls back to the main one', () => {
    const english = menuView(fixture(), 'en');
    expect(english.restaurant.name).toBe('Abu Ali');
    expect(english.restaurant.description).toBe('شاورما وبرغر على الفحم');
    expect(english.categories.map((c) => c.name)).toEqual(['Burgers', 'Drinks']);
    expect(findProduct(english, 'cola')?.name).toBe('كولا');
  });

  it('hides empty sections and keeps the order of the restaurant', () => {
    expect(view.categories.map((c) => c.slug)).toEqual(['burgers', 'drinks']);
  });

  it('shows the lowest size price with "from", and whether options must be chosen', () => {
    expect(burger.price).toBe(32);
    expect(burger.priceFrom).toBe(true);
    expect(burger.needsChoice).toBe(true);
    expect(fries.price).toBe(12.5);
    expect(fries.priceFrom).toBe(false);
    expect(fries.needsChoice).toBe(false);
    expect(burger.image?.thumb).toContain('p1-cccccccc-480.webp');
  });

  it('marks what cannot be ordered', () => {
    expect(products.get(P3)!.available).toBe(false);
    const soldOutSizes = fixture();
    soldOutSizes.categories[0]!.products[0]!.variants.forEach((v) => (v.is_available = false));
    expect(findProduct(menuView(soldOutSizes, 'ar'), 'double-burger')!.available).toBe(false);
    const impossible = fixture();
    impossible.categories[0]!.products[0]!.addon_groups[0]!.addons.forEach((a) => (a.is_available = false));
    expect(findProduct(menuView(impossible, 'ar'), 'double-burger')!.available).toBe(false);
  });

  it('takes the customers phone country from the restaurant number', () => {
    expect(branch.phoneCountry).toBe('970');
    expect(branch.zones.map((z) => z.minOrder)).toEqual([50, null]);
  });

  it('turns the branding into page colours, with readable button text', () => {
    const theme = storefrontTheme(fixture().branding);
    expect(theme.attributes).toEqual({
      'data-template': 'modern',
      'data-font': 'plex',
      'data-buttons': 'rounded',
      'data-cards': 'elevated',
      'data-images': 'medium',
    });
    expect(theme.style).toMatchObject({ '--sf-primary': '#c2410c', '--sf-on-primary': '#ffffff' });
    const pale = storefrontTheme({ ...fixture().branding!, colors: { primary: '#fde68a', background: '#ffffff', text: '#111111' } });
    expect(pale.style).toMatchObject({ '--sf-on-primary': '#000000', '--sf-accent': '#111111' });
    expect(storefrontTheme(null).attributes['data-template']).toBe('modern');
    expect(theme.style).toMatchObject({ colorScheme: 'light' });
    const dark = storefrontTheme({ ...fixture().branding!, colors: { primary: '#16a34a', background: '#0f172a', text: '#f8fafc' } });
    expect(dark.style).toMatchObject({ colorScheme: 'dark' });
  });
});

describe('opening hours, in the branch time zone', () => {
  // 3 December 2026 is a Thursday; Jerusalem is UTC+2 in winter
  const timing = (overrides: Partial<BranchTiming> = {}): BranchTiming => ({
    timezone: 'Asia/Jerusalem',
    hours: [{ day: 4, opens: '10:00:00', closes: '23:00:00' }],
    temp_closed_until: null,
    closures: [],
    ...overrides,
  });

  it('turns a wall-clock time into the right moment, summer and winter', () => {
    expect(zonedMoment(2026, 12, 3, 600, 'Asia/Jerusalem').toISOString()).toBe('2026-12-03T08:00:00.000Z');
    expect(zonedMoment(2026, 7, 1, 600, 'Asia/Jerusalem').toISOString()).toBe('2026-07-01T07:00:00.000Z');
  });

  it('follows the same rule as the database', () => {
    expect(isOpenAt(timing(), new Date('2026-12-03T10:00:00Z'))).toBe(true); // 12:00
    expect(isOpenAt(timing(), new Date('2026-12-03T07:59:00Z'))).toBe(false); // 09:59
    expect(isOpenAt(timing(), new Date('2026-12-03T21:00:00Z'))).toBe(false); // 23:00 closes
    expect(isOpenAt(timing({ hours: [{ day: 4, opens: '18:00:00', closes: '02:00:00' }] }), new Date('2026-12-03T23:30:00Z'))).toBe(true); // Fri 01:30
    expect(isOpenAt(timing({ hours: [{ day: 4, opens: '10:00:00', closes: '24:00:00' }] }), new Date('2026-12-03T21:59:00Z'))).toBe(true); // 23:59
    expect(isOpenAt(timing({ temp_closed_until: '2026-12-03T13:00:00Z' }), new Date('2026-12-03T10:00:00Z'))).toBe(false);
    expect(
      isOpenAt(timing({ closures: [{ starts_at: '2026-12-03T00:00:00Z', ends_at: '2026-12-04T00:00:00Z' }] }), new Date('2026-12-03T10:00:00Z')),
    ).toBe(false);
  });

  it('says when a closed branch opens next', () => {
    expect(nextOpening(timing(), new Date('2026-12-03T06:00:00Z'))?.toISOString()).toBe('2026-12-03T08:00:00.000Z');
    expect(nextOpening(timing(), new Date('2026-12-03T21:30:00Z'))?.toISOString()).toBe('2026-12-10T08:00:00.000Z');
    expect(nextOpening(timing({ temp_closed_until: '2026-12-03T13:00:00Z' }), new Date('2026-12-03T10:00:00Z'))?.toISOString()).toBe(
      '2026-12-03T13:00:00.000Z',
    );
    expect(nextOpening(timing(), new Date('2026-12-03T10:00:00Z'))).toBeNull(); // open now
    expect(nextOpening(timing({ hours: [] }), new Date('2026-12-03T10:00:00Z'))).toBeNull(); // never opens
  });

  it('describes the moment for people: today, tomorrow or a day', () => {
    const now = new Date('2026-12-03T06:00:00Z');
    expect(describeMoment(new Date('2026-12-03T08:00:00Z'), now, 'Asia/Jerusalem', 'en')).toMatchObject({ when: 'today', time: '10:00' });
    expect(describeMoment(new Date('2026-12-04T08:00:00Z'), now, 'Asia/Jerusalem', 'ar').when).toBe('tomorrow');
    const later = describeMoment(new Date('2026-12-07T08:00:00Z'), now, 'Asia/Jerusalem', 'en');
    expect(later.when).toBe('later');
    expect(later.day).toContain('Monday');
  });

  it('lists the week Sunday first, as in the dashboard', () => {
    const week = weekTable([{ day: 4, opens: '18:00:00', closes: '02:00:00' }, { day: 4, opens: '10:00:00', closes: '14:00:00' }]);
    expect(week.map((d) => d.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(week[4]!.shifts).toEqual([{ opens: '10:00', closes: '14:00' }, { opens: '18:00', closes: '02:00' }]);
  });

  it('tells whether the visitor can order now, and why not', () => {
    const base = { ...branch, timing: timing() };
    expect(branchState(base, new Date('2026-12-03T10:00:00Z'))).toEqual({ kind: 'open' });
    expect(branchState({ ...base, ordersPausedUntil: '2026-12-03T11:00:00Z' }, new Date('2026-12-03T10:00:00Z'))).toEqual({
      kind: 'paused',
      until: new Date('2026-12-03T11:00:00Z'),
    });
    expect(branchState({ ...base, timing: timing({ temp_closed_until: '2026-12-03T13:00:00Z' }) }, new Date('2026-12-03T10:00:00Z'))).toEqual({
      kind: 'back',
      at: new Date('2026-12-03T13:00:00Z'),
    });
    expect(branchState(base, new Date('2026-12-03T06:00:00Z'))).toEqual({ kind: 'closed', opens: new Date('2026-12-03T08:00:00Z') });
  });
});

describe('the cart', () => {
  it('picks the default size and treats single-choice groups like radio buttons', () => {
    const start = defaultSelection(burger);
    expect(start).toEqual({ variantId: V1, addonIds: [] });
    const garlic = toggleAddon(burger, start, G1, A1);
    const hot = toggleAddon(burger, garlic, G1, A2);
    expect(hot.addonIds).toEqual([A2]);
    const extras = toggleAddon(burger, toggleAddon(burger, hot, G2, A3), G2, A4);
    expect(extras.addonIds.sort()).toEqual([A2, A3, A4].sort());
    // a third extra stops at the group's maximum; a sold-out one is ignored
    expect(toggleAddon(burger, extras, G2, A5)).toBe(extras);
    expect(toggleAddon(burger, extras, G2, A3).addonIds).not.toContain(A3);
  });

  it('checks the same rules as place_order', () => {
    expect(checkSelection(burger, { variantId: V1, addonIds: [] }).groups.map((g) => g.groupId)).toEqual([G1]);
    expect(checkSelection(burger, { variantId: V1, addonIds: [A1] }).ok).toBe(true);
    expect(checkSelection(burger, { variantId: null, addonIds: [A1] }).sizeMissing).toBe(true);
    expect(checkSelection(burger, { variantId: V1, addonIds: [A1, A5] }).ok).toBe(false);
    expect(checkSelection(fries, { variantId: null, addonIds: [] }).ok).toBe(true);
    expect(checkSelection(fries, { variantId: V1, addonIds: [] }).ok).toBe(false);
  });

  it('prices exactly, in agorot', () => {
    expect(unitCents(burger, { variantId: V2, addonIds: [A1, A3] })).toBe(4350);
    expect(unitCents(fries, { variantId: null, addonIds: [] })).toBe(1250);
  });

  it('merges identical lines and caps quantities at 20', () => {
    const one = makeLine(P2, { variantId: null, addonIds: [] }, 3, '');
    let lines = addLine([], one);
    lines = addLine(lines, makeLine(P2, { variantId: null, addonIds: [] }, 19, '  '));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.quantity).toBe(20);
    lines = addLine(lines, makeLine(P2, { variantId: null, addonIds: [] }, 1, 'بدون ملح'));
    expect(lines).toHaveLength(2);
    expect(setLineQuantity(lines, lines[0]!.key, 0)).toHaveLength(1);
    expect(lineKey(P1, V1, [A3, A1], ' x ')).toBe(lineKey(P1, V1, [A1, A3], 'x'));
  });

  it('drops what can no longer be ordered and totals the rest', () => {
    const lines = [
      makeLine(P1, { variantId: V2, addonIds: [A1, A3] }, 2, ''),
      makeLine(P2, { variantId: null, addonIds: [] }, 1, ''),
      makeLine(P3, { variantId: null, addonIds: [] }, 1, ''), // sold out
      makeLine(P1, { variantId: V1, addonIds: [] }, 1, ''), // sauce missing
    ];
    const cart = priceCart(lines, products);
    expect(cart.lines).toHaveLength(2);
    expect(cart.dropped).toHaveLength(2);
    expect(cart.subtotalCents).toBe(2 * 4350 + 1250);
    expect(cart.count).toBe(3);
  });

  it('adds the zone fee and applies both minimums', () => {
    expect(deliveryFeeCents(branch, 'delivery', Z1)).toBe(1000);
    expect(deliveryFeeCents(branch, 'pickup', Z1)).toBe(0);
    expect(minimumCents(branch, 'delivery', Z1)).toBe(5000);
    expect(minimumCents(branch, 'delivery', Z2)).toBe(3000);
    expect(minimumCents(branch, 'pickup', null)).toBe(3000);
    expect(orderTypes(branch)).toEqual(['delivery', 'pickup']);
    expect(orderTypes({ ...branch, zones: [] })).toEqual(['pickup']);
  });

  it('reads back a stored cart, dropping anything malformed', () => {
    const good = makeLine(P2, { variantId: null, addonIds: [] }, 2, 'x');
    expect(parseStoredCart({ lines: [good, { productId: 'x' }, null, { ...good, quantity: 'many' }] })).toEqual([good]);
    expect(parseStoredCart('nope')).toEqual([]);
  });
});

describe('what the browser remembers', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal('window', { localStorage: storage, sessionStorage: storage });
  afterEach(() => store.clear());

  it('keeps the cart a week', () => {
    const line = makeLine(P2, { variantId: null, addonIds: [] }, 2, '');
    saveCart(RID, [line]);
    expect(loadCart(RID)).toEqual([line]);
    expect(loadCart(RID, Date.now() + 8 * 86_400_000)).toEqual([]);
    saveCart(RID, []);
    expect(store.size).toBe(0);
  });

  it('remembers the customer only on request, and the placed message per order', () => {
    saveCustomer(RID, { name: 'أحمد', phone: '0599000111', phoneCountry: '970', address: 'البيرة', zoneId: Z1, type: 'delivery' });
    expect(loadCustomer(RID)).toMatchObject({ name: 'أحمد', phoneCountry: '970', type: 'delivery' });
    saveCustomer(RID, null);
    expect(loadCustomer(RID)).toBeNull();
    saveOrderMessage('t'.repeat(36), { text: 'hello', url: 'https://wa.me/970591234567?text=hello' });
    expect(loadOrderMessage('t'.repeat(36))).toEqual({ text: 'hello', url: 'https://wa.me/970591234567?text=hello' });
    saveOrderMessage('u'.repeat(36), { text: 'hi', url: 'javascript:alert(1)' });
    expect(loadOrderMessage('u'.repeat(36))?.url).toBeNull();
  });
});

describe('customer phone numbers', () => {
  it('accepts local numbers with the chosen country code', () => {
    expect(normalizeCustomerPhone('059-123-4567', '970')).toBe('+970591234567');
    expect(normalizeCustomerPhone('0521234567', '972')).toBe('+972521234567');
    expect(normalizeCustomerPhone('٠٥٩١٢٣٤٥٦٧', '970')).toBe('+970591234567');
    expect(normalizeCustomerPhone('591234567', '970')).toBe('+970591234567');
  });

  it('keeps international numbers as typed, whatever the country chosen', () => {
    expect(normalizeCustomerPhone('+972 52 123 4567', '970')).toBe('+972521234567');
    expect(normalizeCustomerPhone('00970591234567', '972')).toBe('+970591234567');
  });

  it('refuses what cannot be a phone number', () => {
    expect(normalizeCustomerPhone('', '970')).toBeNull();
    expect(normalizeCustomerPhone('0599', '970')).toBeNull();
    expect(normalizeCustomerPhone('call me', '970')).toBeNull();
    expect(normalizeCustomerPhone('0591234567', 'x')).toBeNull();
  });

  it('finds the country code of a number and writes it the local way', () => {
    expect(countryCodeOf('+970591234567')).toBe('970');
    expect(countryCodeOf('+972521234567')).toBe('972');
    expect(countryCodeOf('+12025550123')).toBe('1');
    expect(countryCodeOf('0591234567')).toBeNull();
    expect(nationalPhone('+970591234567', '970')).toBe('0591234567');
    expect(nationalPhone('+972521234567', '970')).toBe('+972521234567');
  });
});

describe('the checkout form', () => {
  const input: CheckoutInput = {
    type: 'delivery',
    zoneId: Z1,
    name: '  أحمد   علي ',
    phone: '059 900 0111',
    phoneCountry: '970',
    address: 'البيرة،\nشارع القدس',
    notes: '',
  };

  it('points at the fields to fix', () => {
    expect(checkoutProblems(input)).toEqual({});
    expect(checkoutProblems({ ...input, name: 'a', phone: '12', zoneId: null, address: ' ' })).toEqual({
      customer_name: 'INVALID_NAME',
      customer_phone: 'INVALID_PHONE',
      zone_id: 'ZONE_REQUIRED',
      address: 'ADDRESS_REQUIRED',
    });
    expect(checkoutProblems({ ...input, type: 'pickup', zoneId: null, address: '' })).toEqual({});
    expect(checkoutProblems({ ...input, notes: 'x'.repeat(501) })).toEqual({ notes: 'NOTES_TOO_LONG' });
  });

  it('sends ids, quantities and clean texts, never prices', () => {
    const lines = [makeLine(P1, { variantId: V2, addonIds: [A3, A1] }, 2, ' بدون بصل ')];
    const request = orderRequest({ requestId: 'r', restaurantSlug: 'abu-ali', branchId: BID, locale: 'ar', input, lines, website: '' });
    expect(request).toMatchObject({
      customer_name: 'أحمد علي',
      customer_phone: '+970599000111',
      address: 'البيرة، شارع القدس',
      notes: null,
      zone_id: Z1,
      items: [{ product_id: P1, variant_id: V2, quantity: 2, addon_ids: [A1, A3].sort(), note: 'بدون بصل' }],
    });
    expect(JSON.stringify(request)).not.toMatch(/price|total/);
    const pickup = orderRequest({ requestId: 'r', restaurantSlug: 'abu-ali', branchId: BID, locale: 'ar', input: { ...input, type: 'pickup' }, lines, website: '' });
    expect(pickup.zone_id).toBeNull();
    expect(pickup.address).toBeNull();
    expect(cleanText(' a \n\t b ')).toBe('a b');
  });
});

describe('the order request on the server', () => {
  const body = {
    client_request_id: '90000000-0000-4000-8000-000000000001',
    restaurant_slug: 'Abu-Ali',
    branch_id: BID,
    locale: 'ar',
    type: 'delivery',
    zone_id: Z1,
    customer_name: 'أحمد',
    customer_phone: '+970 599 000 111',
    address: 'البيرة',
    notes: null,
    items: [{ product_id: P1, variant_id: V1, quantity: 1, addon_ids: [A1] }],
  };

  it('accepts the expected shape only', () => {
    expect(parseOrderRequest(body)).toMatchObject({ restaurant_slug: 'abu-ali', items: [{ note: null, addon_ids: [A1] }] });
    expect(parseOrderRequest({ ...body, locale: 'fr' })).toBeNull();
    expect(parseOrderRequest({ ...body, items: [{ product_id: 'x', quantity: 1 }] })).toBeNull();
    expect(parseOrderRequest({ ...body, items: [{ product_id: P1, quantity: 1.5 }] })).toBeNull();
    expect(parseOrderRequest({ ...body, customer_name: 'x'.repeat(201) })).toBeNull();
    expect(parseOrderRequest('nope')).toBeNull();
  });

  it('finds form problems before asking the database', () => {
    const request = parseOrderRequest(body)!;
    expect(requestProblems(request)).toBeNull();
    expect(requestProblems({ ...request, items: [] })).toEqual({ key: 'EMPTY_CART' });
    expect(requestProblems({ ...request, customer_phone: '0599000111' })).toEqual({
      key: 'INVALID_PHONE',
      fields: { customer_phone: 'INVALID_PHONE' },
    });
  });

  it('pays cash the way that goes with the order type, and passes hashes only', () => {
    const request = parseOrderRequest(body)!;
    expect(placeOrderArgument(request, { ipHash: 'h1', uaHash: null })).toMatchObject({
      payment_method: 'cash_on_delivery',
      customer_phone: '+970599000111',
      ip_hash: 'h1',
      ua_hash: null,
    });
    expect(placeOrderArgument({ ...request, type: 'pickup' }, { ipHash: 'h1', uaHash: 'h2' })).toMatchObject({
      payment_method: 'cash_at_pickup',
      zone_id: null,
      address: null,
    });
  });

  it('explains database refusals with the restaurant page sentences', () => {
    expect(orderErrorFromDb({ code: 'RO001', message: 'BELOW_MINIMUM', details: '{"minimum": 50, "subtotal": "32.00"}' })).toEqual({
      key: 'BELOW_MINIMUM',
      detail: { minimum: 50, subtotal: 32 },
    });
    expect(orderErrorFromDb({ code: 'RO001', message: 'ITEM_UNAVAILABLE', details: '{"line": 2}' })).toEqual({ key: 'ITEM_UNAVAILABLE', detail: { line: 2 } });
    expect(orderErrorFromDb({ code: 'RO001', message: 'ZONE_NOT_SERVED', details: null })).toEqual({
      key: 'ZONE_NOT_SERVED',
      fields: { zone_id: 'ZONE_NOT_SERVED' },
    });
    expect(orderErrorFromDb({ code: 'RO001', message: 'SOMETHING_NEW' }).key).toBe('UNEXPECTED');
    expect(orderErrorFromDb({ code: '42501', message: 'permission denied' }).key).toBe('UNEXPECTED');
  });
});

describe('placing an order', () => {
  function deps(reply: { data?: unknown; error?: DbError } = {}, allowed: Record<string, boolean> = {}) {
    const calls: { fn: string; args?: Record<string, unknown> }[] = [];
    const counted: string[] = [];
    const db: RpcClient = {
      rpc: (async (fn: string, args?: Record<string, unknown>) => {
        calls.push({ fn, args });
        return { data: reply.data ?? null, error: reply.error ?? null };
      }) as unknown as RpcClient['rpc'],
    };
    return {
      calls,
      counted,
      deps: {
        db,
        allow: async (bucket: 'order_ip' | 'order_phone', value: string) => {
          counted.push(`${bucket}:${value}`);
          return allowed[bucket] ?? true;
        },
        hash: (purpose: string, value: string) => `hash(${purpose}:${value})`,
      },
    };
  }
  const request = parseOrderRequest({
    client_request_id: '90000000-0000-4000-8000-000000000001',
    restaurant_slug: 'abu-ali',
    branch_id: BID,
    locale: 'ar',
    type: 'pickup',
    customer_name: 'أحمد',
    customer_phone: '+970599000111',
    items: [{ product_id: P2, quantity: 1 }],
  })!;
  const visitor = { ip: '203.0.113.9', userAgent: 'Phone' };

  it('turns robots away without counting or asking the database', async () => {
    const fake = deps();
    const result = await placeOrder(fake.deps, { ...request, website: 'http://spam' }, visitor);
    expect(result).toEqual({ ok: false, status: 400, error: { key: 'INVALID_REQUEST' } });
    expect(fake.calls).toEqual([]);
    expect(fake.counted).toEqual([]);
  });

  it('returns form problems without asking the database', async () => {
    const fake = deps();
    const result = await placeOrder(fake.deps, { ...request, customer_name: 'x' }, visitor);
    expect(result).toMatchObject({ ok: false, status: 422, error: { key: 'INVALID_NAME' } });
    expect(fake.calls).toEqual([]);
  });

  it('stops too many attempts from one address or one phone', async () => {
    const fake = deps({}, { order_phone: false });
    const result = await placeOrder(fake.deps, request, visitor);
    expect(result).toEqual({ ok: false, status: 429, error: { key: 'RATE_LIMITED' } });
    expect(fake.counted).toEqual(['order_ip:203.0.113.9', 'order_phone:+970599000111']);
    expect(fake.calls).toEqual([]);
  });

  it('lets place_order price and save it, with hashed visitor details', async () => {
    const receipt = { order_no: 1001, public_token: 'a'.repeat(36) };
    const fake = deps({ data: receipt });
    const result = await placeOrder(fake.deps, request, visitor);
    expect(result).toEqual({ ok: true, receipt });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.fn).toBe('place_order');
    expect(fake.calls[0]!.args!.p).toMatchObject({ ip_hash: 'hash(order_ip:203.0.113.9)', ua_hash: 'hash(order_ua:Phone)', payment_method: 'cash_at_pickup' });
    expect(JSON.stringify(fake.calls[0]!.args)).not.toContain('203.0.113.9"');
  });

  it('explains the database refusal', async () => {
    const fake = deps({ error: { code: 'RO001', message: 'BRANCH_CLOSED', details: '{}' } });
    expect(await placeOrder(fake.deps, request, visitor)).toEqual({ ok: false, status: 422, error: { key: 'BRANCH_CLOSED' } });
    const busy = deps({ error: { code: 'RO001', message: 'TOO_MANY_OPEN_ORDERS', details: '{}' } });
    expect(await placeOrder(busy.deps, request, visitor)).toMatchObject({ status: 429 });
  });

  it('reads confirmations by their long token only', async () => {
    const fake = deps({ data: { order_no: 1001 } });
    expect(await getOrderConfirmation(fake.deps.db, 'short')).toBeNull();
    expect(await getOrderConfirmation(fake.deps.db, 'A'.repeat(36))).toBeNull();
    expect(await getOrderConfirmation(fake.deps.db, 'a'.repeat(36))).toEqual({ order_no: 1001 });
    expect(fake.calls).toEqual([{ fn: 'get_order_confirmation', args: { p_token: 'a'.repeat(36) } }]);
  });
});

describe('the WhatsApp message', () => {
  function receipt(overrides: Partial<OrderReceipt> = {}): OrderReceipt {
    return {
      order_id: 'o',
      order_no: 1001,
      public_token: 'a'.repeat(36),
      status: 'new',
      is_demo: false,
      type: 'delivery',
      locale: 'ar',
      currency: 'ILS',
      subtotal: 99,
      discount: 0,
      delivery_fee: 10,
      total: 109,
      payment_method: 'cash_on_delivery',
      placed_at: '2026-12-03T10:00:00Z',
      restaurant: { slug: 'abu-ali', name: { ar: 'أبو علي' } },
      branch: { id: BID, name: { ar: 'الفرع' }, whatsapp_e164: '+970591234567', prep_minutes: 20 },
      zone: { id: Z1, name: { ar: 'البيرة', en: 'Al-Bireh' } },
      customer: { name: 'أحمد', phone: '+970599000111', address: 'البيرة،\nشارع القدس', notes: 'اتصل عند الوصول' },
      lines: [
        {
          line_no: 1,
          product_name: { ar: 'برغر دبل', en: 'Double burger' },
          variant_name: { ar: 'كبير', en: 'Large' },
          quantity: 2,
          unit_price: 38.5,
          options_total: 5,
          line_total: 87,
          note: 'بدون بصل',
          options: [
            { group_name: { ar: 'الصلصة' }, addon_name: { ar: 'ثوم', en: 'Garlic' }, price: 0 },
            { group_name: { ar: 'إضافات' }, addon_name: { ar: 'جبنة', en: 'Cheese' }, price: 5 },
          ],
        },
        { line_no: 2, product_name: { ar: 'بطاطا', en: 'Fries' }, variant_name: null, quantity: 1, unit_price: 12, options_total: 0, line_total: 12, note: null, options: [] },
      ],
      ...overrides,
    };
  }

  it('writes the order in Arabic, every line starting with a right-to-left mark', () => {
    const text = buildOrderMessage(receipt(), translator('ar', 'storefront.whatsapp'), { phoneCountry: '970' });
    const lines = text.split('\n');
    const money = (n: number) => formatMoney(n, 'ILS', 'ar');
    expect(lines).toEqual([
      '‏مرحباً، أريد إجراء طلب جديد. رقم الطلب: 1001',
      '',
      '‏اسم الزبون: أحمد',
      '‏رقم الهاتف: 0599000111',
      '‏نوع الطلب: توصيل',
      '‏المنطقة: البيرة',
      '‏العنوان: البيرة، شارع القدس',
      '',
      '‏الطلبات:',
      `‏1. برغر دبل (كبير) × 2 = ${money(87)}`,
      `‏   إضافات: ثوم، جبنة (+${money(5)})`,
      '‏   ملاحظة: بدون بصل',
      `‏2. بطاطا × 1 = ${money(12)}`,
      '',
      `‏المجموع: ${money(99)}`,
      `‏رسوم التوصيل: ${money(10)}`,
      `‏الإجمالي: ${money(109)}`,
      '‏طريقة الدفع: نقداً عند التوصيل',
      '‏ملاحظات: اتصل عند الوصول',
    ]);
    expect(money(87)).toContain('₪');
  });

  it('writes Hebrew right-to-left and English left-to-right, with the names in that language', () => {
    const hebrew = buildOrderMessage(receipt({ locale: 'he' }), translator('he', 'storefront.whatsapp'));
    expect(hebrew.split('\n').filter(Boolean).every((line) => line.startsWith('‏'))).toBe(true);
    expect(hebrew).toContain('מספר הזמנה: 1001');
    const english = buildOrderMessage(receipt({ locale: 'en' }), translator('en', 'storefront.whatsapp'));
    expect(english.split('\n').filter(Boolean).every((line) => line.startsWith('‎'))).toBe(true);
    expect(english).toContain('1. Double burger (Large) × 2');
    expect(english).toContain('Extras: Garlic, Cheese (+');
    expect(english).toContain('Area: Al-Bireh');
  });

  it('keeps a foreign number readable and leaves out what pickup does not need', () => {
    const text = buildOrderMessage(
      receipt({ type: 'pickup', zone: null, delivery_fee: 0, total: 99, payment_method: 'cash_at_pickup', customer: { name: 'Dana', phone: '+972521234567' } }),
      translator('ar', 'storefront.whatsapp'),
      { phoneCountry: '970' },
    );
    expect(text).toContain('رقم الهاتف: ⁦+972521234567⁩');
    expect(text).toContain('نوع الطلب: استلام من المطعم');
    expect(text).not.toContain('رسوم التوصيل');
    expect(text).not.toContain('العنوان');
    expect(text).toContain('نقداً عند الاستلام');
  });

  it('works without personal details (the confirmation page)', () => {
    const text = buildOrderMessage(receipt({ customer: { name: 'أحمد' } }), translator('ar', 'storefront.whatsapp'));
    expect(text).not.toContain('رقم الهاتف');
    expect(text).toContain('اسم الزبون: أحمد');
  });

  it('links to the branch number without "+", with the message encoded', () => {
    const text = buildOrderMessage(receipt(), translator('ar', 'storefront.whatsapp'));
    const url = whatsappUrl('+970591234567', text);
    expect(url.startsWith('https://wa.me/970591234567?text=')).toBe(true);
    expect(decodeURIComponent(url.split('?text=')[1]!)).toBe(text);
  });
});

describe('search engines and link previews', () => {
  const t = translator('ar', 'storefront.seo') as Parameters<typeof pageMetadata>[0]['t'];

  it('titles the menu with the restaurant and gives every language its address', () => {
    const meta = pageMetadata({ data: fixture(), view, target: { kind: 'home' }, site: SITE, t });
    expect(meta.title).toBe('أبو علي');
    expect(meta.description).toBe('شاورما وبرغر على الفحم');
    expect(meta.alternates).toEqual({
      canonical: `${SITE}/abu-ali`,
      languages: { ar: `${SITE}/abu-ali`, en: `${SITE}/abu-ali/en`, 'x-default': `${SITE}/abu-ali` },
    });
    expect(meta.openGraph).toMatchObject({ siteName: 'أبو علي', images: [{ url: '/abu-ali/share.jpg?v=cover-bbbbbbbb' }] });
    expect(meta.icons).toMatchObject({ icon: [{ url: '/abu-ali/app-icon.png?size=192&v=logo-aaaaaaaa' }] });
    expect(meta.robots).toEqual({ index: true, follow: true });
  });

  it('uses the owner search texts when there are some', () => {
    const data = fixture({ restaurant: { ...fixture().restaurant, seo: { title: { ar: 'أطيب شاورما' }, description: { ar: 'وصف' } } } });
    const meta = pageMetadata({ data, view: menuView(data, 'ar'), target: { kind: 'home' }, site: SITE, t });
    expect(meta.title).toBe('أطيب شاورما');
    expect(meta.description).toBe('وصف');
  });

  it('gives sections and products their own title and share picture', () => {
    const section = pageMetadata({ data: fixture(), view, target: { kind: 'category', category: 'burgers' }, site: SITE, t });
    expect(section.title).toBe('برغر | أبو علي');
    expect(section.description).toContain('برغر دبل');
    const product = pageMetadata({ data: fixture(), view, target: { kind: 'product', category: 'burgers', product: 'double-burger' }, site: SITE, t });
    expect(product.title).toBe('برغر دبل | أبو علي');
    expect(product.alternates?.canonical).toBe(`${SITE}/abu-ali/burgers/double-burger`);
    expect(product.openGraph).toMatchObject({ images: [{ url: '/abu-ali/share.jpg?product=double-burger&v=p1-cccccccc' }] });
  });

  it('keeps demonstration pages out of search results', () => {
    const meta = pageMetadata({ data: fixture({ mode: 'demo' }), view, target: { kind: 'home' }, site: SITE, t });
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it('describes the restaurant and its menu with schema.org', () => {
    const data = fixture();
    data.branches[0]!.hours = [{ day: 5, opens: '00:00:00', closes: '24:00:00' }];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- walking a JSON document
    const ld = structuredData({ data, view: menuView(data, 'ar'), site: SITE }) as Record<string, any>;
    expect(ld['@type']).toBe('Restaurant');
    expect(ld.telephone).toBe('+970591234567');
    expect(ld.openingHoursSpecification).toEqual([
      { '@type': 'OpeningHoursSpecification', dayOfWeek: 'https://schema.org/Friday', opens: '00:00', closes: '23:59' },
    ]);
    expect(ld.hasMenu.hasMenuSection).toHaveLength(2);
    expect(ld.hasMenu.hasMenuSection[0].hasMenuItem[0]).toMatchObject({
      name: 'برغر دبل',
      url: `${SITE}/abu-ali/burgers/double-burger`,
      offers: { price: '32.00', priceCurrency: 'ILS', availability: 'https://schema.org/InStock' },
    });
    expect(ld.hasMenu.hasMenuSection[1].hasMenuItem[0].offers.availability).toBe('https://schema.org/OutOfStock');
    expect(jsonLd({ name: '</script><script>alert(1)</script>' })).not.toContain('</script>');
  });

  it('lists every page in every language in the sitemap', () => {
    const xml = sitemapXml(fixture(), SITE);
    expect(xml).toContain(`<loc>${SITE}/abu-ali</loc>`);
    expect(xml).toContain(`<loc>${SITE}/abu-ali/en/burgers/double-burger</loc>`);
    expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${SITE}/abu-ali/drinks"/>`);
    expect(xml).not.toContain('/soon');
    expect(xml.match(/<url>/g)).toHaveLength(2 * (1 + 2 + 3));
  });
});

describe('products found by link', () => {
  it('finds a product even when its section in the address is outdated', () => {
    expect(findProduct(view, 'fries')?.categorySlug).toBe('burgers');
    expect(findProduct(view, 'nothing')).toBeNull();
  });

  it('indexes products by id for the cart', () => {
    expect([...products.keys()]).toEqual([P1, P2, P3]);
    const sample: ProductView = products.get(P1)!;
    expect(sample.groups.map((g) => g.addons.length)).toEqual([2, 3]);
  });
});
