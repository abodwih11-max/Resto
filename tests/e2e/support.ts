import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { generate } from 'otplib';

// Helpers shared by the end-to-end journeys. They talk to whichever Supabase the app was built
// against (real in CI, the local fake otherwise) with the secret key, exactly like
// scripts/create-admin.mjs does.

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set for the end-to-end tests`);
  return value;
}

/** Lower-case, letters and digits only: valid inside links, usernames and emails. */
export function uniqueId(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

export type Account = { email: string; password: string; name: string };

/** A fresh platform admin (no authenticator app yet), created the way the bootstrap script does. */
export async function createAdmin(): Promise<Account> {
  const account = { email: `admin-${uniqueId()}@example.com`, password: 'Admin-pass-2026', name: 'مدير المنصة' };
  const supabase = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const created = await supabase.auth.admin.createUser({ email: account.email, password: account.password, email_confirm: true });
  if (created.error) throw created.error;
  const granted = await supabase.rpc('service_bootstrap_admin', { p_email: account.email, p_full_name: account.name });
  if (granted.error) throw new Error(granted.error.message);
  return account;
}

/** A current TOTP code, avoiding the last seconds of a 30-second window. */
export async function totpCode(secret: string): Promise<string> {
  const second = Math.floor(Date.now() / 1000) % 30;
  if (second > 25) await new Promise((resolve) => setTimeout(resolve, (31 - second) * 1000));
  return generate({ secret });
}

export async function signIn(page: Page, identifier: string, password: string, { open = true } = {}) {
  if (open) await page.goto('/login');
  await page.locator('input[name="identifier"]').fill(identifier);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('form:has(input[name="password"]) button[type="submit"]').click();
}

/** Creates a restaurant through the admin screens; leaves the page on its profile. */
export async function createRestaurantThroughUi(page: Page, data: NewRestaurant) {
  await page.goto('/admin/restaurants/new');
  await fillNewRestaurant(page, data);
  await page.getByRole('button', { name: 'أنشئ المطعم' }).click();
  await page.waitForURL(/\/admin\/restaurants\/[0-9a-f-]{36}\?created=new/);
}

/** Signs an admin in; the first time it sets up the authenticator app and returns its secret. */
export async function signInAsAdmin(page: Page, admin: Account, secret?: string): Promise<string> {
  await signIn(page, admin.email, admin.password);
  await page.waitForURL(/\/mfa/);
  let key = secret;
  if (!key) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('فعّل التحقق بخطوتين');
    await page.getByRole('button', { name: 'ابدأ الإعداد' }).click();
    key = ((await page.getByTestId('totp-secret').textContent()) ?? '').trim();
    expect(key).toMatch(/^[A-Z2-7]{16,}$/);
    await page.locator('input[name="code"]').fill(await totpCode(key));
    await page.getByRole('button', { name: 'تحقق وفعّل' }).click();
  } else {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('التحقق بخطوتين');
    await page.locator('input[name="code"]').fill(await totpCode(key));
    await page.getByRole('button', { name: 'تأكيد' }).click();
  }
  await page.waitForURL(/\/admin\/restaurants/);
  return key;
}

/** Phones must never need sideways scrolling (a form wider than the screen hides fields). */
export async function expectFitsScreen(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
  }));
  expect(scroll, `page is ${scroll}px wide on a ${width}px screen`).toBeLessThanOrEqual(width);
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await page.waitForURL(/\/login/);
}

export type NewRestaurant = {
  nameAr: string;
  nameEn: string;
  slug: string;
  whatsapp: string;
  ownerName: string;
  ownerEmail: string;
  ownerUsername: string;
  ownerPhone: string;
  ownerPassword: string;
};

export function newRestaurantData(): NewRestaurant {
  const id = uniqueId();
  return {
    nameAr: `بيت الفلافل ${id}`,
    nameEn: `Falafel House ${id}`,
    slug: `falafel-house-${id}`,
    whatsapp: '+970 59-123-4567',
    ownerName: 'سامي الخطيب',
    ownerEmail: `sami-${id}@example.com`,
    ownerUsername: `sami_${id}`,
    ownerPhone: '00970599000111',
    ownerPassword: 'Kitchen-door-42',
  };
}

/** Fills the "new restaurant" form (Arabic main language, English enabled too). */
export async function fillNewRestaurant(page: Page, data: NewRestaurant) {
  await page.locator('input[name="name_ar"]').fill(data.nameAr);
  await page.locator('input[name="name_en"]').fill(data.nameEn);
  await page.locator('input[name="slug"]').fill(data.slug);
  await page.locator('input[name="enabled_locales"][value="en"]').check();
  await page.locator('input[name="whatsapp_e164"]').fill(data.whatsapp);
  await page.locator('select[name="timezone"]').selectOption('Asia/Hebron');
  await page.locator('input[name="owner_email"]').fill(data.ownerEmail);
  await page.locator('input[name="owner_name"]').fill(data.ownerName);
  await page.locator('input[name="owner_username"]').fill(data.ownerUsername);
  await page.locator('input[name="owner_phone"]').fill(data.ownerPhone);
  await page.locator('input[name="owner_password"]').fill(data.ownerPassword);
}

/** The newest password-reset link sent to an address (Mailpit in CI, the fake's outbox locally). */
export async function latestResetLink(email: string): Promise<string> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const link = process.env.E2E_MAILBOX === 'mailpit' ? await fromMailpit(email) : await fromFakeOutbox(email);
    if (link) return link;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`no reset email for ${email}`);
}

async function fromFakeOutbox(email: string): Promise<string | null> {
  const response = await fetch(`${env('NEXT_PUBLIC_SUPABASE_URL')}/__fake/outbox?to=${encodeURIComponent(email)}`);
  const mails = (await response.json()) as { link: string }[];
  return mails.at(-1)?.link ?? null;
}

async function fromMailpit(email: string): Promise<string | null> {
  const base = process.env.MAILPIT_URL || 'http://127.0.0.1:54324';
  const list = (await (await fetch(`${base}/api/v1/messages?limit=50`)).json()) as {
    messages: { ID: string; To: { Address: string }[] }[];
  };
  const message = list.messages.find((m) => m.To.some((to) => to.Address.toLowerCase() === email.toLowerCase()));
  if (!message) return null;
  const full = (await (await fetch(`${base}/api/v1/message/${message.ID}`)).json()) as { HTML: string; Text: string };
  const match = /https?:\/\/[^\s"'<>]+\/auth\/confirm\?[^\s"'<>]+/.exec(`${full.HTML} ${full.Text}`);
  return match ? match[0].replace(/&amp;/g, '&') : null;
}

export type OwnedRestaurant = NewRestaurant & { id: string };

function publicClient() {
  return createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * A restaurant and its owner, made through the same database function the admin screens use, by an
 * admin signed in with the second factor over the API (fast set-up for the owner's journeys).
 */
/** A fresh platform admin signed in over the API with the second factor (aal2), for set-ups. */
export async function adminApiClient() {
  const admin = await createAdmin();
  const client = publicClient();
  const signedIn = await client.auth.signInWithPassword({ email: admin.email, password: admin.password });
  if (signedIn.error) throw signedIn.error;
  const enrolled = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: `e2e-${uniqueId()}` });
  if (enrolled.error || enrolled.data.type !== 'totp') throw enrolled.error ?? new Error('no totp factor');
  const verified = await client.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id,
    code: await totpCode(enrolled.data.totp.secret),
  });
  if (verified.error) throw verified.error;
  return client;
}

export async function createRestaurantViaApi(options: { trialDays?: number } = {}): Promise<OwnedRestaurant> {
  const client = await adminApiClient();

  const data = newRestaurantData();
  const service = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const owner = await service.auth.admin.createUser({ email: data.ownerEmail, password: data.ownerPassword, email_confirm: true });
  if (owner.error) throw owner.error;
  const created = await client.rpc('admin_create_restaurant', {
    p: {
      slug: data.slug,
      name: { ar: data.nameAr, en: data.nameEn },
      default_locale: 'ar',
      enabled_locales: ['ar', 'en'],
      template: 'modern',
      whatsapp_e164: '+970591234567',
      timezone: 'Asia/Hebron',
      plan_code: 'basic',
      owner_name: data.ownerName,
      owner_username: data.ownerUsername,
      owner_locale: 'ar',
      owner_user_id: owner.data.user.id,
    },
  });
  if (created.error) throw new Error(`admin_create_restaurant: ${created.error.message}`);
  if (options.trialDays) {
    // a trial makes the page live: orders reach the restaurant (otherwise it is a demonstration)
    const trial = await client.rpc('admin_grant_trial', { p_restaurant: created.data, p_days: options.trialDays });
    if (trial.error) throw new Error(`admin_grant_trial: ${trial.error.message}`);
  }
  await client.auth.signOut();
  return { ...data, id: created.data as string };
}

type Texts = Record<string, string>;

/** The parts of get_storefront the journeys check. */
export type StorefrontData = {
  mode: string;
  branding: { template: string; colors: Texts; logo_path: string | null } | null;
  branches: {
    hours: { day: number; opens: string; closes: string }[];
    zones: { name: Texts; fee: number; min_order: number | null }[];
  }[];
  categories: {
    slug: string;
    name: Texts;
    products: {
      slug: string;
      name: Texts;
      base_price: number | null;
      is_new: boolean;
      is_available: boolean;
      images: { path: string }[];
      variants: { name: Texts; price: number; is_default: boolean }[];
      addon_groups: { name: Texts; min_select: number; max_select: number | null; addons: { name: Texts; price: number }[] }[];
    }[];
  }[];
};

/** What visitors would get for a restaurant page (the storefront read model, as a visitor). */
export async function storefront(slug: string): Promise<StorefrontData> {
  const result = await publicClient().rpc('get_storefront', { p_slug: slug });
  if (result.error) throw new Error(result.error.message);
  return result.data as StorefrontData;
}

/** The public address of a stored photo, as the app builds it. */
export function publicMediaUrl(path: string): string {
  return `${env('NEXT_PUBLIC_SUPABASE_URL').replace(/\/+$/, '')}/storage/v1/object/public/media/${path}`;
}

// ---------------------------------------------------------------------------------------------
// The restaurant page (milestone 5)

export type CustomerMenu = {
  branchId: string;
  sections: { burgers: string; drinks: string };
  products: { burger: string; fries: string; cola: string };
  zones: { bireh: string; ramallah: string };
};

async function ownerClient(restaurant: OwnedRestaurant) {
  const client = publicClient();
  const signedIn = await client.auth.signInWithPassword({ email: restaurant.ownerEmail, password: restaurant.ownerPassword });
  if (signedIn.error) throw signedIn.error;
  const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(`${fn}: ${error.code} ${error.message} ${error.details ?? ''}`);
    return data as T;
  };
  return { client, call };
}

/**
 * The menu of the customer journeys, made with the owner functions the dashboard uses:
 *   Burgers: Double burger (Medium 32 / Large 38.5, sauce required: garlic or hot, extras up to 2:
 *            cheese +5, egg +4), Fries 12.5
 *   Drinks:  Cola 6, sold out
 * Delivery to Al-Bireh (10, minimum 50) and Ramallah (free); branch minimum 30; open around the clock
 * (or closed all week with hours "closed").
 */
export async function setUpMenuViaApi(restaurant: OwnedRestaurant, options: { hours?: 'always' | 'closed' } = {}): Promise<CustomerMenu> {
  const { client, call } = await ownerClient(restaurant);
  const settings = await call<{ branch: { id: string } }>('branch_get_settings', { p_restaurant: restaurant.id });
  const branchId = settings.branch.id;
  const rid = restaurant.id;

  const burgers = await call<string>('menu_save_category', { p_restaurant: rid, p: { name: { ar: 'برغر', en: 'Burgers' }, slug: 'burgers' } });
  const drinks = await call<string>('menu_save_category', { p_restaurant: rid, p: { name: { ar: 'مشروبات', en: 'Drinks' }, slug: 'drinks' } });
  const sauce = await call<string>('menu_save_addon_group', {
    p_restaurant: rid,
    p: { name: { ar: 'الصلصة', en: 'Sauce' }, min_select: 1, max_select: 1, addons: [
      { name: { ar: 'ثوم', en: 'Garlic' }, price: 0, is_available: true },
      { name: { ar: 'حار', en: 'Hot' }, price: 0, is_available: true },
    ] },
  });
  const extras = await call<string>('menu_save_addon_group', {
    p_restaurant: rid,
    p: { name: { ar: 'إضافات', en: 'Extras' }, min_select: 0, max_select: 2, addons: [
      { name: { ar: 'جبنة', en: 'Cheese' }, price: 5, is_available: true },
      { name: { ar: 'بيض', en: 'Egg' }, price: 4, is_available: true },
    ] },
  });
  const burger = await call<string>('menu_save_product', {
    p_restaurant: rid,
    p: {
      category_id: burgers,
      slug: 'double-burger',
      name: { ar: 'برغر دبل', en: 'Double burger' },
      description: { ar: 'قطعتا لحم مشوي على الفحم مع جبنة', en: 'Two charcoal-grilled patties with cheese' },
      variants: [
        { name: { ar: 'وسط', en: 'Medium' }, price: 32, is_default: true, is_available: true },
        { name: { ar: 'كبير', en: 'Large' }, price: 38.5, is_default: false, is_available: true },
      ],
      addon_group_ids: [sauce, extras],
      is_visible: true,
      is_available: true,
      is_featured: true,
    },
  });
  const fries = await call<string>('menu_save_product', {
    p_restaurant: rid,
    p: { category_id: burgers, slug: 'fries', name: { ar: 'بطاطا', en: 'Fries' }, price: 12.5, is_visible: true, is_available: true, is_new: true },
  });
  const cola = await call<string>('menu_save_product', {
    p_restaurant: rid,
    p: { category_id: drinks, slug: 'cola', name: { ar: 'كولا', en: 'Cola' }, price: 6, is_visible: true, is_available: false },
  });

  await call('branch_save_settings', {
    p_branch: branchId,
    p: {
      whatsapp_e164: '+970591234567',
      address: { ar: 'رام الله، شارع الإرسال', en: 'Al-Irsal Street, Ramallah' },
      prep_minutes: 20,
      min_order: 30,
      accepts_delivery: true,
      accepts_pickup: true,
    },
  });
  const always = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '00:00', closes: '24:00' }));
  await call('branch_set_hours', { p_branch: branchId, p_hours: options.hours === 'closed' ? [] : always });
  const bireh = await call<string>('branch_save_zone', {
    p_branch: branchId,
    p: { name: { ar: 'البيرة', en: 'Al-Bireh' }, fee: 10, min_order: 50, is_active: true },
  });
  const ramallah = await call<string>('branch_save_zone', {
    p_branch: branchId,
    p: { name: { ar: 'رام الله', en: 'Ramallah' }, fee: 0, min_order: null, is_active: true },
  });
  await client.auth.signOut();
  return { branchId, sections: { burgers, drinks }, products: { burger, fries, cola }, zones: { bireh, ramallah } };
}

/** An owner function call outside the browser (to change the menu while a customer looks). */
export async function asOwner<T>(restaurant: OwnedRestaurant, fn: string, args: Record<string, unknown>): Promise<T> {
  const { client, call } = await ownerClient(restaurant);
  try {
    return await call<T>(fn, args);
  } finally {
    // only this session: the owner may be signed in in the test's browser at the same time
    await client.auth.signOut({ scope: 'local' });
  }
}

export type SavedOrder = {
  order_no: number;
  status: string;
  is_demo: boolean;
  type: string;
  customer_name: string;
  customer_phone: string;
  address: string | null;
  notes: string | null;
  zone_id: string | null;
  payment_method: string;
  locale: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  ip_hash: string | null;
};

/** The order as it was saved (service key: the test checks what the restaurant will get). */
export async function savedOrder(token: string): Promise<SavedOrder | null> {
  const service = createClient(env('NEXT_PUBLIC_SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await service
    .from('orders')
    .select('order_no, status, is_demo, type, customer_name, customer_phone, address, notes, zone_id, payment_method, locale, subtotal, delivery_fee, total, ip_hash')
    .eq('public_token', token);
  if (error) throw error;
  const row = (data as Record<string, unknown>[])[0];
  if (!row) return null;
  // PostgREST sends bigint and numeric as JSON numbers, the local fake as strings
  return {
    ...(row as SavedOrder),
    order_no: Number(row.order_no),
    subtotal: Number(row.subtotal),
    delivery_fee: Number(row.delivery_fee),
    total: Number(row.total),
  };
}

/** A small solid-colour WebP, as lib/services/images.ts would store it. */
async function webp(width: number, height: number, color: string): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } }).webp({ quality: 80 }).toBuffer();
}

/**
 * Cover, logo and a product photo, stored the way the dashboard stores them (the owner's session,
 * the restaurant's folder, a new random name) and linked with the owner functions.
 */
export async function addPhotosViaApi(restaurant: OwnedRestaurant, menu: CustomerMenu) {
  const { client, call } = await ownerClient(restaurant);
  const store = async (folder: 'branding' | 'products', name: string, bytes: Buffer) => {
    const path = `${restaurant.id}/${folder}/${name}.webp`;
    const { error } = await client.storage.from('media').upload(path, bytes, { contentType: 'image/webp', upsert: false });
    if (error) throw new Error(`upload ${path}: ${error.message}`);
    return path;
  };
  const cover = await store('branding', `cover-${uniqueId()}`, await webp(1600, 900, '#7c2d12'));
  const logo = await store('branding', `logo-${uniqueId()}`, await webp(512, 512, '#fbbf24'));
  const name = `burger-${uniqueId()}`;
  const photo = await store('products', name, await webp(1200, 900, '#92400e'));
  await store('products', `${name}-480`, await webp(480, 360, '#92400e'));
  await call('branding_set_image', { p_restaurant: restaurant.id, p_kind: 'cover', p_path: cover });
  await call('branding_set_image', { p_restaurant: restaurant.id, p_kind: 'logo', p_path: logo });
  await call('menu_add_product_image', { p_restaurant: restaurant.id, p_product: menu.products.burger, p_path: photo });
  await client.auth.signOut();
  return { cover, logo, photo };
}

/** A new visitor address for each order: place_order allows 10 orders per address in 10 minutes. */
export function visitorAddress(): string {
  const part = () => Math.floor(Math.random() * 250) + 1;
  return `10.${part()}.${part()}.${part()}`;
}

/** A Palestinian mobile number nobody else uses (3 open orders per phone are allowed). */
export function newPhone() {
  const rest = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  return { local: `05${rest}`, e164: `+9705${rest}` };
}

export type PlacedOrder = { order_no: number; token: string };

/**
 * An order through POST /api/v1/orders, as the restaurant page sends it (from a new address).
 * Default: 3 x fries for pickup (37.50, above the branch minimum of 30).
 */
export async function placeOrderViaApi(
  request: APIRequestContext,
  restaurant: OwnedRestaurant,
  menu: CustomerMenu,
  order: { phone: string; name?: string; type?: 'pickup' | 'delivery'; quantity?: number; expectStatus?: number },
): Promise<PlacedOrder & { error?: string }> {
  const delivery = order.type === 'delivery';
  const response = await request.post('/api/v1/orders', {
    headers: { 'content-type': 'application/json', 'x-forwarded-for': visitorAddress() },
    data: {
      client_request_id: randomUUID(),
      restaurant_slug: restaurant.slug,
      branch_id: menu.branchId,
      locale: 'ar',
      type: delivery ? 'delivery' : 'pickup',
      zone_id: delivery ? menu.zones.ramallah : null,
      customer_name: order.name ?? 'زبون التجربة',
      customer_phone: order.phone,
      address: delivery ? 'رام الله، شارع الإرسال، عمارة 5' : null,
      notes: null,
      items: [{ product_id: menu.products.fries, variant_id: null, quantity: order.quantity ?? 3, addon_ids: [], note: null }],
    },
  });
  const body = (await response.json()) as { ok: boolean; error?: string; order?: { order_no: number; token: string } };
  expect(response.status(), JSON.stringify(body)).toBe(order.expectStatus ?? 201);
  return body.order ? { order_no: Number(body.order.order_no), token: body.order.token } : { order_no: 0, token: '', error: body.error };
}
