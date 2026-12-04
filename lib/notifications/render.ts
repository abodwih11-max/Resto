import { createTranslator } from 'next-intl';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import he from '@/messages/he.json';
import { directionOf, isLocale, pickLocalized, type Locale, type LocalizedText } from '@/lib/i18n/config';
import { formatDay, formatMoney } from '@/lib/i18n/format';

// Billing emails, written from what the database queued (notification_logs: template, recipient's
// language, payload). The texts live in messages/<locale>.json under "emails" like every other
// visible string; this module only lays them out as plain text and as simple HTML.

export const EMAIL_TEMPLATES = [
  'renewal_reminder',
  'trial_ending',
  'payment_due',
  'grace_started',
  'suspended',
  'payment_received',
  'reactivated',
  'payment_reversed',
  'trial_started',
  'cancelled',
  'support_ticket',
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];

export function isEmailTemplate(value: unknown): value is EmailTemplate {
  return typeof value === 'string' && (EMAIL_TEMPLATES as readonly string[]).includes(value);
}

/** Templates that ask the owner to pay: they carry the payment instructions. */
const ASKS_FOR_PAYMENT: ReadonlySet<EmailTemplate> = new Set<EmailTemplate>(['renewal_reminder', 'trial_ending', 'payment_due', 'grace_started', 'suspended', 'payment_reversed']);

const MESSAGES = { ar, he, en } as const;

