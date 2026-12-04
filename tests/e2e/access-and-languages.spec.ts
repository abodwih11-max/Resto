import { expect } from '@playwright/test';
import { test } from './test';
import { createAdmin, signIn, signInAsAdmin, signOut } from './support';

test('private pages need a sign-in and the interface follows the chosen language', async ({ page }) => {
  await page.goto('/admin/restaurants');
  await page.waitForURL(/\/login\?next=%2Fadmin%2Frestaurants/);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', 'ar');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('تسجيل الدخول');

  await page.locator('#locale-switcher').selectOption('en');
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');

  await page.locator('#locale-switcher').selectOption('he');
  await expect(html).toHaveAttribute('lang', 'he');
  await expect(html).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('התחברות');

  await signIn(page, 'nobody', 'Wrong-password-1', { open: false });
  await expect(page.getByText('שם המשתמש, הדוא״ל או הסיסמה שגויים.')).toBeVisible();
  await expect(page.locator('input[name="identifier"]')).toHaveValue('nobody');
});

test('password guessing on one account is stopped', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one run is enough; the counter is per account, not per device');
  const account = `guess_${Date.now().toString(36)}`;
  await page.goto('/login');
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    await signIn(page, account, `Wrong-password-${attempt}`, { open: false });
    await expect(page.getByText('اسم المستخدم أو البريد أو كلمة المرور غير صحيحة.')).toBeVisible();
  }
  await signIn(page, account, 'Wrong-password-11', { open: false });
  await expect(page.getByText('محاولات كثيرة خلال وقت قصير. انتظر بضع دقائق ثم حاول مجدداً.')).toBeVisible();
});

test('a sign-in link cannot send people to another website', async ({ page }) => {
  await page.goto('/login?next=https%3A%2F%2Fevil.example%2F');
  await expect(page.locator('input[name="next"]')).toHaveValue('');
  await page.goto('/login?next=%2F%2Fevil.example');
  await expect(page.locator('input[name="next"]')).toHaveValue('');
});

test('an admin needs the second factor again on every new sign-in', async ({ page }) => {
  const admin = await createAdmin();
  const secret = await signInAsAdmin(page, admin);
  await signOut(page);

  await signIn(page, admin.email, admin.password);
  await page.waitForURL(/\/mfa/);
  // without the code the admin area stays closed
  await page.goto('/admin/restaurants');
  await page.waitForURL(/\/mfa\?next=%2Fadmin%2Frestaurants/);
  await page.locator('input[name="code"]').fill('000000');
  await page.getByRole('button', { name: 'تأكيد' }).click();
  await expect(page.getByText('الرمز غير صحيح أو انتهت صلاحيته.', { exact: false })).toBeVisible();
  await signOut(page);

  await signInAsAdmin(page, admin, secret);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('المطاعم');
});
