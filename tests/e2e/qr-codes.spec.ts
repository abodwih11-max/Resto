import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { test } from './test';
import sharp from 'sharp';
import { createRestaurantViaApi, expectFitsScreen, setUpMenuViaApi, signIn, visitorAddress } from './support';

// Milestone 6: QR codes for tables, posters and flyers. Each one opens the restaurant's page with
// its place in the address (?src=...), which the page counts and then takes off.

test('the owner gets a QR code per place, as a printable card and a PNG', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}`);
  await page.getByRole('link', { name: 'رمز QR للطاولات والملصقات' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'رمز QR' })).toBeVisible();

  await expect(page.getByTestId('qr-target')).toHaveText(new RegExp(`/${restaurant.slug}\\?src=qr-table$`));
  const card = page.getByTestId('qr-card');
  await expect(card).toContainText(restaurant.nameAr);
  await expect(card).toContainText('امسح الرمز لترى المنيو وتطلب');
  await expect(card).toContainText('Scan to see the menu and order'); // the page's second language
  await expect(card.getByTestId('qr-image')).toHaveAttribute('src', /^data:image\/svg\+xml/);
  await expectFitsScreen(page);

  await page.getByTestId('qr-sources').getByRole('link', { name: 'الملصقات والواجهة' }).click();
  await expect(page.getByTestId('qr-target')).toHaveText(new RegExp(`/${restaurant.slug}\\?src=qr-poster$`));

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('qr-download').click()]);
  expect(download.suggestedFilename()).toBe(`qr-${restaurant.slug}-qr-poster.png`);
  const png = readFileSync((await download.path())!);
  const meta = await sharp(png).metadata();
  expect(meta.format).toBe('png');
  expect(meta.width).toBe(1024);

  // printing shows the card alone
  await page.emulateMedia({ media: 'print' });
  await expect(card).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'رمز QR' })).toBeHidden();
  await expect(page.getByTestId('qr-download')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });

  // the code's address opens the page, which counts the place and takes it off the address
  const target = (await page.getByTestId('qr-target').textContent())!.trim();
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': visitorAddress() });
  await page.goto(target);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(restaurant.nameAr);
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`));
});
