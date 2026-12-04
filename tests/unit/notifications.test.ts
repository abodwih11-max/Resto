import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DbError } from '@/lib/errors';
import type { QueuedEmail } from '@/lib/db/types';
import { logMailer, mailerFromEnv, resendMailer, type Mailer, type OutgoingEmail, type SendResult } from '@/lib/integrations/mailer';
import { EMAIL_TEMPLATES, renderBillingEmail } from '@/lib/notifications/render';
import { sendQueuedEmails } from '@/lib/services/notifications';
import type { RpcClient } from '@/lib/services/rpc';

const site = { siteUrl: 'https://resto.test/', platformName: 'Resto' };
const RID = '11111111-1111-4111-8111-111111111111';

const payload = (overrides: Record<string, unknown> = {}) => ({
  restaurant: { id: RID, name: { ar: 'مطعم أبو علي', he: 'אבו עלי', en: 'Abu Ali' }, slug: 'abu-ali', default_locale: 'ar' },
  status: 'payment_overdue',
  currency: 'ILS',
  plan_name: { ar: 'الأساسية' },
  period_end: '2026-12-20',
  trial_ends_on: '2026-12-13',
  overdue_since: '2026-12-21',
  grace_starts_on: '2026-12-24',
  suspends_on: '2026-12-31',
  invoice: { invoice_no: 1004, total: 57.82, outstanding: 57.82, due_date: '2026-12-21', period_start: '2026-12-21', period_end: '2027-01-20' },
  instructions: { ar: 'حوالة إلى حساب 12-345', en: 'Transfer to account 12-345' },
  audience: 'owner',
  event: { name: 'payment_received', from_status: 'suspended', to_status: 'active', data: { amount: 57.82, invoice_no: 1004, outstanding: 0, period_end: '2027-01-20', reason: 'card disputed' } },
  ...overrides,
});

describe('billing emails', () => {
  it('writes every template in every language, with the restaurant and nothing left unfilled', () => {
    for (const template of EMAIL_TEMPLATES) {
      for (const locale of ['ar', 'he', 'en'] as const) {
        const email = renderBillingEmail({ template, locale, payload: payload() }, site);
        expect(email, `${template}/${locale}`).not.toBeNull();
        const name = locale === 'ar' ? 'مطعم أبو علي' : locale === 'he' ? 'אבו עלי' : 'Abu Ali';
        expect(email!.subject).toContain(name);
        expect(email!.text).toContain(name);
        for (const part of [email!.subject, email!.text, email!.html]) {
          expect(part).not.toMatch(/\{[a-z]+\}/);
          expect(part).not.toContain('emails.');
        }
        expect(email!.html).toContain(`lang="${locale}"`);
        expect(email!.html).toContain(locale === 'en' ? 'dir="ltr"' : 'dir="rtl"');
      }
    }
  });

  it('names amounts and dates in the recipient language', () => {
    const due = renderBillingEmail({ template: 'renewal_reminder', locale: 'en', payload: payload() }, site)!;
    expect(due.subject).toBe('Reminder: the subscription of Abu Ali renews on 21 December 2026');
    expect(due.text).toContain('#1004');
    expect(due.text).toMatch(/57\.82/);
    const paid = renderBillingEmail({ template: 'reactivated', locale: 'en', payload: payload() }, site)!;
    expect(paid.text).toContain('Paid until: 20 January 2027');
  });

  it('tells the owner how to pay and links to the subscription page', () => {
    const email = renderBillingEmail({ template: 'payment_due', locale: 'ar', payload: payload() }, site)!;
    expect(email.text).toContain('حوالة إلى حساب 12-345');
    expect(email.text).toContain(`https://resto.test/dashboard/${RID}/billing`);
    expect(renderBillingEmail({ template: 'payment_received', locale: 'ar', payload: payload() }, site)!.text).not.toContain('حوالة');
  });

  it("marks the admins' copy and links it to the admin's billing page", () => {
    const email = renderBillingEmail({ template: 'suspended', locale: 'en', payload: payload({ audience: 'admin' }) }, site)!;
    expect(email.subject.startsWith('[Resto] ')).toBe(true);
    expect(email.text).toContain(`https://resto.test/admin/restaurants/${RID}/billing`);
    expect(email.text).not.toContain('Transfer to account');
  });

  it('escapes what people typed', () => {
    const email = renderBillingEmail(
      { template: 'cancelled', locale: 'en', payload: payload({ restaurant: { id: RID, name: { en: '<script>x</script> & Co' }, default_locale: 'en' } }) },
      site,
    )!;
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;x&lt;/script&gt; &amp; Co');
  });

  it('brings a help request to the platform team, escaped, with a link to the support page', () => {
    const email = renderBillingEmail(
      {
        template: 'support_ticket',
        locale: 'ar',
        payload: {
          restaurant: { id: RID, name: { ar: 'مطعم أبو علي' }, default_locale: 'ar' },
          ticket: { subject: 'الطلبات لا تصل', body: 'منذ الصباح <b>لا شيء</b>\nأرجو المساعدة', from_name: 'سامي', from_email: 'sami@test.local' },
          audience: 'admin',
        },
      },
      site,
    )!;
    expect(email.subject).toBe('[Resto] طلب دعم من مطعم أبو علي: الطلبات لا تصل');
    expect(email.text).toContain('من: سامي · sami@test.local');
    expect(email.text).toContain('الرسالة:\nمنذ الصباح <b>لا شيء</b>\nأرجو المساعدة');
    expect(email.text).toContain('https://resto.test/admin/support');
    expect(email.html).toContain('منذ الصباح &lt;b&gt;لا شيء&lt;/b&gt;<br>أرجو المساعدة');
  });

  it('knows nothing of templates from a newer version, and survives an empty payload', () => {
    expect(renderBillingEmail({ template: 'weekly_digest', locale: 'ar', payload: payload() }, site)).toBeNull();
    const bare = renderBillingEmail({ template: 'suspended', locale: 'xx', payload: null }, site)!;
    expect(bare.subject).toContain('مطعمك');
  });
});

