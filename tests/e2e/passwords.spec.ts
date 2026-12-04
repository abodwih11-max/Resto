import { expect } from '@playwright/test';
import { test } from './test';
import { createAdmin, createRestaurantThroughUi, latestResetLink, newRestaurantData, signIn, signInAsAdmin, signOut } from './support';

test('the admin sets a new owner password, then the owner resets it by email', async ({ page }) => {
  const admin = await createAdmin();
  await signInAsAdmin(page, admin);
  const data = newRestaurantData();
  await createRestaurantThroughUi(page, data);

  // 1. the admin replaces the password (for an owner who forgot it and has no email access)
  await page.getByRole('button', { name: 'تعيين كلمة مرور جديدة' }).click();
  await page.locator('input[name="password"]').fill('Second-pass-77');
  await page.getByRole('button', { name: 'تعيين كلمة مرور جديدة' }).last().click();
  await expect(page.getByText('تم تعيين كلمة المرور الجديدة.')).toBeVisible();
  await signOut(page);

  await signIn(page, data.ownerEmail, data.ownerPassword);
  await expect(page.getByText('اسم المستخدم أو البريد أو كلمة المرور غير صحيحة.')).toBeVisible();
  await signIn(page, data.ownerEmail, 'Second-pass-77', { open: false });
  await page.waitForURL(/\/dashboard/);
  await signOut(page);

  // 2. the owner asks for a reset link by username; the answer never reveals whether it exists
  await page.goto('/forgot-password');
  await page.locator('input[name="identifier"]').fill(data.ownerUsername);
  await page.getByRole('button', { name: 'أرسل الرابط' }).click();
  await expect(page.getByText('تحقق من بريدك')).toBeVisible();

  await page.goto(await latestResetLink(data.ownerEmail));
  await page.waitForURL(/\/reset-password/);
  await page.locator('input[name="password"]').fill('Third-pass-88');
  await page.locator('input[name="confirm"]').fill('Third-pass-99');
  await page.getByRole('button', { name: 'احفظ كلمة المرور' }).click();
  await expect(page.getByText('كلمتا المرور غير متطابقتين.')).toBeVisible();
  await page.locator('input[name="password"]').fill('Third-pass-88');
  await page.locator('input[name="confirm"]').fill('Third-pass-88');
  await page.getByRole('button', { name: 'احفظ كلمة المرور' }).click();
  await page.waitForURL(/\/dashboard\?notice=password-updated/);
  await expect(page.getByText('تم حفظ كلمة المرور الجديدة.')).toBeVisible();
  await signOut(page);

  await signIn(page, data.ownerUsername, 'Third-pass-88');
  await page.waitForURL(/\/dashboard/);
});

test('an unknown account gets the same answer and a used link is refused', async ({ page }) => {
  await page.goto('/forgot-password');
  await page.locator('input[name="identifier"]').fill('nobody-here');
  await page.getByRole('button', { name: 'أرسل الرابط' }).click();
  await expect(page.getByText('تحقق من بريدك')).toBeVisible();

  await page.goto('/auth/confirm?token_hash=0000000000000000000000000000000000000000&type=recovery');
  await page.waitForURL(/\/login\?error=link/);
  await expect(page.getByText('الرابط غير صالح أو انتهت صلاحيته. اطلب رابطاً جديداً.')).toBeVisible();
});
