import { expect, type Page } from '@playwright/test';
import { test } from './test';
import sharp from 'sharp';
import { addPhotosViaApi, createRestaurantViaApi, expectFitsScreen, setUpMenuViaApi, signIn, uniqueId } from './support';

// The restaurant page beyond ordering: its languages, links to sections and products, what search
// engines and WhatsApp previews see, and changes from the dashboard showing at once.

const site = () => process.env.NEXT_PUBLIC_SITE_URL ?? `http://127.0.0.1:${process.env.E2E_PORT ?? 3100}`;

async function savedLanguage(page: Page, restaurantId: string) {
  return page.evaluate((id) => window.localStorage.getItem(`resto:lang:${id}`), restaurantId);
}

test('the page speaks the restaurant languages and remembers the visitor choice', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);

  // one address per page: naming the main language leads to the short address
  await page.goto(`/${restaurant.slug}/ar`);
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`));
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}/en$`));
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(restaurant.nameEn);
  await expect(page.getByTestId('branch-status')).toHaveText('Open now');
  await expect(page.getByRole('button', { name: 'Add Fries to cart' })).toBeVisible();
  await expectFitsScreen(page);
  expect(await savedLanguage(page, restaurant.id)).toBe('en');

  // the next visit to the main address opens in English
  await page.goto(`/${restaurant.slug}/burgers`);
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}/en/burgers$`));
  await expect(page.getByRole('heading', { level: 2, name: 'Burgers' })).toBeVisible();

  await page.getByRole('link', { name: 'العربية' }).click();
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}/burgers$`));
  expect(await savedLanguage(page, restaurant.id)).toBe('ar');
  await page.goto(`/${restaurant.slug}`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

  // a language the restaurant does not offer
  const hebrew = await page.goto(`/${restaurant.slug}/he`);
  expect(hebrew?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('הדף הזה לא קיים');
});

test('sections and products have their own links', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);

  // a shared product link opens the product over the menu
  await page.goto(`/${restaurant.slug}/burgers/double-burger`);
  const sheet = page.getByRole('dialog', { name: 'برغر دبل' });
  await expect(sheet).toBeVisible();
  await expect(page).toHaveTitle(`برغر دبل | ${restaurant.nameAr}`);
  await sheet.getByRole('button', { name: 'إغلاق' }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`));

  // the phone's back button closes a product opened from the menu
  await page.getByRole('link', { name: 'بطاطا' }).click();
  await expect(page.getByRole('dialog', { name: 'بطاطا' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}/burgers/fries$`));
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'بطاطا' })).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`));

  // a section link opens the menu at that section, with its own title
  await page.goto(`/${restaurant.slug}/drinks`);
  await expect(page).toHaveTitle(`مشروبات | ${restaurant.nameAr}`);
  await expect(page.getByRole('heading', { level: 2, name: 'مشروبات' })).toBeInViewport();
  await page.getByRole('navigation', { name: 'أقسام المنيو' }).getByRole('link', { name: 'برغر' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'برغر' })).toBeInViewport();

  // an old link of a product that changed section still works
  await page.goto(`/${restaurant.slug}/drinks/double-burger`);
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}/burgers/double-burger$`));

  for (const missing of [`/${restaurant.slug}/desserts`, `/${restaurant.slug}/burgers/pizza`, `/no-such-place-${uniqueId()}`]) {
    const response = await page.goto(missing);
    expect(response?.status(), missing).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('هذه الصفحة غير موجودة');
  }
});

