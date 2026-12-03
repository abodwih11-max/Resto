import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ConfirmationActions } from '@/components/storefront/confirmation-actions';
import { LiveStatus } from '@/components/storefront/live-status';
import { Photo } from '@/components/storefront/photo';
import { createVisitorSupabase } from '@/lib/db/server';
import type { OrderReceipt } from '@/lib/db/types';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatMoney } from '@/lib/i18n/format';
import { knownReason } from '@/lib/orders/board';
import { buildOrderMessage, whatsappUrl } from '@/lib/orders/whatsapp';
import { getOrderConfirmation } from '@/lib/services/orders';
import { loadStorefront } from '@/lib/services/storefront';
import { pageLanguage, storefrontPath } from '@/lib/storefront/paths';
import { menuView } from '@/lib/storefront/view';
import { countryCodeOf } from '@/lib/validation/phone';

// The customer's order page (/abu-ali/order/<token>): the last step before WhatsApp. Never cached
// (the status changes) and never indexed; it shows no phone number or address of the customer.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

type Params = Promise<{ locale: string; slug: string; token: string }>;

export default async function OrderPage({ params }: { params: Params }) {
  const { locale: param, slug, token } = await params;
  const data = await loadStorefront(slug);
  const language = data ? pageLanguage(param, data.restaurant) : null;
  if (!data || !language) notFound();
  setRequestLocale(language.locale);
  const receipt = await getOrderConfirmation(createVisitorSupabase(), token);
  if (!receipt || receipt.restaurant.slug !== data.restaurant.slug) notFound();

  const locale = language.locale;
  const view = menuView(data, locale);
  const t = await getTranslations('storefront');
  const w = await getTranslations({ locale: receipt.locale, namespace: 'storefront.whatsapp' });
  const message = buildOrderMessage(receipt, (key, values) => w(key as Parameters<typeof w>[0], values), {
    phoneCountry: countryCodeOf(receipt.branch.whatsapp_e164),
  });
  const money = (amount: number) => formatMoney(amount, receipt.currency, locale);
  const home = storefrontPath({ slug: data.restaurant.slug, default_locale: data.restaurant.default_locale }, locale);
  const number = String(receipt.order_no);

  return (
    <main className="mx-auto max-w-lg px-4 pb-16 pt-6">
      <a href={home} className="flex items-center gap-3">
        {view.restaurant.logo ? (
          <Photo src={view.restaurant.logo} alt="" width={96} height={96} loading="eager" className="size-12 rounded-xl object-cover" />
        ) : null}
        <span className="font-bold">{view.restaurant.name}</span>
      </a>

      <section className="mt-6 space-y-4" aria-labelledby="order-title">
        <div className="grid size-14 place-items-center rounded-full bg-emerald-100 text-2xl text-emerald-700" aria-hidden>
          ✓
        </div>
        <h1 id="order-title" className="text-2xl font-bold leading-tight" data-testid="order-title">
          {receipt.is_demo ? t('confirmation.demoTitle', { number }) : t('confirmation.title', { number })}
        </h1>
        <p className="text-sf-muted">{receipt.is_demo ? t('confirmation.demo') : t('confirmation.lead')}</p>
        <ConfirmationActions
          token={token}
          fallback={{ text: message, url: receipt.is_demo ? null : whatsappUrl(receipt.branch.whatsapp_e164, message) }}
          restaurantPhone={receipt.branch.whatsapp_e164}
          demo={receipt.is_demo}
          stats={{ restaurantId: data.restaurant.id, branchId: receipt.branch.id }}
        />
      </section>

      <OrderDetails receipt={receipt} token={token} locale={locale} money={money} t={t} />

      <a href={home} className="mt-8 block text-center font-semibold text-sf-accent underline-offset-4 hover:underline">
        {t('confirmation.back')}
      </a>
    </main>
  );
}

function OrderDetails({ receipt, token, locale, money, t }: {
  receipt: OrderReceipt;
  token: string;
  locale: Locale;
  money: (amount: number) => string;
  t: Awaited<ReturnType<typeof getTranslations<'storefront'>>>;
}) {
  const text = (value: Parameters<typeof pickLocalized>[0]) => pickLocalized(value, locale);
  return (
    <section className="mt-8 space-y-4 rounded-2xl bg-sf-surface p-4" aria-labelledby="order-details" data-testid="order-details">
      <div className="flex items-start justify-between gap-3">
        <h2 id="order-details" className="font-bold">
          {t('confirmation.details')}
        </h2>
        <LiveStatus token={token} status={receipt.status} reason={knownReason(receipt.cancel_reason)} />
      </div>
      <ul className="space-y-3">
        {receipt.lines.map((line) => (
          <li key={line.line_no} className="flex justify-between gap-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium">
                <span className="tabular-nums">{line.quantity}</span> × {text(line.product_name)}
                {line.variant_name ? <span className="text-sf-muted"> · {text(line.variant_name)}</span> : null}
              </p>
              {line.options.length > 0 ? <p className="text-sf-muted">{line.options.map((o) => text(o.addon_name)).join(' · ')}</p> : null}
              {line.note ? <p className="text-sf-muted">{t('cart.note', { note: line.note })}</p> : null}
            </div>
            <span className="shrink-0 font-medium">{money(Number(line.line_total))}</span>
          </li>
        ))}
      </ul>
      <dl className="space-y-1.5 border-t border-sf-line pt-3 text-sm">
        <Row label={t('checkout.subtotal')} value={money(Number(receipt.subtotal))} />
        {receipt.type === 'delivery' ? <Row label={t('checkout.deliveryFee')} value={money(Number(receipt.delivery_fee))} /> : null}
        <Row label={t('checkout.total')} value={money(Number(receipt.total))} strong />
        <Row
          label={t('checkout.how')}
          value={receipt.type === 'delivery' && receipt.zone ? `${t('checkout.delivery')} · ${text(receipt.zone.name)}` : t(`checkout.${receipt.type}`)}
        />
        <Row label={t('checkout.payment')} value={t(receipt.payment_method === 'cash_on_delivery' ? 'checkout.cashOnDelivery' : 'checkout.cashAtPickup')} />
      </dl>
    </section>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'flex justify-between gap-3 text-base font-bold' : 'flex justify-between gap-3'}>
      <dt className={strong ? undefined : 'text-sf-muted'}>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
