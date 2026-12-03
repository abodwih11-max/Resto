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
