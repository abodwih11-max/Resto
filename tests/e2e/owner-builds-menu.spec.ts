import { expect, type Page } from '@playwright/test';
import { test } from './test';
import sharp from 'sharp';
import { createRestaurantViaApi, expectFitsScreen, publicMediaUrl, signIn, storefront } from './support';

// Milestone 4's exit criterion: "a complete menu is built from a phone, without a computer".
// The phone project runs it on a Pixel 7 screen; the desktop project runs the same journey.

async function photo(width: number, height: number, format: 'jpeg' | 'png') {
  // noise makes a realistic, large phone photo (the browser shrinks it before uploading)
  const image = sharp({ create: { width, height, channels: 3, background: '#c2410c', noise: { type: 'gaussian', mean: 120, sigma: 40 } } });
  return format === 'png' ? image.png().toBuffer() : image.jpeg({ quality: 92 }).toBuffer();
}

async function fitsAndSettled(page: Page) {
  await page.waitForLoadState('networkidle');
  await expectFitsScreen(page);
}

test('the owner builds a complete menu from the phone, and visitors get all of it', async ({ page }) => {
  test.setTimeout(180_000);
  const restaurant = await createRestaurantViaApi();
  const base = `/dashboard/${restaurant.id}`;

  // 1. sign in with the username and open the restaurant
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.getByTestId('manage-restaurant').click();
  await page.waitForURL(new RegExp(`${base}$`));
  await expect(page.getByText('0 من 6 مكتملة')).toBeVisible();
  await fitsAndSettled(page);

  // 2. an add-on group: one required sauce
  await page.getByRole('link', { name: 'الإضافات', exact: true }).click();
  await page.getByRole('link', { name: 'مجموعة جديدة' }).click();
  await page.waitForURL(`**${base}/addons/new`);
  await page.locator('input[name="name_ar"]').fill('الصوص');
  await page.locator('input[name="name_en"]').fill('Sauce');
  await page.locator('input[name="required"]').check();
  await page.locator('input[name="max_select"]').fill('1');
  await page.locator('input[name="option-0-name_ar"]').fill('ثوم');
  await page.locator('input[name="option-1-name_ar"]').fill('حار');
  await page.locator('input[name="option-1-price"]').fill('2');
  await fitsAndSettled(page);
  await page.getByRole('button', { name: 'حفظ المجموعة' }).click();
  await page.waitForURL(/\/addons\?notice=group-saved/);
  await expect(page.getByTestId('addon-group')).toContainText('إجباري: خيار واحد');

  // 3. a section
  await page.getByRole('link', { name: 'المنيو', exact: true }).click();
  await page.getByRole('link', { name: 'قسم جديد' }).click();
  await page.locator('input[name="name_ar"]').fill('سندويشات');
  await page.locator('input[name="name_en"]').fill('Sandwiches');
  await page.getByRole('button', { name: 'حفظ القسم' }).click();
  await page.waitForURL(/\/menu\?notice=category-saved/);
  await expect(page.getByTestId('menu-category')).toContainText('سندويشات');

  // 4. a product with two sizes (one price typed with Arabic digits), the sauce and the "new" badge
  await page.getByTestId('add-product-0').click();
  await page.waitForURL(/\/menu\/products\/new\?category=/);
  await page.locator('input[name="name_ar"]').fill('شاورما');
  await page.locator('input[name="name_en"]').fill('Shawarma');
  await page.locator('textarea[name="description_ar"]').fill('خبز صاج، ثوم، مخلل');
  await page.getByLabel('أحجام بأسعار مختلفة').check();
  await page.locator('input[name="variant-0-name_ar"]').fill('عادي');
  await page.locator('input[name="variant-0-price"]').fill('25');
  await page.locator('input[name="variant-1-name_ar"]').fill('كبير');
  await page.locator('input[name="variant-1-price"]').fill('٣٢');
  await page.locator('input[name="addon_group_ids"]').first().check();
  await page.locator('input[name="is_new"]').check();
  await fitsAndSettled(page);
  await page.getByRole('button', { name: 'حفظ المنتج' }).click();
  await page.waitForURL(/\/menu\/products\/[0-9a-f-]{36}\?notice=product-created/);
  await expect(page.getByText('تم إنشاء المنتج. أضف صورته الآن.')).toBeVisible();

  // 5. its photo, straight from the phone's camera roll (large: the browser shrinks it first)
  await page.locator('#product-photo').setInputFiles({ name: 'shawarma.jpg', mimeType: 'image/jpeg', buffer: await photo(2400, 1800, 'jpeg') });
  await expect(page.getByTestId('product-photos').locator('img')).toHaveCount(1, { timeout: 30_000 });
  await fitsAndSettled(page);

  // 6. a second product with one price
  await page.getByRole('link', { name: 'المنيو', exact: true }).click();
  await page.getByTestId('add-product-0').click();
  await page.locator('input[name="name_ar"]').fill('فلافل');
  await page.locator('input[name="price"]').fill('10');
  await page.getByRole('button', { name: 'حفظ المنتج' }).click();
  await page.waitForURL(/\/menu\/products\/[0-9a-f-]{36}\?notice=product-created/);

  // 7. one tap to mark it sold out, one to move it first
  await page.getByRole('link', { name: 'المنيو', exact: true }).click();
  await page.waitForURL(new RegExp(`${base}/menu$`));
  const falafel = page.getByTestId('menu-product').filter({ hasText: 'فلافل' });
  await falafel.getByRole('button', { name: 'علّمه نفد' }).click();
  await expect(falafel.getByRole('button', { name: 'أعده متوفراً' })).toBeVisible();
  await expect(falafel.getByText('نفد', { exact: true })).toBeVisible();
  await falafel.getByRole('button', { name: 'انقل المنتج للأعلى' }).click();
  await expect(page.getByTestId('menu-product').first()).toContainText('فلافل');
  await fitsAndSettled(page);

  // 8. branding: logo, template, main colour
  await page.getByRole('link', { name: 'الهوية', exact: true }).click();
  await page.locator('#logo-file').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: await photo(900, 900, 'png') });
  await expect(page.getByTestId('logo-image')).toBeVisible({ timeout: 30_000 });
  await page.locator('input[name="template"][value="fast_food"]').check();
  await page.locator('#color_primary').fill('#b91c1c');
  await fitsAndSettled(page);
  await page.getByRole('button', { name: 'حفظ الهوية' }).click();
  await page.waitForURL(/\/branding\?notice=branding-saved/);

  // 9. hours: every day 10:00-23:00, Friday a night shift until 02:00, Saturday closed
  await page.getByRole('link', { name: 'ساعات العمل', exact: true }).click();
  await page.locator('#day-0-mode').selectOption('open');
  await page.getByTestId('day-0').getByRole('button', { name: 'انسخ لكل الأيام' }).click();
  await page.locator('#day-6-mode').selectOption('closed');
  await page.locator('input[name="day-5-shift-0-opens"]').fill('18:00');
  await page.locator('input[name="day-5-shift-0-closes"]').fill('02:00');
  await expect(page.getByTestId('day-5')).toContainText('تنتهي بعد منتصف الليل');
  await fitsAndSettled(page);
  await page.getByRole('button', { name: 'حفظ الساعات' }).click();
  await page.waitForURL(/\/hours\?.*notice=hours-saved/);

  // pausing orders when it gets busy, and taking them again
  await page.getByTestId('pause-buttons').getByRole('button', { name: '15 دقيقة' }).click();
  await expect(page.getByTestId('branch-status')).toContainText('الطلبات متوقفة حتى');
  await page.getByRole('button', { name: 'استأنف الطلبات' }).click();
  await expect(page.getByTestId('branch-status')).not.toContainText('الطلبات متوقفة حتى');

  // 10. a delivery area
  await page.getByRole('link', { name: 'التوصيل', exact: true }).click();
  await page.getByRole('link', { name: 'منطقة جديدة' }).click();
  await page.locator('input[name="name_ar"]').fill('وسط البلد');
  await page.locator('input[name="fee"]').fill('10');
  await page.locator('input[name="min_order"]').fill('50');
  await fitsAndSettled(page);
  await page.getByRole('button', { name: 'حفظ المنطقة' }).click();
  await page.waitForURL(/\/delivery\?.*notice=zone-saved/);
  await expect(page.getByTestId('zone')).toContainText('وسط البلد');

  // 11. every step of the checklist is done
  await page.getByRole('link', { name: 'الرئيسية', exact: true }).click();
  await expect(page.getByText('6 من 6 مكتملة')).toBeVisible();

  // 12. visitors get the whole menu (the page itself arrives in milestone 5)
  const data = await storefront(restaurant.slug);
  expect(data.mode).toBe('demo');
  expect(data.categories).toHaveLength(1);
  const [section] = data.categories;
  expect(section!.name).toEqual({ ar: 'سندويشات', en: 'Sandwiches' });
  expect(section!.products.map((p) => p.name.ar)).toEqual(['فلافل', 'شاورما']);
  const [falafelItem, shawarma] = section!.products;
  expect(falafelItem).toMatchObject({ base_price: 10, is_available: false });
  expect(shawarma).toMatchObject({ base_price: null, is_new: true, is_available: true });
  expect(shawarma!.variants.map((v) => [v.name.ar, Number(v.price), v.is_default])).toEqual([
    ['عادي', 25, true],
    ['كبير', 32, false],
  ]);
  expect(shawarma!.addon_groups).toHaveLength(1);
  expect(shawarma!.addon_groups[0]).toMatchObject({ name: { ar: 'الصوص', en: 'Sauce' }, min_select: 1, max_select: 1 });
  expect(shawarma!.addon_groups[0]!.addons.map((a) => [a.name.ar, Number(a.price)])).toEqual([
    ['ثوم', 0],
    ['حار', 2],
  ]);
  expect(shawarma!.images).toHaveLength(1);
  const stored = await fetch(publicMediaUrl(shawarma!.images[0]!.path));
  expect(stored.status).toBe(200);
  expect(stored.headers.get('content-type')).toBe('image/webp');
  const pixels = await sharp(Buffer.from(await stored.arrayBuffer())).metadata();
  expect(Math.max(pixels.width ?? 0, pixels.height ?? 0)).toBeLessThanOrEqual(1200);

  expect(data.branding).toMatchObject({ template: 'fast_food', colors: { primary: '#b91c1c' } });
  expect(data.branding?.logo_path).toMatch(new RegExp(`^${restaurant.id}/branding/`));
  const [branch] = data.branches;
  expect(branch!.hours).toHaveLength(6);
  expect(branch!.hours.find((h) => h.day === 5)).toMatchObject({ opens: '18:00:00', closes: '02:00:00' });
  expect(branch!.hours.some((h) => h.day === 6)).toBe(false);
  expect(branch!.zones.map((z) => [z.name.ar, Number(z.fee), Number(z.min_order)])).toEqual([['وسط البلد', 10, 50]]);
});
