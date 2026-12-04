import { expect, type Page } from '@playwright/test';
import { test } from './test';
import {
  asOwner,
  createRestaurantViaApi,
  expectFitsScreen,
  newPhone,
  placeOrderViaApi,
  setUpMenuViaApi,
  signIn,
  type CustomerMenu,
  type OwnedRestaurant,
} from './support';

// Milestone 6: the restaurant's orders board. Orders appear by themselves (the board checks every
// few seconds), move one step per tap, and the customer's page follows.

async function openBoard(page: Page, restaurant: OwnedRestaurant) {
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}/orders`);
  await expect(page.getByRole('heading', { level: 1, name: 'الطلبات' })).toBeVisible();
}

const card = (page: Page, orderNo: number) => page.locator(`[data-testid="order-card"][data-order="${orderNo}"]`);

test.describe('orders board', () => {
  let restaurant: OwnedRestaurant;
  let menu: CustomerMenu;

  test.beforeEach(async () => {
    restaurant = await createRestaurantViaApi({ trialDays: 14 });
    menu = await setUpMenuViaApi(restaurant);
  });

  test('a new order appears by itself, and the owner takes it to the customer step by step', async ({ page, request }) => {
    test.setTimeout(150_000);
    await openBoard(page, restaurant);
    await expect(page.getByText('لا طلبات حالية')).toBeVisible();
    await expect(page.getByTestId('board-link')).toHaveAttribute('data-state', 'live');
    await page.getByTestId('sound-toggle').click();
    await expect(page.getByTestId('sound-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expectFitsScreen(page);

    const phone = newPhone();
    const order = await placeOrderViaApi(request, restaurant, menu, { phone: phone.e164, name: 'سامي من اللوحة' });

    // no reload: the board notices the new order on its own
    const placed = card(page, order.order_no);
    await expect(placed).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('new-order-banner')).toContainText(`#${order.order_no}`);
    await expect(placed.getByTestId('order-status')).toHaveText('جديد');
    await expect(placed).toContainText('سامي من اللوحة');
    await expect(placed).toContainText(phone.e164);
    await expect(placed.getByTestId('order-lines')).toContainText('3 × بطاطا');
    await expect(placed).toContainText('37.50');
    await expect(placed).toContainText('يُلغى آلياً');
    await expect(page.getByTestId('tab-badge')).toHaveText('1');
    expect(await page.title()).toMatch(/^\(1\) /);
    await expectFitsScreen(page);

    await placed.getByRole('button', { name: 'قبول الطلب' }).click();
    await expect(placed.getByTestId('order-status')).toHaveText('مقبول');
    await expect(page.locator('[data-column="kitchen"]').locator(`[data-order="${order.order_no}"]`)).toBeVisible();
    await placed.getByRole('button', { name: 'بدء التحضير' }).click();
    await expect(placed.getByTestId('order-status')).toHaveText('قيد التحضير');
    await placed.getByRole('button', { name: 'جاهز للاستلام' }).click();
    await expect(page.locator('[data-column="ready"]').locator(`[data-order="${order.order_no}"]`)).toBeVisible();
    await placed.getByRole('button', { name: 'تم التسليم' }).click();
    await expect(placed).toHaveCount(0);
    await expect(page.getByText('لا طلبات حالية')).toBeVisible();
    expect(await page.title()).not.toMatch(/^\(\d+\) /);

    // the finished list and the order's own page
    await page.getByRole('link', { name: 'المنتهية' }).click();
    await expect(card(page, order.order_no).getByTestId('order-status')).toHaveText('مكتمل');
    await card(page, order.order_no).getByRole('link', { name: `افتح الطلب رقم ${order.order_no}` }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`الطلب رقم ${order.order_no}`);
    const history = page.getByTestId('order-history');
    await expect(history.locator('li')).toHaveCount(5);
    await expect(history).toContainText('أرسله الزبون');
    await expect(history).toContainText(`بواسطة ${restaurant.ownerName}`);
    await expect(page.getByTestId('customer-phone')).toHaveText(phone.e164);
    await expect(page.getByTestId('customer-orders')).toHaveText('هذا أول طلب من هذا الرقم.');
    await expectFitsScreen(page);

    // the customer's page says it was handed over
    await page.goto(`/${restaurant.slug}/order/${order.token}`);
    await expect(page.getByText('حالة الطلب: تم تسليم الطلب')).toBeVisible();
  });

  test('cancelling asks why; the customer sees a listed reason, never typed words', async ({ page, request }) => {
    await openBoard(page, restaurant);
    const first = await placeOrderViaApi(request, restaurant, menu, { phone: newPhone().e164 });
    const second = await placeOrderViaApi(request, restaurant, menu, { phone: newPhone().e164, type: 'delivery', quantity: 4 });
    await page.reload();

    const delivery = card(page, second.order_no);
    await expect(delivery).toContainText('التوصيل إلى رام الله:');
    await expect(delivery).toContainText('شارع الإرسال');
    await expect(delivery.getByRole('button', { name: 'قبول الطلب' })).toBeVisible();

    const one = card(page, first.order_no);
    await one.getByRole('button', { name: 'إلغاء الطلب' }).click();
    const form = one.getByTestId('cancel-form');
    await form.getByRole('button', { name: 'تأكيد الإلغاء' }).click();
    await expect(one).toBeVisible(); // a reason must be chosen first (the browser refuses an empty choice)
    await form.getByLabel('صنف غير متوفر').check();
    await form.getByRole('button', { name: 'تأكيد الإلغاء' }).click();
    await expect(one).toHaveCount(0);

    // the delivery order is accepted, then cancelled with the staff's own words
    await delivery.getByRole('button', { name: 'قبول الطلب' }).click();
    await expect(delivery.getByTestId('order-status')).toHaveText('مقبول');
    await delivery.getByRole('button', { name: 'إلغاء الطلب' }).click();
    await delivery.getByTestId('cancel-form').getByLabel('سبب آخر').check();
    await delivery.getByTestId('cancel-form').getByLabel('اكتب السبب').fill('الزبون أغلق هاتفه');
    await delivery.getByTestId('cancel-form').getByRole('button', { name: 'تأكيد الإلغاء' }).click();
    await expect(delivery).toHaveCount(0);

    await page.getByRole('link', { name: 'المنتهية' }).click();
    await expect(card(page, first.order_no).getByTestId('cancel-reason')).toHaveText('سبب الإلغاء: صنف غير متوفر');
    await expect(card(page, second.order_no).getByTestId('cancel-reason')).toHaveText('سبب الإلغاء: الزبون أغلق هاتفه');

    await page.goto(`/${restaurant.slug}/order/${first.token}`);
    await expect(page.getByText('حالة الطلب: أُلغي الطلب')).toBeVisible();
    await expect(page.getByTestId('cancel-reason')).toHaveText('السبب: صنف غير متوفر');
    await page.goto(`/${restaurant.slug}/order/${second.token}`);
    await expect(page.getByText('حالة الطلب: أُلغي الطلب')).toBeVisible();
    await expect(page.getByTestId('cancel-reason')).toHaveCount(0);
    await expect(page.getByText('الزبون أغلق هاتفه')).toHaveCount(0);
  });

  test('when another device moved the order first, the tap is refused instead of acting twice', async ({ page, request }) => {
    await openBoard(page, restaurant);
    const order = await placeOrderViaApi(request, restaurant, menu, { phone: newPhone().e164 });
    await page.reload();
    const placed = card(page, order.order_no);
    await expect(placed.getByTestId('order-status')).toHaveText('جديد');

    // this board stops checking; another device accepts the order meanwhile
    await page.route('**/orders/version**', (route) => route.abort());
    const orderId = await placed.getByRole('link').first().getAttribute('href');
    await asOwner(restaurant, 'set_order_status', {
      p_order_id: orderId!.split('/').pop(),
      p_expected: 'new',
      p_to: 'accepted',
    });
    await placed.getByRole('button', { name: 'قبول الطلب' }).click();
    await expect(placed.getByRole('alert')).toHaveText('تغيّرت حالة هذا الطلب للتو من جهاز آخر. راجع حالته الآن.');

    // checking again shows the order where it is now
    await page.unroute('**/orders/version**');
    await expect(placed.getByTestId('order-status')).toHaveText('مقبول', { timeout: 20_000 });
  });

  test('blocking a number stops its orders, here only, until it is unblocked', async ({ page, request }) => {
    test.setTimeout(150_000);
    const phone = newPhone();
    await openBoard(page, restaurant);
    const order = await placeOrderViaApi(request, restaurant, menu, { phone: phone.e164 });
    await page.reload();
    await card(page, order.order_no).getByRole('link', { name: `افتح الطلب رقم ${order.order_no}` }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`الطلب رقم ${order.order_no}`);

    await page.getByRole('button', { name: 'حظر هذا الرقم' }).click();
    await page.getByTestId('block-form').getByLabel('السبب (اختياري)').fill('طلبات وهمية متكررة');
    await page.getByRole('button', { name: 'تأكيد الحظر' }).click();
    await expect(page.getByTestId('number-blocked')).toHaveText('هذا الرقم محظور ولا يستطيع الطلب.');
    await expectFitsScreen(page);

    const refused = await placeOrderViaApi(request, restaurant, menu, { phone: phone.e164, expectStatus: 422 });
    expect(refused.error).toBe('ORDERING_BLOCKED');

    // the list: the number, its reason; a typed local number with the restaurant's country code
    await page.goto(`/dashboard/${restaurant.id}/orders/blocked`);
    const list = page.getByTestId('blocked-list');
    await expect(list).toContainText(phone.e164);
    await expect(list).toContainText('طلبات وهمية متكررة');
    await page.getByTestId('block-form').getByLabel('رقم الهاتف').fill('12345');
    await page.getByRole('button', { name: 'حظر الرقم' }).click();
    await expect(page.getByText('أدخل الرقم بالصيغة الدولية')).toBeVisible(); // not a phone number
    await page.getByTestId('block-form').getByLabel('رقم الهاتف').fill('0599 111 222');
    await page.getByRole('button', { name: 'حظر الرقم' }).click();
    await expect(list).toContainText('+970599111222');
    await expectFitsScreen(page);

    // unblocking lets the customer order again
    const row = list.locator('li', { hasText: phone.e164 });
    await row.getByRole('button', { name: 'إلغاء الحظر' }).click();
    await row.getByRole('button', { name: 'تأكيد إلغاء الحظر' }).click();
    await expect(list.locator('li', { hasText: phone.e164 })).toHaveCount(0);
    await placeOrderViaApi(request, restaurant, menu, { phone: phone.e164 });
  });

  test('the owner pauses orders and sets the auto-cancel time from the board', async ({ page, request }) => {
    await openBoard(page, restaurant);
    const receiving = page.getByTestId('receiving-orders');
    await expect(receiving).toHaveAttribute('data-paused', 'false');
    await receiving.getByRole('button', { name: '15 دقيقة' }).click();
    await expect(receiving).toHaveAttribute('data-paused', 'true');
    await expect(receiving).toContainText('الطلبات متوقفة حتى');
    const paused = await placeOrderViaApi(request, restaurant, menu, { phone: newPhone().e164, expectStatus: 422 });
    expect(paused.error).toBe('ORDERS_PAUSED');
    await receiving.getByRole('button', { name: 'استأنف الطلبات' }).click();
    await expect(receiving).toHaveAttribute('data-paused', 'false');

    const form = page.getByTestId('auto-cancel-form');
    await form.getByLabel('يُلغى الطلب غير المؤكَّد بعد').selectOption('30');
    await form.getByRole('button', { name: 'حفظ' }).click();
    await expect(page.getByText('حُفظت مدة الإلغاء الآلي.')).toBeVisible();
    await expect(form.getByLabel('يُلغى الطلب غير المؤكَّد بعد')).toHaveValue('30');
    await expectFitsScreen(page);
  });
});
