import { expect, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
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
export async function createRestaurantViaApi(): Promise<OwnedRestaurant> {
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
