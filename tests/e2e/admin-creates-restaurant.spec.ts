import { expect } from '@playwright/test';
import { test } from './test';
import {
  createAdmin,
  createRestaurantThroughUi,
  expectFitsScreen,
  fillNewRestaurant,
  newRestaurantData,
  signIn,
  signInAsAdmin,
  signOut,
} from './support';

// Milestone 3 exit criterion: the admin creates a restaurant and its owner in a complete
// automated test, and the owner can then sign in.

test('the admin creates a restaurant with its owner, who then signs in with the username', async ({ page }) => {
  const admin = await createAdmin();
  await signInAsAdmin(page, admin);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('المطاعم');
  await expectFitsScreen(page);

  const data = newRestaurantData();
  await page.getByTestId('new-restaurant').click();
  await page.waitForURL(/\/admin\/restaurants\/new/);
  await expectFitsScreen(page);
  await fillNewRestaurant(page, data);
  await page.getByRole('button', { name: 'أنشئ المطعم' }).click();

  await page.waitForURL(/\/admin\/restaurants\/[0-9a-f-]{36}\?created=new/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(data.nameAr);
  await expect(page.getByText('تم إنشاء المطعم وحساب صاحبه')).toBeVisible();
  const owner = page.getByTestId('member').first();
  await expect(owner).toContainText(data.ownerName);
  await expect(owner).toContainText(data.ownerEmail);
  await expect(owner).toContainText(data.ownerUsername);
  await expect(owner).toContainText('+970599000111');
  await expect(page.getByText('+970591234567')).toBeVisible();
  // a new restaurant waits for its first payment, so its page is a demonstration
  await expect(page.getByText('بانتظار الدفع').first()).toBeVisible();
  await expect(page.getByText('نموذج تجريبي').first()).toBeVisible();
  await expectFitsScreen(page);

  await page.locator('textarea[name="body"]').fill('وعد بالدفع يوم الأحد');
  await page.getByRole('button', { name: 'أضف الملاحظة' }).click();
  await expect(page.getByTestId('notes')).toContainText('وعد بالدفع يوم الأحد');

  await page.goto(`/admin/restaurants?q=${encodeURIComponent(data.ownerEmail)}`);
  await expect(page.getByTestId('restaurant-list')).toContainText(data.nameAr);

  await signOut(page);

  // usernames work in any letter case
  await signIn(page, data.ownerUsername.toUpperCase(), data.ownerPassword);
  await page.waitForURL(/\/dashboard/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`أهلاً ${data.ownerName}`);
  const memberships = page.getByTestId('memberships');
  await expect(memberships).toContainText(data.nameAr);
  await expect(memberships).toContainText('نموذج تجريبي');
  await expect(memberships).toContainText(data.slug);
  await expectFitsScreen(page);

  // the owner cannot reach the admin area
  await page.goto('/admin/restaurants');
  await page.waitForURL(/\/dashboard$/);
});

test('form mistakes are all shown at once, keep what was typed and create no account', async ({ page }) => {
  const admin = await createAdmin();
  const totp = await signInAsAdmin(page, admin);
  expect(totp).toBeTruthy();

  const first = newRestaurantData();
  await createRestaurantThroughUi(page, first);

  const second = newRestaurantData();
  await page.goto('/admin/restaurants/new');
  await fillNewRestaurant(page, { ...second, slug: 'admin', whatsapp: '0591234567' });
  await page.getByRole('button', { name: 'أنشئ المطعم' }).click();
  await expect(page.getByText('هذا الرابط محجوز لصفحات المنصة. اختر رابطاً آخر.')).toBeVisible();
  await expect(page.getByText('أدخل الرقم بالصيغة الدولية، مثل').first()).toBeVisible();
  await expect(page.locator('input[name="name_ar"]')).toHaveValue(second.nameAr);
  await expect(page.locator('input[name="owner_email"]')).toHaveValue(second.ownerEmail);

  // a link already in use is caught by the database before any account exists
  await page.locator('input[name="slug"]').fill(first.slug);
  await page.locator('input[name="whatsapp_e164"]').fill('+972521234567');
  await page.locator('input[name="owner_password"]').fill(second.ownerPassword);
  await page.getByRole('button', { name: 'أنشئ المطعم' }).click();
  await expect(page.getByText('هذا الرابط مستخدم لمطعم آخر.')).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/restaurants\/new/);

  await signOut(page);
  await signIn(page, second.ownerEmail, second.ownerPassword);
  await expect(page.getByText('اسم المستخدم أو البريد أو كلمة المرور غير صحيحة.')).toBeVisible();
});
