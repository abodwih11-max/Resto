import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './test';
import { asOwner, createRestaurantViaApi, expectFitsScreen, savedOrder, setUpMenuViaApi } from './support';

// Milestone 5 exit criterion: a complete order from a phone screen in the fewest steps, from the
// restaurant's page to the ready-made WhatsApp message.
//
// Every journey orders from its own address and phone number: place_order accepts 10 orders per
// address in 10 minutes and 3 open orders per phone, and the server counts attempts too.

async function asNewVisitor(page: Page) {
  const part = () => Math.floor(Math.random() * 250) + 1;
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': `10.${part()}.${part()}.${part()}` });
}

function newPhone() {
  const rest = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  return { local: `05${rest}`, e164: `+9705${rest}` };
}

const tokenOf = (page: Page) => page.url().split('/').pop()!;

test('a customer orders from the phone in a few taps and hands the order to WhatsApp', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);
  await asNewVisitor(page);
  const phone = newPhone();
  let taps = 0;
  const tap = async (target: Locator) => {
    taps += 1;
    await target.click();
  };

  await page.goto(`/${restaurant.slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(restaurant.nameAr);
  await expect(page.getByTestId('branch-status')).toHaveText('مفتوح الآن');
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expectFitsScreen(page);

  // a product without choices goes straight to the cart
  await tap(page.getByRole('button', { name: 'أضف بطاطا إلى السلة' }));
  await expect(page.getByText('أُضيف بطاطا إلى السلة')).toBeVisible();
  await expect(page.getByTestId('cart-bar')).toContainText('12.50');

  // a product with sizes and options opens over the menu, at its own address
  await tap(page.getByRole('link', { name: 'برغر دبل' }));
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}/burgers/double-burger$`));
  const sheet = page.getByRole('dialog', { name: 'برغر دبل' });
  await expect(sheet).toBeVisible();
  await tap(sheet.getByText('كبير', { exact: true }));
  await tap(sheet.getByTestId('add-to-cart'));
  await expect(sheet.getByRole('alert')).toHaveText('أكمل الاختيار: الصلصة'); // the sauce is required
  await tap(sheet.getByText('ثوم', { exact: true }));
  await tap(sheet.getByText('جبنة', { exact: true }));
  await tap(sheet.getByRole('button', { name: 'زد الكمية' }));
  await expect(sheet.getByTestId('add-to-cart')).toContainText('87'); // 2 × (38.50 + 5)
  await tap(sheet.getByTestId('add-to-cart'));
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`));

  await tap(page.getByTestId('cart-bar'));
  const checkout = page.getByRole('dialog', { name: 'سلتك' });
  await expect(checkout.getByTestId('cart-line')).toHaveCount(2);
  taps += 1;
  await checkout.getByLabel('منطقة التوصيل').selectOption({ index: 1 }); // Al-Bireh: 10, minimum 50
  await expect(checkout.getByTestId('checkout-total')).toContainText('109.50');
  await checkout.getByLabel('العنوان بالتفصيل').fill('البيرة، شارع القدس، بناية النور');
  await checkout.getByLabel('الاسم', { exact: true }).fill('أحمد علي');
  await checkout.getByLabel('رقم الهاتف').fill(phone.local);
  await expectFitsScreen(page);
  await tap(checkout.getByTestId('place-order'));

  await page.waitForURL(new RegExp(`/${restaurant.slug}/order/[0-9a-f]{36}$`));
  await expect(page.getByTestId('order-title')).toHaveText('طلبك رقم 1001 جاهز في واتساب');
  const whatsapp = page.getByTestId('open-whatsapp');
  await expect(whatsapp).toHaveAttribute('target', '_blank');
  const href = (await whatsapp.getAttribute('href')) ?? '';
  expect(href.startsWith('https://wa.me/970591234567?text=')).toBe(true);
  const message = decodeURIComponent(href.split('?text=')[1] ?? '');
  expect(message).toContain('رقم الطلب: 1001');
  expect(message).toContain('اسم الزبون: أحمد علي');
  expect(message).toContain(`رقم الهاتف: ${phone.local}`);
  expect(message).toContain('العنوان: البيرة، شارع القدس، بناية النور');
  expect(message).toContain('برغر دبل (كبير) × 2');
  expect(message).toContain('إضافات: ثوم، جبنة');
  expect(message).toMatch(/الإجمالي: .*109\.50/);
  expect(message.split('\n').filter(Boolean).every((line) => line.startsWith('‏'))).toBe(true);
  taps += 1; // the customer opens WhatsApp, where they tap "Send"
  await expect(page.getByTestId('order-details')).toContainText('بانتظار تأكيد المطعم');
  await expectFitsScreen(page);

  const order = await savedOrder(tokenOf(page));
  expect(order).toMatchObject({
    order_no: 1001,
    status: 'new',
    is_demo: false,
    type: 'delivery',
    customer_name: 'أحمد علي',
    customer_phone: phone.e164,
    address: 'البيرة، شارع القدس، بناية النور',
    payment_method: 'cash_on_delivery',
    locale: 'ar',
    subtotal: 99.5,
    delivery_fee: 10,
    total: 109.5,
  });
  expect(order?.ip_hash).toMatch(/^[0-9a-f]{32}$/);
  // two products, one with a size, a required sauce, an extra and a quantity of two
  expect(taps).toBeLessThanOrEqual(12);
});

test('a returning customer orders again with three taps', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  await setUpMenuViaApi(restaurant);
  await asNewVisitor(page);
  const phone = newPhone();
  const fries = page.getByRole('button', { name: 'أضف بطاطا إلى السلة' });

  await page.goto(`/${restaurant.slug}`);
  for (let i = 0; i < 3; i += 1) await fries.click(); // 37.50, above the minimum of 30
  await expect(page.getByTestId('cart-bar')).toContainText('37.50');
  await page.getByTestId('cart-bar').click();
  const checkout = page.getByRole('dialog', { name: 'سلتك' });
  await checkout.getByText('استلام من المطعم').click();
  await expect(checkout.getByLabel('منطقة التوصيل')).toHaveCount(0);
  await expect(checkout.getByTestId('checkout-summary')).not.toContainText('رسوم التوصيل');
  await checkout.getByLabel('الاسم', { exact: true }).fill('Dana');
  await checkout.getByLabel('رقم الهاتف').fill(phone.local);
  await expect(checkout.getByLabel('احفظ بياناتي على هذا الجهاز للطلب القادم')).toBeChecked();
  await checkout.getByTestId('place-order').click();
  await expect(page.getByTestId('order-title')).toHaveText('طلبك رقم 1001 جاهز في واتساب');
  const first = decodeURIComponent((await page.getByTestId('open-whatsapp').getAttribute('href')) ?? '');
  expect(first).toContain('نوع الطلب: استلام من المطعم');
  expect(first).not.toContain('العنوان');
  expect(first).toContain('طريقة الدفع: نقداً عند الاستلام');

  // next time: the cart is empty, the details are remembered
  await page.getByRole('link', { name: 'العودة إلى المنيو' }).click();
  await expect(page.getByTestId('cart-bar')).toHaveCount(0);
  await page.getByRole('link', { name: 'برغر دبل' }).click();
  const sheet = page.getByRole('dialog', { name: 'برغر دبل' });
  await sheet.getByText('حار', { exact: true }).click();
  await sheet.getByTestId('add-to-cart').click();
  await page.getByTestId('cart-bar').click();
  await expect(checkout.getByLabel('الاسم', { exact: true })).toHaveValue('Dana');
  await expect(checkout.getByLabel('رقم الهاتف')).toHaveValue(phone.local);
  await checkout.getByTestId('place-order').click();
  await expect(page.getByTestId('order-title')).toHaveText('طلبك رقم 1002 جاهز في واتساب');
  expect(await savedOrder(tokenOf(page))).toMatchObject({ type: 'pickup', customer_phone: phone.e164, total: 32, payment_method: 'cash_at_pickup' });
});

test('the page explains what stops an order, and the server decides prices and stock', async ({ page }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  const menu = await setUpMenuViaApi(restaurant);
  await asNewVisitor(page);
  const phone = newPhone();

  await page.goto(`/${restaurant.slug}`);
  await page.getByRole('button', { name: 'أضف بطاطا إلى السلة' }).click();
  await page.getByTestId('cart-bar').click();
  const checkout = page.getByRole('dialog', { name: 'سلتك' });
  await checkout.getByText('استلام من المطعم').click();
  // below the branch minimum of 30
  await expect(checkout.getByText(/الحد الأدنى للطلب .*30.*17\.50/)).toBeVisible();
  await expect(checkout.getByTestId('place-order')).toBeDisabled();
  await checkout.getByRole('button', { name: 'زد بطاطا' }).click();
  await checkout.getByRole('button', { name: 'زد بطاطا' }).click();
  await expect(checkout.getByTestId('place-order')).toBeEnabled();

  // fields the customer forgot
  await checkout.getByTestId('place-order').click();
  await expect(checkout.getByText('اكتب اسمك (حرفان على الأقل).')).toBeVisible();
  await expect(checkout.getByText('اكتب رقم هاتف صحيحاً، مثل 0591234567.')).toBeVisible();
  await expect(checkout.getByLabel('الاسم', { exact: true })).toBeFocused();

  // the fries sell out while the customer fills the form: the page may still show them, the
  // database refuses, and the page says which item to remove
  await asOwner(restaurant, 'menu_set_product_flag', {
    p_restaurant: restaurant.id,
    p_product: menu.products.fries,
    p_flag: 'is_available',
    p_value: false,
  });
  await checkout.getByLabel('الاسم', { exact: true }).fill('سامي');
  await checkout.getByLabel('رقم الهاتف').fill(phone.local);
  await checkout.getByTestId('place-order').click();
  await expect(checkout.getByTestId('checkout-error')).toHaveText('بطاطا: لم يعد هذا الصنف متوفراً. احذفه من السلة.');
  await expect(page).toHaveURL(new RegExp(`/${restaurant.slug}$`));
});

test('the order address checks what it receives', async ({ request }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  const menu = await setUpMenuViaApi(restaurant);
  const phone = newPhone();
  const ip = `10.200.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const order = (extra: Record<string, unknown> = {}) => ({
    client_request_id: crypto.randomUUID(),
    restaurant_slug: restaurant.slug,
    branch_id: menu.branchId,
    locale: 'en',
    type: 'delivery',
    zone_id: menu.zones.ramallah,
    customer_name: 'Lina',
    customer_phone: phone.e164,
    address: 'Al-Irsal Street 5',
    items: [{ product_id: menu.products.fries, quantity: 3, price: 0.01, unit_price: 0.01 }],
    // a page that lies about prices is ignored: only ids and quantities count
    total: 1,
    subtotal: 1,
    delivery_fee: 0,
    ...extra,
  });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    request.post('/api/v1/orders', { data: body, headers: { 'x-forwarded-for': ip, ...headers } });

  const placed = await post(order());
  expect(placed.status()).toBe(201);
  const answer = await placed.json();
  expect(answer).toMatchObject({ ok: true, order: { order_no: 1001, total: 37.5, is_demo: false, locale: 'en' } });
  expect(answer.whatsapp.text).toContain('Order number: 1001');
  expect(answer.whatsapp.text.split('\n').filter(Boolean).every((line: string) => line.startsWith('‎'))).toBe(true);
  expect(await savedOrder(answer.order.token)).toMatchObject({ subtotal: 37.5, delivery_fee: 0, total: 37.5 });

  // the same checkout sent twice (a lost connection) is one order
  const body = order();
  const once = await (await post(body)).json();
  const twice = await (await post(body)).json();
  expect(twice.order).toEqual(once.order);

  expect((await post(order({ website: 'https://spam.example' }))).status()).toBe(400); // robot trap
  expect((await post(order(), { origin: 'https://evil.example' })).status()).toBe(403); // another site
  const text = await request.post('/api/v1/orders', { data: 'x', headers: { 'content-type': 'text/plain', 'x-forwarded-for': ip } });
  expect(text.status()).toBe(415);
  const broken = await post({ restaurant_slug: restaurant.slug });
  expect(broken.status()).toBe(400);
  expect(await broken.json()).toEqual({ ok: false, error: 'INVALID_REQUEST' });
  const small = await post(order({ type: 'pickup', zone_id: null, items: [{ product_id: menu.products.fries, quantity: 1 }] }));
  expect(small.status()).toBe(422);
  expect(await small.json()).toMatchObject({ ok: false, error: 'BELOW_MINIMUM', detail: { minimum: 30 } });
  const far = await post(order({ zone_id: '30000000-0000-4000-8000-000000000999' }));
  expect(await far.json()).toMatchObject({ ok: false, error: 'ZONE_NOT_SERVED', fields: { zone_id: 'ZONE_NOT_SERVED' } });
  expect((await request.get('/api/v1/orders')).status()).toBe(405);
});