test('search engines and link previews see the restaurant, not the platform', async ({ request }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  const menu = await setUpMenuViaApi(restaurant);
  const photos = await addPhotosViaApi(restaurant, menu);
  const base = `${site()}/${restaurant.slug}`;
  const version = (path: string) => path.split('/').pop()!.replace(/\.webp$/, '');

  const html = await (await request.get(`/${restaurant.slug}`)).text();
  expect(html).toContain(`<title>${restaurant.nameAr}</title>`);
  expect(html).toContain(`<link rel="canonical" href="${base}"/>`);
  expect(html).toMatch(new RegExp(`<link rel="alternate" hrefLang="en" href="${base}/en"/>`, 'i'));
  expect(html).toMatch(new RegExp(`<link rel="alternate" hrefLang="x-default" href="${base}"/>`, 'i'));
  expect(html).toContain(`<meta property="og:image" content="${base}/share.jpg?v=${version(photos.cover)}"/>`);
  expect(html).toContain(`<meta property="og:site_name" content="${restaurant.nameAr}"/>`);
  expect(html).not.toContain('noindex');
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)![1]!);
  expect(ld).toMatchObject({ '@type': 'Restaurant', name: restaurant.nameAr, url: base, telephone: '+970591234567' });
  expect(ld.hasMenu.hasMenuSection.map((s: { name: string }) => s.name)).toEqual(['برغر', 'مشروبات']);
  expect(ld.hasMenu.hasMenuSection[0].hasMenuItem[0].offers).toMatchObject({ price: '32.00', priceCurrency: 'ILS' });

  const product = await (await request.get(`/${restaurant.slug}/burgers/double-burger`)).text();
  expect(product).toContain(`<title>برغر دبل | ${restaurant.nameAr}</title>`);
  expect(product).toContain(`<meta property="og:image" content="${base}/share.jpg?product=double-burger&amp;v=${version(photos.photo)}"/>`);

  // the share pictures are JPEG at the size previews use; the icon is the logo
  for (const path of [`/${restaurant.slug}/share.jpg?v=${version(photos.cover)}`, `/${restaurant.slug}/share.jpg?product=double-burger&v=${version(photos.photo)}`]) {
    const image = await request.get(path);
    expect(image.status(), path).toBe(200);
    expect(image.headers()['content-type']).toBe('image/jpeg');
    expect(image.headers()['cache-control']).toContain('s-maxage');
    expect(await sharp(await image.body()).metadata()).toMatchObject({ format: 'jpeg', width: 1200, height: 630 });
  }
  const icon = await request.get(`/${restaurant.slug}/app-icon.png?size=180&v=${version(photos.logo)}`);
  expect(await sharp(await icon.body()).metadata()).toMatchObject({ format: 'png', width: 180, height: 180 });

  const sitemap = await request.get(`/${restaurant.slug}/sitemap.xml`);
  expect(sitemap.headers()['content-type']).toContain('application/xml');
  const xml = await sitemap.text();
  expect(xml).toContain(`<loc>${base}</loc>`);
  expect(xml).toContain(`<loc>${base}/en/burgers/double-burger</loc>`);
  expect(xml).toContain(`hreflang="ar" href="${base}/drinks"`);

  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /admin/');
  expect(robots).toContain('Disallow: /r/');
  expect(robots).not.toMatch(/Disallow: \/$/m);

  // the order page is never indexed and never cached
  expect((await request.get(`/${restaurant.slug}/order/${'0'.repeat(36)}`)).status()).toBe(404);
});

test('a change in the dashboard shows on the restaurant page at once', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);

  // the first visit builds the page, the second one is served from the cache
  await page.goto(`/${restaurant.slug}`);
  const cached = await page.goto(`/${restaurant.slug}`);
  expect(cached?.headers()['x-nextjs-cache']).toBe('HIT');
  await expect(page.locator('[data-product="fries"]')).not.toContainText('نفد');

  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}/menu`);
  await page.getByRole('listitem').filter({ hasText: 'بطاطا' }).getByRole('button', { name: 'علّمه نفد' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'بطاطا' }).getByRole('button', { name: 'أعده متوفراً' })).toBeVisible();

  await page.goto(`/${restaurant.slug}`);
  await expect(page.locator('[data-product="fries"]')).toContainText('نفد');
  await expect(page.getByRole('button', { name: 'أضف بطاطا إلى السلة' })).toHaveCount(0);

  // the search title the owner writes replaces the automatic one
  await page.goto(`/dashboard/${restaurant.id}/settings`);
  await page.locator('input[name="seo_title_ar"]').fill('أطيب فلافل في رام الله');
  await page.getByRole('button', { name: 'حفظ بيانات المطعم' }).click();
  await page.waitForURL(/notice=profile-saved/);
  await expect(page.locator('input[name="seo_title_ar"]')).toHaveValue('أطيب فلافل في رام الله');
  await page.goto(`/${restaurant.slug}`);
  await expect(page).toHaveTitle('أطيب فلافل في رام الله');
});
