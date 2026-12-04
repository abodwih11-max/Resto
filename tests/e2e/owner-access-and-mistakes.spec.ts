import { expect } from '@playwright/test';
import { test } from './test';
import { createRestaurantViaApi, expectFitsScreen, signIn } from './support';

test('a restaurant dashboard is closed to everyone but its own team', async ({ page }) => {
  const [mine, theirs] = await Promise.all([createRestaurantViaApi(), createRestaurantViaApi()]);
  await signIn(page, mine.ownerUsername, mine.ownerPassword);
  await page.waitForURL(/\/dashboard$/);

  for (const path of [`/dashboard/${theirs.id}`, `/dashboard/${theirs.id}/menu`, `/dashboard/${theirs.id}/hours`, '/dashboard/not-a-restaurant/menu']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'الصفحة غير موجودة' })).toBeVisible();
  }

  // and its own dashboard opens
  await page.goto(`/dashboard/${mine.id}/menu`);
  await expect(page.getByRole('heading', { level: 1, name: 'المنيو' })).toBeVisible();
});

test('form mistakes are explained on their fields and nothing half-done is saved', async ({ page }) => {
  const restaurant = await createRestaurantViaApi();
  const base = `/dashboard/${restaurant.id}`;
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);

  // a section needs a name in the restaurant's main language (Arabic here)
  await page.goto(`${base}/menu/categories/new`);
  await page.locator('input[name="name_en"]').fill('Starters');
  await page.getByRole('button', { name: 'حفظ القسم' }).click();
  await expect(page.getByText('اكتب هذا النص باللغة الأساسية لمطعمك على الأقل.')).toBeVisible();
  await expect(page.locator('input[name="name_en"]')).toHaveValue('Starters');
  await page.locator('input[name="name_ar"]').fill('مقبلات');
  await page.getByRole('button', { name: 'حفظ القسم' }).click();
  await page.waitForURL(/\/menu\?notice=category-saved/);

  // a product without a name and with a price that is not a price: both problems at once
  await page.getByTestId('add-product-0').click();
  await page.locator('input[name="price"]').fill('خمسة');
  await page.getByRole('button', { name: 'حفظ المنتج' }).click();
  await expect(page.getByText('راجع الحقول المعلَّمة بالأحمر ثم احفظ مجدداً.')).toBeVisible();
  await expect(page.getByText('اكتب هذا النص باللغة الأساسية لمطعمك على الأقل.')).toBeVisible();
  await expect(page.getByText('اكتب سعراً صحيحاً، مثل 25 أو 12.5.')).toBeVisible();
  await expect(page).toHaveURL(/\/menu\/products\/new/);
  await expectFitsScreen(page);
  await page.locator('input[name="name_ar"]').fill('حمص');
  await page.locator('input[name="price"]').fill('12.5');
  await page.getByRole('button', { name: 'حفظ المنتج' }).click();
  await page.waitForURL(/\/menu\/products\/[0-9a-f-]{36}\?notice=product-created/);

  // a section that still has products is not deleted
  await page.goto(`${base}/menu`);
  await page.getByRole('link', { name: 'تعديل القسم مقبلات' }).click();
  await page.getByRole('button', { name: 'حذف القسم' }).click();
  await page.getByRole('button', { name: 'نعم، احذف' }).click();
  await expect(page.getByText('في هذا القسم منتجات. انقلها إلى قسم آخر أو احذفها أولاً.')).toBeVisible();

  // a WhatsApp number must be international (we never guess +970 or +972)
  await page.goto(`${base}/settings`);
  await page.locator('input[name="whatsapp_e164"]').fill('0591234567');
  await page.getByRole('button', { name: 'حفظ إعدادات الفرع' }).click();
  await expect(page.getByText('أدخل الرقم بالصيغة الدولية', { exact: false })).toBeVisible();
  await page.locator('input[name="whatsapp_e164"]').fill('+970 59-765-4321');
  await page.getByRole('button', { name: 'حفظ إعدادات الفرع' }).click();
  await page.waitForURL(/\/settings\?.*notice=branch-saved/);
  await expect(page.locator('input[name="whatsapp_e164"]')).toHaveValue('+970597654321');
  await expectFitsScreen(page);

  // overlapping shifts are refused, with the day named
  await page.goto(`${base}/hours`);
  await page.locator('#day-1-mode').selectOption('open');
  await page.getByTestId('day-1').getByRole('button', { name: '+ فترة ثانية' }).click();
  await page.locator('input[name="day-1-shift-1-opens"]').fill('22:00');
  await page.locator('input[name="day-1-shift-1-closes"]').fill('23:30');
  await page.getByRole('button', { name: 'حفظ الساعات' }).click();
  await expect(page.getByTestId('day-1')).toContainText('هذه الفترة تتداخل مع فترة أخرى');
});
