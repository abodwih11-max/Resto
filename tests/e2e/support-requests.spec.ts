import { expect } from '@playwright/test';
import { test } from './test';
import { createAdmin, createRestaurantViaApi, expectFitsScreen, signIn, signInAsAdmin, signOut, uniqueId } from './support';

// Support (MVP): the owner reads the common questions and sends a help request; the platform team
// sees it with its restaurant and sets its status; the owner sees where it stands.

test('an owner asks for help, and the platform team resolves the request', async ({ page }) => {
  const restaurant = await createRestaurantViaApi();
  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}`);
  await page.getByRole('link', { name: 'المساعدة', exact: true }).click();
  await page.waitForURL(/\/help$/);
  await expect(page.getByTestId('faq').locator('details')).toHaveCount(8);
  await page.getByText('كيف تصلني الطلبات؟').click();
  await expect(page.getByText(/يرسل الزبون طلبه من صفحة مطعمك/)).toBeVisible();

  const form = page.getByTestId('support-form');
  await form.getByRole('button', { name: 'أرسل الطلب' }).click();
  await expect(form.getByText('اكتب موضوعاً من 3 إلى 150 حرفاً.')).toBeVisible();
  const subject = `الطلبات لا تصل ${uniqueId()}`;
  await form.locator('input[name="subject"]').fill(subject);
  await form.locator('textarea[name="body"]').fill('منذ الصباح لا تصلنا رسائل واتساب.');
  await form.getByRole('button', { name: 'أرسل الطلب' }).click();
  await expect(page.getByText('وصل طلبك إلى فريق المنصة، وسنرد عليك قريباً.')).toBeVisible();
  await expect(page.getByTestId('my-ticket').filter({ hasText: subject })).toHaveAttribute('data-status', 'open');
  await expectFitsScreen(page);
  await signOut(page);

  const admin = await createAdmin();
  await signInAsAdmin(page, admin);
  await page.getByRole('link', { name: 'الدعم', exact: true }).click();
  await page.waitForURL(/\/admin\/support$/);
  const ticket = page.getByTestId('ticket').filter({ hasText: subject });
  await expect(ticket).toContainText(restaurant.nameAr);
  await expect(ticket).toContainText('منذ الصباح لا تصلنا رسائل واتساب.');
  await ticket.locator('select[name="status"]').selectOption('resolved');
  await ticket.getByRole('button', { name: 'حدّث الحالة' }).click();
  await expect(page.getByTestId('ticket').filter({ hasText: subject })).toHaveAttribute('data-status', 'resolved');
  await expectFitsScreen(page);
  await signOut(page);

  await signIn(page, restaurant.ownerUsername, restaurant.ownerPassword);
  await page.waitForURL(/\/dashboard$/);
  await page.goto(`/dashboard/${restaurant.id}/help`);
  await expect(page.getByTestId('my-ticket').filter({ hasText: subject })).toHaveAttribute('data-status', 'resolved');
});