export type RenderedEmail = { subject: string; text: string; html: string };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/** The day after a YYYY-MM-DD date. */
function nextDay(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** What the queued payload says, read defensively (it is JSON written by the database). */
export function readPayload(raw: unknown) {
  const p = obj(raw);
  const restaurant = obj(p.restaurant);
  const invoice = p.invoice && typeof p.invoice === 'object' ? obj(p.invoice) : null;
  const event = obj(p.event);
  const data = obj(event.data);
  const ticket = obj(p.ticket);
  return {
    restaurantId: str(restaurant.id),
    restaurantName: obj(restaurant.name) as LocalizedText,
    restaurantLocale: isLocale(restaurant.default_locale) ? restaurant.default_locale : undefined,
    audience: p.audience === 'admin' ? ('admin' as const) : ('owner' as const),
    currency: str(p.currency) ?? 'ILS',
    status: str(p.status),
    periodEnd: str(p.period_end),
    trialEndsOn: str(p.trial_ends_on),
    suspendsOn: str(p.suspends_on),
    invoice: invoice
      ? {
          no: num(invoice.invoice_no),
          total: num(invoice.total),
          outstanding: num(invoice.outstanding),
          dueDate: str(invoice.due_date),
          periodStart: str(invoice.period_start),
          periodEnd: str(invoice.period_end),
        }
      : null,
    instructions: obj(p.instructions) as LocalizedText,
    event: {
      amount: num(data.amount),
      invoiceNo: num(data.invoice_no),
      outstanding: num(data.outstanding),
      reason: str(data.reason),
      periodEnd: str(data.period_end),
      toStatus: str(event.to_status),
    },
    ticket: { subject: str(ticket.subject), body: str(ticket.body), fromName: str(ticket.from_name), fromEmail: str(ticket.from_email) },
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type Row = [label: string, value: string];

/**
 * Subject, plain text and HTML of one queued billing email, in the recipient's language.
 * Returns null for a template this version does not know (the sender marks it failed).
 */
export function renderBillingEmail(
  queued: { template: string; locale: string; payload: unknown },
  site: { siteUrl: string; platformName: string },
): RenderedEmail | null {
  if (!isEmailTemplate(queued.template)) return null;
  const template = queued.template;
  const locale: Locale = isLocale(queued.locale) ? queued.locale : 'ar';
  const t = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'emails' });
  const tStatus = createTranslator({ locale, messages: MESSAGES[locale], namespace: 'subscriptionStatus' });
  const p = readPayload(queued.payload);

  const restaurant = pickLocalized(p.restaurantName, locale, p.restaurantLocale) || t('aRestaurant');
  const day = (value: string | null) => (value ? formatDay(value, locale) : '');
  const money = (value: number | null) => (value === null ? '' : formatMoney(value, p.currency, locale));
  const dueDate = p.invoice?.dueDate ?? nextDay(p.periodEnd);

  const dates: Record<EmailTemplate, string> = {
    renewal_reminder: day(dueDate),
    trial_ending: day(p.trialEndsOn),
    payment_due: day(p.suspendsOn),
    grace_started: day(p.suspendsOn),
    suspended: '',
    payment_received: day(p.periodEnd),
    reactivated: day(p.periodEnd),
    payment_reversed: '',
    trial_started: day(p.trialEndsOn),
    cancelled: '',
    support_ticket: '',
  };
  const values = { restaurant, date: dates[template], amount: money(p.event.amount), subject: p.ticket.subject ?? '' };
  const subject = t(`${template}.subject`, values);
  const body = t(`${template}.body`, values);

  const rows: Row[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value) rows.push([t(`details.${label}` as 'details.restaurant'), value]);
  };
  add('restaurant', restaurant);
  if (template === 'payment_received' || template === 'reactivated' || template === 'payment_reversed') {
    add('amount', money(p.event.amount));
    add('invoice', p.event.invoiceNo !== null ? `#${p.event.invoiceNo}` : null);
    if (template === 'payment_reversed') {
      add('reason', p.event.reason);
      add('status', p.status ? tStatus(p.status as 'active') : null);
    } else if (p.event.outstanding !== null && p.event.outstanding > 0) {
      add('outstanding', money(p.event.outstanding));
    } else {
      add('paidUntil', day(p.event.periodEnd ?? p.periodEnd));
    }
  } else if (template === 'trial_started') {
    add('trialEnds', day(p.trialEndsOn));
  } else if (template === 'cancelled') {
    add('reason', p.event.reason);
  } else if (template === 'support_ticket') {
    add('from', [p.ticket.fromName, p.ticket.fromEmail].filter(Boolean).join(' · '));
  } else {
    if (template === 'trial_ending') add('trialEnds', day(p.trialEndsOn));
    if (p.invoice) {
      add('invoice', p.invoice.no !== null ? `#${p.invoice.no}` : null);
      add('outstanding', money(p.invoice.outstanding ?? p.invoice.total));
      if (p.invoice.periodStart && p.invoice.periodEnd) add('period', `${day(p.invoice.periodStart)} – ${day(p.invoice.periodEnd)}`);
    }
    if (template === 'renewal_reminder' || template === 'trial_ending') add('dueDate', day(dueDate));
    if (template === 'payment_due' || template === 'grace_started') add('suspendsOn', day(p.suspendsOn));
  }

  // the block under the details: how to pay (owners asked to pay), or the help request itself
  const block =
    template === 'support_ticket'
      ? { title: t('details.message'), text: p.ticket.body ?? '' }
      : { title: t('howToPay'), text: p.audience === 'owner' && ASKS_FOR_PAYMENT.has(template) ? pickLocalized(p.instructions, locale) : '' };
  const base = site.siteUrl.replace(/\/+$/, '');
  const link =
    template === 'support_ticket'
      ? `${base}/admin/support`
      : p.restaurantId
        ? p.audience === 'admin'
          ? `${base}/admin/restaurants/${p.restaurantId}/billing`
          : `${base}/dashboard/${p.restaurantId}/billing`
        : base;
  const linkLabel = t(template === 'support_ticket' ? 'openSupport' : p.audience === 'admin' ? 'openAdmin' : 'openBilling');
  const footer = t('footer', { platform: site.platformName });
  const fullSubject = p.audience === 'admin' ? `[${site.platformName}] ${subject}` : subject;

  const text = [
    t('greeting'),
    '',
    body,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(block.text ? ['', `${block.title}:`, block.text] : []),
    '',
    `${linkLabel}: ${link}`,
    '',
    '—',
    footer,
  ].join('\n');

  const dir = directionOf(locale);
  const align = dir === 'rtl' ? 'right' : 'left';
  const html = `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(fullSubject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917;">
<div dir="${dir}" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e7e5e4;border-radius:12px;padding:24px;text-align:${align};">
<h1 style="margin:0 0 16px;font-size:18px;line-height:1.4;">${escapeHtml(subject)}</h1>
<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${escapeHtml(t('greeting'))}</p>
<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${escapeHtml(body)}</p>
${
  rows.length
    ? `<table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px;">${rows
        .map(
          ([label, value]) =>
            `<tr><td style="padding:6px 0;color:#78716c;width:40%;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:6px 0;font-weight:bold;"><bdi>${escapeHtml(value)}</bdi></td></tr>`,
        )
        .join('')}</table>`
    : ''
}${
    block.text
      ? `<div style="margin:0 0 16px;padding:12px;background:#fafaf9;border:1px solid #e7e5e4;border-radius:8px;font-size:14px;line-height:1.6;"><p style="margin:0 0 4px;font-weight:bold;">${escapeHtml(block.title)}</p><p dir="auto" style="margin:0;">${escapeHtml(block.text).replace(/\r?\n/g, '<br>')}</p></div>`
      : ''
  }
<p style="margin:0 0 24px;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1c1917;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px;">${escapeHtml(linkLabel)}</a></p>
<p style="margin:0;font-size:12px;line-height:1.5;color:#78716c;">${escapeHtml(footer)}</p>
</div>
</body>
</html>`;

  return { subject: fullSubject, text, html };
}
