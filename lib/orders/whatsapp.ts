// The ready-made WhatsApp message of an order, in the customer's language, and the wa.me link to
// the branch's number. Pure functions: the server builds the message from the receipt place_order
// returns, the confirmation page from the receipt without personal details.
import type { OrderReceipt } from '@/lib/db/types';
import { directionOf, pickLocalized } from '@/lib/i18n/config';
import { formatMoney, isolateLtr } from '@/lib/i18n/format';
import { nationalPhone, whatsappLinkNumber } from '@/lib/validation/phone';

/** A translator of the "storefront.whatsapp" messages (next-intl's t). */
export type Translate = (key: string, values?: Record<string, string | number>) => string;

// An invisible direction mark at the start of every line keeps numbers and "₪" in place in Arabic
// and Hebrew (right-to-left mark) and keeps Arabic names from flipping English lines (left-to-right
// mark).
const RLM = '‏';
const LRM = '‎';

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function buildOrderMessage(receipt: OrderReceipt, t: Translate, options: { phoneCountry?: string | null } = {}): string {
  const locale = receipt.locale;
  const money = (amount: number) => formatMoney(amount, receipt.currency, locale);
  const text = (value: Parameters<typeof pickLocalized>[0]) => pickLocalized(value, locale);
  const lines: string[] = [];

  lines.push(t('greeting', { number: receipt.order_no }));
  lines.push('');
  lines.push(t('customer', { name: oneLine(receipt.customer.name) }));
  const phone = receipt.customer.phone;
  if (phone) {
    // digits only read the same in every direction; an international number keeps its "+" in front
    const shown = options.phoneCountry ? nationalPhone(phone, options.phoneCountry) : phone;
    lines.push(t('phone', { phone: shown.startsWith('+') ? isolateLtr(shown) : shown }));
  }
  lines.push(t('type', { type: t(receipt.type) }));
  if (receipt.type === 'delivery') {
    if (receipt.zone) lines.push(t('zone', { zone: text(receipt.zone.name) }));
    if (receipt.customer.address) lines.push(t('address', { address: oneLine(receipt.customer.address) }));
  }

  lines.push('');
  lines.push(t('items'));
  for (const line of receipt.lines) {
    const name = line.variant_name ? `${text(line.product_name)} (${text(line.variant_name)})` : text(line.product_name);
    lines.push(t('line', { index: line.line_no, name, quantity: line.quantity, total: money(line.line_total) }));
    if (line.options.length > 0) {
      const list = line.options
        .map((o) => (Number(o.price) > 0 ? t('optionPrice', { name: text(o.addon_name), price: money(o.price) }) : text(o.addon_name)))
        .join(t('separator'));
      lines.push(`   ${t('options', { options: list })}`);
    }
    if (line.note) lines.push(`   ${t('note', { note: oneLine(line.note) })}`);
  }

  lines.push('');
  lines.push(t('subtotal', { amount: money(receipt.subtotal) }));
  if (Number(receipt.discount) > 0) lines.push(t('discount', { amount: money(receipt.discount) }));
  if (receipt.type === 'delivery') lines.push(t('deliveryFee', { amount: money(receipt.delivery_fee) }));
  lines.push(t('total', { amount: money(receipt.total) }));
  lines.push(t('payment', { method: t(receipt.payment_method === 'cash_on_delivery' ? 'cashOnDelivery' : 'cashAtPickup') }));
  if (receipt.customer.notes) lines.push(t('notes', { notes: oneLine(receipt.customer.notes) }));

  const mark = directionOf(locale) === 'rtl' ? RLM : LRM;
  return lines.map((line) => (line ? `${mark}${line}` : line)).join('\n');
}

/** https://wa.me/<international number without +>?text=<message> (UTF-8, percent-encoded). */
export function whatsappUrl(e164: string, text: string): string {
  return `https://wa.me/${whatsappLinkNumber(e164)}?text=${encodeURIComponent(text)}`;
}