test('a closed restaurant shows its menu but takes no order', async ({ page, request }) => {
  const restaurant = await createRestaurantViaApi({ trialDays: 14 });
  const menu = await setUpMenuViaApi(restaurant, { hours: 'closed' });
  await asNewVisitor(page);

  await page.goto(`/${restaurant.slug}`);
  await expect(page.getByTestId('branch-status')).toHaveText('مغلق الآن');
  await page.getByRole('button', { name: 'أضف بطاطا إلى السلة' }).click();
  await page.getByRole('button', { name: 'أضف بطاطا إلى السلة' }).click();
  await page.getByRole('button', { name: 'أضف بطاطا إلى السلة' }).click();
  await page.getByTestId('cart-bar').click();
  const checkout = page.getByRole('dialog', { name: 'سلتك' });
  await expect(checkout.getByRole('status').filter({ hasText: 'مغلق الآن' })).toBeVisible();
  await expect(checkout.getByTestId('place-order')).toBeDisabled();

  // and the server refuses anyway
  const refused = await request.post('/api/v1/orders', {
    headers: { 'x-forwarded-for': '10.201.1.1' },
    data: {
      client_request_id: crypto.randomUUID(),
      restaurant_slug: restaurant.slug,
      branch_id: menu.branchId,
      locale: 'ar',
      type: 'pickup',
      customer_name: 'سامي',
      customer_phone: newPhone().e164,
      items: [{ product_id: menu.products.fries, quantity: 3 }],
    },
  });
  expect(refused.status()).toBe(422);
  expect(await refused.json()).toMatchObject({ ok: false, error: 'BRANCH_CLOSED' });
});

