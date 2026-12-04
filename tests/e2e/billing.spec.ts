import { expect, type Page } from '@playwright/test';
import { test } from './test';
import sharp from 'sharp';
import {
  adminApiClient,
  createAdmin,
  createRestaurantThroughUi,
  createRestaurantViaApi,
  expectFitsScreen,
  newRestaurantData,
  signIn,
  signInAsAdmin,
  uniqueId,
} from './support';

// Milestone 7: the admin bills a restaurant (terms, an invoice from them, a payment with its
// proof, the official tax invoice's number, a reversal), manages plans and expenses; the owner sees
// the subscription, its banner and how to pay; the daily email sender answers only its secret.

async function reloadUntil(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 30_000 });
}

test('the admin bills a restaurant: terms, invoice, payment with proof, reversal', async ({ page }) => {
  const admin = await createAdmin();
  await signInAsAdmin(page, admin);

  // the tax rate and how owners pay are platform settings
  await page.getByRole('link', { name: 'الإعدادات', exact: true }).click();
  await page.waitForURL(/\/admin\/settings$/);
  await page.locator('input[name="tax_percent"]').fill('18');
  await page.locator('textarea[name="payment_instructions_ar"]').fill('حوّل المبلغ إلى حساب البنك 12-345');
  await page.getByRole('button', { name: 'احفظ', exact: true }).click();
  await expect(page.getByText('حُفظت الإعدادات.')).toBeVisible();
  await expectFitsScreen(page);

  const data = newRestaurantData();
  await createRestaurantThroughUi(page, data);
  await page.getByRole('link', { name: 'الفوترة', exact: true }).click();
  await page.waitForURL(/\/admin\/restaurants\/[0-9a-f-]{36}\/billing$/);
  await expect(page.getByTestId('subscription-card')).toContainText('بانتظار الدفع');
  await expectFitsScreen(page);

  // its own price and 10% off
  const terms = page.getByTestId('terms-form');
  await terms.locator('input[name="monthly_price"]').fill('49');
  await terms.locator('select[name="discount_kind"]').selectOption('percent');
  await terms.locator('input[name="discount_value"]').fill('10');
  await terms.getByRole('button', { name: 'احفظ الشروط' }).click();
  await expect(page.getByText('حُفظت الشروط.')).toBeVisible();
  await expect(page.getByTestId('subscription-prices')).toContainText('49');
  await expect(page.getByTestId('billing-history')).toContainText('تعديل شروط الاشتراك');

  // an invoice from those terms: setup 199 + 49 - 4.90 discount, plus 18% tax = 286.86
  await page.getByRole('button', { name: 'فاتورة جديدة' }).click();
  await expect(page.locator('input[name="include_setup_fee"]')).toBeChecked();
  await page.getByRole('button', { name: 'أصدر الفاتورة' }).click();
  await expect(page.getByText('صدرت الفاتورة.')).toBeVisible();
  const invoice = page.getByTestId('invoice').first();
  await expect(invoice.getByTestId('invoice-total')).toContainText('286.86');
  await expect(invoice.getByTestId('invoice-outstanding')).toContainText('286.86');

  // the payment, with a photo of the transfer receipt
  await invoice.getByRole('button', { name: 'سجّل دفعة' }).click();
  const form = page.getByTestId('payment-form');
  await expect(form.locator('input[name="amount"]')).toHaveValue('286.86');
  await form.locator('select[name="method"]').selectOption('bank_transfer');
  await form.locator('input[name="reference"]').fill('TRX-77');
  const receipt = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#e7e5e4' } }).png().toBuffer();
  await form.locator('input[name="proof"]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: receipt });
  await form.getByRole('button', { name: 'سجّل الدفعة' }).click();
  // the invoice is paid (its payment form goes away) and the restaurant is active
  await expect(invoice).toContainText('مدفوعة');
  await expect(page.getByTestId('payment-form')).toHaveCount(0);
  await expect(page.getByTestId('subscription-card')).toContainText('نشط');
  await expect(page.getByTestId('paid-until')).toBeVisible();

  const payment = page.getByTestId('payment').first();
  await expect(payment).toContainText('TRX-77');
  const proofLink = payment.getByRole('link', { name: 'اعرض الإثبات' });
  const proof = await page.request.get((await proofLink.getAttribute('href'))!);
  expect(proof.status()).toBe(200);
  expect(proof.headers()['content-type']).toBe('image/webp');
  expect(proof.headers()['cache-control']).toContain('no-store');

  // the official tax invoice, issued in the certified invoicing service, is recorded on ours
  await invoice.getByRole('button', { name: 'سجّل الفاتورة الضريبية' }).click();
  const doc = page.getByTestId('tax-document-form');
  await doc.locator('input[name="external_doc_id"]').fill('20 045');
  await doc.getByRole('button', { name: 'احفظ', exact: true }).click();
  await expect(doc.getByText('رقم الفاتورة: حروف لاتينية')).toBeVisible();
  const docNo = `INV-${uniqueId()}`;
  await doc.locator('input[name="external_doc_id"]').fill(docNo);
  await doc.locator('input[name="allocation_number"]').fill('123456789');
  await doc.getByRole('button', { name: 'احفظ', exact: true }).click();
  await expect(page.getByText('حُفظت الفاتورة الضريبية.')).toBeVisible();
  await expect(invoice.getByTestId('invoice-tax-document')).toContainText(docNo);
  await expect(invoice.getByTestId('invoice-tax-document')).toContainText('123456789');
  await expect(page.getByTestId('billing-history')).toContainText('تسجيل الفاتورة الضريبية');

  // the owner is told by email right after the payment (the log transport "sends" it)
  await reloadUntil(page, async () => {
    await expect(page.locator('[data-template="payment_received"][data-status="sent"]')).toHaveCount(1, { timeout: 1000 });
  });

  // a bounced transfer: a reversal takes the paid time back; nothing is deleted
  await page.getByTestId('payment').first().getByRole('button', { name: 'قيد عكسي' }).click();
  const reverse = page.getByTestId('reverse-form');
  await reverse.locator('input[name="reason"]').fill('الحوالة رُدّت من البنك');
  await reverse.getByRole('button', { name: 'قيد عكسي' }).click();
  await reverse.getByRole('button', { name: 'تأكيد' }).click();
  await expect(page.getByTestId('payments')).toContainText('عُكست');
  await expect(page.getByTestId('subscription-card')).toContainText('بانتظار الدفع');
  await expect(page.getByTestId('payment')).toHaveCount(2);
  await expect(page.getByTestId('payments')).toContainText('عُكست');
  // the invoice is open again, for the whole amount
  await expect(page.getByTestId('invoice').first()).toContainText('صادرة');
  await expect(page.getByTestId('invoice').first().getByTestId('invoice-outstanding')).toContainText('286.86');
  await expectFitsScreen(page);
});

test('the admin manages plans and the finance page', async ({ page }) => {
  const admin = await createAdmin();
  await signInAsAdmin(page, admin);
  const code = `premium-${uniqueId()}`;

  await page.getByRole('link', { name: 'الباقات', exact: true }).click();
  await page.waitForURL(/\/admin\/plans$/);
  await expect(page.locator('[data-testid="plan"][data-code="basic"]')).toBeVisible();
  await page.getByRole('button', { name: 'باقة جديدة' }).click();
  const form = page.getByTestId('plan-form');
  await form.locator('input[name="code"]').fill(code);
  await form.locator('input[name="name_ar"]').fill('الباقة المميزة');
  await form.locator('input[name="monthly_price"]').fill('99');
  await form.locator('input[name="trial_days"]').fill('14');
  await form.getByRole('button', { name: 'احفظ الباقة' }).click();
  await expect(page.getByText('حُفظت الباقة.')).toBeVisible();
  const plan = page.locator(`[data-testid="plan"][data-code="${code}"]`);
  await expect(plan.getByTestId('plan-monthly')).toContainText('99');
  await expect(plan.getByTestId('plan-restaurants')).toHaveText('0');

  await plan.getByRole('button', { name: 'تعديل' }).click();
  await plan.locator('input[name="monthly_price"]').fill('89');
  await plan.getByRole('button', { name: 'احفظ الباقة' }).click();
  await expect(plan.getByTestId('plan-monthly')).toContainText('89');
  await expectFitsScreen(page);

  await page.getByRole('link', { name: 'المالية', exact: true }).click();
  await page.waitForURL(/\/admin\/finance$/);
  await expect(page.getByTestId('finance-revenue')).toBeVisible();
  await expect(page.getByTestId('finance-statuses')).toBeVisible();
  const category = `استضافة ${uniqueId()}`;
  const expense = page.getByTestId('expense-form');
  await expense.locator('input[name="category"]').fill(category);
  await expense.locator('input[name="amount"]').fill('120');
  await expense.getByRole('button', { name: 'أضف المصروف' }).click();
  await expect(page.getByText('أُضيف المصروف.')).toBeVisible();
  const row = page.getByTestId('expense').filter({ hasText: category });
  await expect(row).toContainText('120');
  await row.getByRole('button', { name: 'احذف' }).click();
  await row.getByRole('button', { name: 'تأكيد الحذف' }).click();
  await expect(page.getByTestId('expense').filter({ hasText: category })).toHaveCount(0);

  await page.getByRole('link', { name: 'الشهر الماضي' }).click();
  await page.waitForURL(/period=last_month/);
  await expect(page.getByTestId('finance-period')).toBeVisible();
  await expectFitsScreen(page);
});

test('the owner sees the subscription, its banner and the invoices', async ({ page }) => {
  // a trial that ends within a week: the dashboard says so
  const restaurant = await createRestaurantViaApi({ trialDays: 3 });
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}`);
  const banner = page.getByTestId('billing-banner');
  await expect(banner).toHaveAttribute('data-kind', 'trial_ending');
  await banner.getByRole('link', { name: 'صفحة الاشتراك' }).click();
  await page.waitForURL(new RegExp(`/dashboard/${restaurant.id}/billing$`));
  await expect(page.getByTestId('owner-subscription')).toContainText('فترة تجربة');
  await expect(page.getByTestId('owner-how-to-pay')).toBeVisible();
  await expect(page.getByTestId('owner-invoices')).toContainText('لا فواتير بعد.');

  // the admin invoices the first period; the owner sees it and what is due
  const admin = await adminApiClient();
  const issued = await admin.rpc('admin_issue_period_invoice', { p_restaurant: restaurant.id, p: {} });
  expect(issued.error).toBeNull();
  await page.reload();
  await expect(page.getByTestId('owner-invoice')).toHaveCount(1);
  await expect(page.getByTestId('owner-invoice')).toContainText('تستحق في');
  await expect(page.getByTestId('owner-owed')).toBeVisible();
  await expectFitsScreen(page);

  // paid: the banner goes quiet and the payment is listed
  const invoices = await admin.rpc('admin_get_billing', { p_restaurant: restaurant.id });
  const open = (invoices.data as { invoices: { id: string; total: number }[] }).invoices[0]!;
  const paid = await admin.rpc('admin_record_payment', { p_invoice: open.id, p_amount: open.total, p_method: 'cash' });
  expect(paid.error).toBeNull();
  const docNo = `TAX-${uniqueId()}`;
  const documented = await admin.rpc('admin_set_invoice_document', { p_invoice: open.id, p: { external_doc_id: docNo } });
  expect(documented.error).toBeNull();
  await admin.auth.signOut();
  await page.reload();
  await expect(page.getByTestId('owner-subscription')).toContainText('نشط');
  await expect(page.getByTestId('owner-payments')).toBeVisible();
  await expect(page.getByTestId('billing-banner')).toHaveCount(0);
  // and the number of the official tax invoice
  await expect(page.getByTestId('owner-tax-document')).toContainText(docNo);
});

test('the email sender answers only its secret', async ({ request }) => {
  expect((await request.get('/api/cron/notifications')).status()).toBe(401);
  expect((await request.get('/api/cron/notifications', { headers: { authorization: 'Bearer wrong' } })).status()).toBe(401);
  const response = await request.get('/api/cron/notifications', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  expect(response.status()).toBe(200);
  const report = (await response.json()) as { claimed: number; sent: number };
  expect(report.claimed).toBeGreaterThanOrEqual(report.sent);
});

test('a restaurant created by hand lands on a profile that links to its billing', async ({ page }) => {
  const admin = await createAdmin();
  await signInAsAdmin(page, admin);
  await createRestaurantThroughUi(page, newRestaurantData());
  await page.getByRole('link', { name: 'إدارة الفوترة' }).click();
  await page.waitForURL(/\/billing$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('فوترة');
});