// --- the sender -------------------------------------------------------------------------------------

type Call = { fn: string; args?: Record<string, unknown> };

function fakeQueue(batches: QueuedEmail[][], claimError?: DbError) {
  const calls: Call[] = [];
  const db: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      if (fn === 'notifications_claim') {
        if (claimError) return Promise.resolve({ data: null, error: claimError });
        return Promise.resolve({ data: batches.shift() ?? [], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };
  return { db, calls, finished: () => calls.filter((c) => c.fn === 'notifications_finish').map((c) => c.args) };
}

function fakeMailer(outcome: (email: OutgoingEmail) => SendResult) {
  const sent: OutgoingEmail[] = [];
  const mailer: Mailer = {
    name: 'fake',
    async send(email) {
      sent.push(email);
      return outcome(email);
    },
  };
  return { mailer, sent };
}

const queued = (id: string, overrides: Partial<QueuedEmail> = {}): QueuedEmail => ({
  id,
  restaurant_id: RID,
  template: 'payment_due',
  recipient: `${id}@test.local`,
  locale: 'ar',
  payload: payload(),
  attempts: 1,
  ...overrides,
});

describe('the email sender', () => {
  it('sends each claimed email and reports it sent', async () => {
    const queue = fakeQueue([[queued('a'), queued('b', { locale: 'he' })]]);
    const { mailer, sent } = fakeMailer(() => ({ ok: true, id: 'provider-1' }));
    const result = await sendQueuedEmails({ db: queue.db, mailer, ...site }, { batch: 20 });
    expect(result).toEqual({ ok: true, data: { claimed: 2, sent: 2, retrying: 0, failed: 0 } });
    expect(sent.map((e) => e.to)).toEqual(['a@test.local', 'b@test.local']);
    expect(queue.finished()).toEqual([
      { p_id: 'a', p_ok: true, p_provider_id: 'provider-1', p_error: null, p_final: false },
      { p_id: 'b', p_ok: true, p_provider_id: 'provider-1', p_error: null, p_final: false },
    ]);
  });

  it('retries passing failures later and gives up at once on hopeless ones', async () => {
    const queue = fakeQueue([[queued('busy'), queued('refused'), queued('tired', { attempts: 5 }), queued('future', { template: 'weekly_digest' })]]);
    const { mailer } = fakeMailer((email) =>
      email.to.startsWith('refused') ? { ok: false, error: '422 invalid address', retry: false } : { ok: false, error: '503 busy', retry: true },
    );
    const result = await sendQueuedEmails({ db: queue.db, mailer, ...site });
    expect(result).toEqual({ ok: true, data: { claimed: 4, sent: 0, retrying: 1, failed: 3 } });
    expect(queue.finished().map((f) => [f?.p_id, f?.p_final])).toEqual([
      ['busy', false],
      ['refused', true],
      ['tired', false],
      ['future', true],
    ]);
  });

  it('takes batches until the queue runs dry', async () => {
    const queue = fakeQueue([[queued('a'), queued('b')], [queued('c')]]);
    const { mailer } = fakeMailer(() => ({ ok: true, id: null }));
    const result = await sendQueuedEmails({ db: queue.db, mailer, ...site }, { batch: 2 });
    expect(result.ok && result.data.sent).toBe(3);
    expect(queue.calls.filter((c) => c.fn === 'notifications_claim')).toHaveLength(2);
  });

  it('reports a queue it cannot read', async () => {
    const queue = fakeQueue([], { code: '42501', message: 'permission denied' });
    const { mailer } = fakeMailer(() => ({ ok: true, id: null }));
    expect((await sendQueuedEmails({ db: queue.db, mailer, ...site })).ok).toBe(false);
  });
});

// --- the mail provider ------------------------------------------------------------------------------

describe('mailers', () => {
  afterEach(() => vi.restoreAllMocks());

  const email: OutgoingEmail = { to: 'owner@test.local', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' };

  it('sends through Resend with the sender, and reads its answer', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }));
    const mailer = resendMailer('re_key', 'Resto <alerts@resto.test>', fetchImpl as unknown as typeof fetch);
    expect(await mailer.send(email)).toEqual({ ok: true, id: 'msg_1' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_key');
    expect(JSON.parse(init.body as string)).toEqual({ from: 'Resto <alerts@resto.test>', to: ['owner@test.local'], subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' });
  });

  it('tells passing failures from hopeless ones', async () => {
    const answer = (status: number) => resendMailer('k', 'f', (async () => new Response(JSON.stringify({ name: 'x', message: 'y' }), { status })) as unknown as typeof fetch);
    expect(await answer(422).send(email)).toMatchObject({ ok: false, retry: false });
    expect(await answer(429).send(email)).toMatchObject({ ok: false, retry: true });
    expect(await answer(500).send(email)).toMatchObject({ ok: false, retry: true });
    const offline = resendMailer('k', 'f', (async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch);
    expect(await offline.send(email)).toEqual({ ok: false, error: 'ECONNRESET', retry: true });
  });

  it('picks the mailer of the environment', () => {
    expect(mailerFromEnv({ MAIL_TRANSPORT: 'log', RESEND_API_KEY: 'k', MAIL_FROM: 'f', NODE_ENV: 'production' })?.name).toBe('log');
    expect(mailerFromEnv({ RESEND_API_KEY: 'k', MAIL_FROM: 'f', NODE_ENV: 'production' })?.name).toBe('resend');
    expect(mailerFromEnv({ NODE_ENV: 'production' })).toBeNull();
    expect(mailerFromEnv({ NODE_ENV: 'development' })?.name).toBe('log');
  });

  it('writes logged emails to the log only', async () => {
    const lines: string[] = [];
    const result = await logMailer((line) => lines.push(line)).send(email);
    expect(result.ok).toBe(true);
    expect(lines).toEqual(['[email] to=owner@test.local subject="Hi"']);
  });
});

// --- the cron route --------------------------------------------------------------------------------

vi.mock('@/lib/notifications/send-now', () => ({ sendQueuedEmailsNow: vi.fn(async () => ({ claimed: 1, sent: 1, retrying: 0, failed: 0 })) }));

describe('the cron route', () => {
  afterEach(() => vi.unstubAllEnvs());

  async function call(authorization?: string) {
    const { GET } = await import('@/app/api/cron/notifications/route');
    const { NextRequest } = await import('next/server');
    const request = new NextRequest('https://resto.test/api/cron/notifications', { headers: authorization ? { authorization } : {} });
    return GET(request);
  }

  it('answers only Vercel Cron, with the secret', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-value');
    expect((await call()).status).toBe(401);
    expect((await call('Bearer wrong')).status).toBe(401);
    const response = await call('Bearer cron-secret-value');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ claimed: 1, sent: 1, retrying: 0, failed: 0 });
  });

  it('refuses to run without a configured secret', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await call('Bearer ')).status).toBe(503);
  });
});