test('a restaurant that has not paid yet shows a demonstration and sends nothing', async ({ page }) => {
  const restaurant = await createRestaurantViaApi(); // pending payment
  await setUpMenuViaApi(restaurant);
  await asNewVisitor(page);

  await page.goto(`/${restaurant.slug}`);
  await expect(page.getByTestId('demo-banner')).toContainText('نموذج مقترح');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  for (let i = 0; i < 3; i += 1) await page.getByRole('button', { name: 'أضف بطاطا إلى السلة' }).click();
  await page.getByTestId('cart-bar').click();
  const checkout = page.getByRole('dialog', { name: 'سلتك' });
  await checkout.getByText('استلام من المطعم').click();
  await checkout.getByLabel('الاسم', { exact: true }).fill('تجربة');
  await checkout.getByLabel('رقم الهاتف').fill(newPhone().local);
  await expect(checkout.getByText('صفحة تجريبية: جرّب الطلب كما تشاء، فالطلبات لا تصل إلى المطعم بعد.')).toBeVisible();
  await checkout.getByTestId('place-order').click();

  await expect(page.getByTestId('order-title')).toHaveText('طلبك التجريبي رقم 1001');
  await expect(page.getByTestId('open-whatsapp')).toHaveCount(0);
  await expect(page.getByTestId('order-message')).toContainText('رقم الطلب: 1001');
  expect(await savedOrder(tokenOf(page))).toMatchObject({ is_demo: true, total: 37.5 });
});
