import { expect, type Page } from '@playwright/test';
import { test } from './test';
import {
  createRestaurantViaApi,
  expectFitsScreen,
  newPhone,
  setUpMenuViaApi,
  signIn,
  visitorAddress,
} from './support';

// Milestone 6: statistics. A visit from the table QR code ends in a WhatsApp order; another visitor
// only looks. The owner then sees the visits, where they came from, the way from a visit to a
// handed-over order, the most ordered product and the money of confirmed orders.

async function tileValue(page: Page, tile: string) {
  return page.getByTestId(`tile-${tile}-value`);
}

test('visits and confirmed orders show up in the statistics, with where visitors came from', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);

  // 1. a visitor from the table QR code orders for pickup and opens WhatsApp
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': visitorAddress() });
  await page.goto(`/${restaurant.slug}?src=qr-table`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(restaurant.nameAr);
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`)); // the QR's mark is taken off the address
  await page.getByRole('link', { name: 'برغر دبل' }).click();
  await expect(page.getByRole('dialog', { name: 'برغر دبل' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'برغر دبل' })).toBeHidden();
  const fries = page.getByRole('button', { name: 'أضف بطاطا إلى السلة' });
  for (let i = 0; i < 3; i += 1) await fries.click();
  await page.getByTestId('cart-bar').click();
  const checkout = page.getByRole('dialog', { name: 'سلتك' });
  await checkout.getByText('استلام من المطعم').click();
  await checkout.getByLabel('الاسم', { exact: true }).fill('زائر الطاولة');
  await checkout.getByLabel('رقم الهاتف').fill(newPhone().local);
  await checkout.getByTestId('place-order').click();
  await page.waitForURL(new RegExp(`/${restaurant.slug}/order/[0-9a-f]{36}$`));
  await page.context().route(/^https:\/\/wa\.me\//, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>WhatsApp</p>' }));
  const [whatsapp] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('open-whatsapp').click()]);
  await whatsapp.close();

  // 2. another visitor opens the page directly and only looks
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL, locale: 'ar-PS' });
  await other.setExtraHTTPHeaders({ 'x-forwarded-for': visitorAddress() });
  const look = await other.newPage();
  await look.goto(`/${restaurant.slug}`);
  await expect(look.getByRole('heading', { level: 1 })).toHaveText(restaurant.nameAr);
  await look.waitForTimeout(1500); // the page sends its visit a second after the last event
  await other.close();

  // 3. the owner accepts the order, then reads today's statistics
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': visitorAddress() }); // the owner, elsewhere
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}/orders`);
  await page.getByRole('button', { name: 'قبول الطلب' }).click();
  await expect(page.locator('[data-column="kitchen"] [data-testid="order-card"]')).toHaveCount(1);

  await page.getByRole('link', { name: 'الإحصاءات', exact: true }).click();
  await page.getByRole('link', { name: 'اليوم', exact: true }).click();
  await expect(page.getByTestId('period-shown')).toContainText('يوم');
  await expect(async () => {
    await page.reload();
    await expect(await tileValue(page, 'visitors')).toHaveText('2', { timeout: 1000 });
    await expect(await tileValue(page, 'whatsapp')).toHaveText('1', { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(await tileValue(page, 'confirmed')).toHaveText('1');
  await expect(await tileValue(page, 'sales')).toContainText('37.50');
  await expect(await tileValue(page, 'average')).toContainText('37.50');
  await expect(await tileValue(page, 'cancelled')).toHaveText('0');

  const funnel = page.getByTestId('funnel');
  await expect(funnel.locator('[data-row="visitors"] [data-testid="bar-value"]')).toHaveText('2');
  await expect(funnel.locator('[data-row="checkout"] [data-testid="bar-value"]')).toHaveText('1');
  await expect(funnel.locator('[data-row="placed"] [data-testid="bar-value"]')).toHaveText('1');
  await expect(funnel.locator('[data-row="confirmed"]')).toContainText('50%');
  await expect(funnel.locator('[data-row="completed"] [data-testid="bar-value"]')).toHaveText('0');

  const sources = page.getByTestId('sources');
  await expect(sources.locator('[data-row="qr-table"]')).toContainText('QR الطاولات');
  await expect(sources.locator('[data-row="qr-table"] [data-testid="bar-value"]')).toHaveText('1');
  await expect(sources.locator('[data-row="direct"] [data-testid="bar-value"]')).toHaveText('1');

  const products = page.getByTestId('top-products');
  await expect(products.locator('tbody tr')).toHaveCount(1);
  await expect(products.locator('tbody tr').first()).toContainText('بطاطا');
  await expect(products.locator('tbody tr').first()).toContainText('3');
  await expect(page.getByTestId('statuses')).toContainText('مقبول');
  await expectFitsScreen(page);

  // 4. a week: one column per day, each telling its day and value
  await page.getByRole('link', { name: 'آخر 7 أيام' }).click();
  const chart = page.getByTestId('chart-confirmed');
  await expect(chart.getByRole('listitem')).toHaveCount(7);
  await chart.getByRole('listitem').last().focus();
  await expect(chart.getByRole('listitem').last()).toContainText('1');
  await expect(chart.getByRole('listitem').last()).toHaveAttribute('aria-label', /المؤكدة: 1$/);
  await page.getByText('اعرض الجدول').click();
  await expect(page.getByTestId('daily-table').locator('tbody tr')).toHaveCount(7);
  await expectFitsScreen(page);

  // 5. a period that ends before it starts is explained, and a week is shown instead
  await page.goto(`/dashboard/${restaurant.id}/stats?from=2026-12-02&to=2026-11-20`);
  await expect(page.getByText('النهاية بعد البداية، والمدة غير طويلة أكثر من اللازم.')).toBeVisible();
  await expect(page.getByTestId('chart-confirmed').getByRole('listitem')).toHaveCount(7);
});

test('the events address takes only well-formed visits sent by restaurant pages', async ({ request }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  const visit = { restaurant_id: restaurant.id, branch_id: null, visit: 'v-0123456789abcdef', events: [{ event: 'menu_view' }] };
  const send = (body: string, headers: Record<string, string> = {}) =>
    request.post('/api/v1/events', {
      headers: { 'content-type': 'text/plain;charset=UTF-8', 'x-forwarded-for': visitorAddress(), ...headers },
      data: body,
    });

  expect((await send(JSON.stringify(visit))).status()).toBe(204);
  expect((await send(JSON.stringify(visit), { 'content-type': 'application/json' })).status()).toBe(204);
  expect((await send(JSON.stringify(visit), { origin: 'https://elsewhere.example' })).status()).toBe(403);
  expect((await send(JSON.stringify(visit), { 'content-type': 'application/x-www-form-urlencoded' })).status()).toBe(415);
  expect((await send('{not json')).status()).toBe(400);
  expect((await send(JSON.stringify({ ...visit, events: [{ event: 'order_placed' }] }))).status()).toBe(400);
  expect((await send(JSON.stringify({ ...visit, visit: 'short' }))).status()).toBe(400);
  expect((await send(JSON.stringify({ ...visit, events: Array.from({ length: 21 }, () => ({ event: 'menu_view' })) }))).status()).toBe(400);
  expect((await send(JSON.stringify({ ...visit, padding: 'x'.repeat(5000) }))).status()).toBe(413);
});
