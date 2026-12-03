'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { CheckoutField, OrderErrorKey } from '@/lib/errors';
import { checkoutProblems, orderRequest, type OrderResponse } from '@/lib/orders/checkout';
import {
  deliveryFeeCents,
  fromCents,
  MAX_ORDER_NOTES,
  minimumCents,
  orderTypes,
  type OrderType,
} from '@/lib/storefront/cart';
import { loadCustomer, saveCustomer, saveOrderMessage } from '@/lib/storefront/memory';
import { orderPath } from '@/lib/storefront/paths';
import { canOrder, type BranchState } from '@/lib/storefront/status';
import type { BranchView, MenuView } from '@/lib/storefront/view';
import { cn } from '@/lib/utils';
import { CUSTOMER_PHONE_COUNTRIES } from '@/lib/validation/phone';
import type { Cart } from './hooks';
import { Quantity } from './quantity';
import { CloseButton, Sheet } from './sheet';

type Props = {
  open: boolean;
  onClose: () => void;
  view: MenuView;
  branch: BranchView;
  cart: Cart;
  state: BranchState;
  stateText: string;
  money: (amount: number) => string;
};

/** The cart and the order form in one sheet: the fewest taps from "View cart" to WhatsApp. */
export function CheckoutSheet(props: Props) {
  // mounted at the first opening (it reads what this browser remembers), then kept while closed
  const [opened, setOpened] = useState(false);
  if (props.open && !opened) setOpened(true);
  return (
    <Sheet open={props.open} onClose={props.onClose} labelledBy="checkout-title" testId="checkout-sheet" keepMounted>
      {opened ? <Checkout {...props} /> : null}
    </Sheet>
  );
}

type Failure = Extract<OrderResponse, { ok: false }> & { names?: string[] };

function Checkout({ onClose, view, branch, cart, state, stateText, money }: Props) {
  const t = useTranslations('storefront');
  const router = useRouter();
  const ids = useId();
  const restaurantId = view.restaurant.id;
  const types = orderTypes(branch);
  const [remembered] = useState(() => loadCustomer(restaurantId));

  const [type, setType] = useState<OrderType | null>(() =>
    remembered?.type && types.includes(remembered.type) ? remembered.type : (types[0] ?? null),
  );
  const [zoneId, setZoneId] = useState<string | null>(() => {
    if (remembered?.zoneId && branch.zones.some((z) => z.id === remembered.zoneId)) return remembered.zoneId;
    return branch.zones.length === 1 ? branch.zones[0]!.id : null;
  });
  const [address, setAddress] = useState(remembered?.address ?? '');
  const [name, setName] = useState(remembered?.name ?? '');
  const [phone, setPhone] = useState(remembered?.phone ?? '');
  const [phoneCountry, setPhoneCountry] = useState(remembered?.phoneCountry || branch.phoneCountry);
  const [notes, setNotes] = useState('');
  const [remember, setRemember] = useState(true);
  const [website, setWebsite] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CheckoutField, OrderErrorKey>>>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState(false);
  const [placed, setPlaced] = useState(false);
  const requestId = useRef<string | null>(null);

  const delivery = type === 'delivery';
  const feeCents = type ? deliveryFeeCents(branch, type, zoneId) : 0;
  const minCents = type ? minimumCents(branch, type, zoneId) : 0;
  const missingCents = Math.max(0, minCents - cart.subtotalCents);
  const totalCents = cart.subtotalCents + feeCents;
  const open = canOrder(state);
  const countries = [...new Set([branch.phoneCountry, ...CUSTOMER_PHONE_COUNTRIES])];
  const blocked = !open || type === null || cart.lines.length === 0 || missingCents > 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (blocked || pending || type === null) return;
    const input = { type, zoneId, name, phone, phoneCountry, address, notes };
    const problems = checkoutProblems(input);
    setFieldErrors(problems);
    if (Object.keys(problems).length > 0) {
      setFailure(null);
      const first = Object.keys(problems)[0];
      document.getElementById(`${ids}-${first}`)?.focus();
      return;
    }
    setPending(true);
    setFailure(null);
    requestId.current ??= newRequestId();
    const lines = cart.lines;
    const body = orderRequest({
      requestId: requestId.current,
      restaurantSlug: view.restaurant.slug,
      branchId: branch.id,
      locale: view.locale,
      input,
      lines: lines.map((l) => l.line),
      website,
    });
    let result: OrderResponse;
    try {
      const response = await fetch('/api/v1/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      result = (await response.json()) as OrderResponse;
    } catch {
      result = { ok: false, error: 'NETWORK' };
    }
    if (!result.ok) {
      setFailure({ ...result, names: lines.map((l) => l.product.name) });
      setFieldErrors(result.fields ?? {});
      setPending(false);
      return;
    }
    saveOrderMessage(result.order.token, result.whatsapp);
    saveCustomer(restaurantId, remember ? { name, phone, phoneCountry, address, zoneId, type } : null);
    requestId.current = null;
    setPlaced(true);
    cart.clear();
    router.push(orderPath({ slug: view.restaurant.slug, default_locale: view.restaurant.defaultLocale }, view.locale, result.order.token));
  }

  const fieldError = (field: CheckoutField) => (fieldErrors[field] ? t(`errors.${fieldErrors[field]}`) : null);

  if (placed) {
    return (
      <div className="grid min-h-48 place-items-center p-8 text-center" role="status">
        <p className="font-semibold">{t('checkout.submitting')}</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-h-[inherit] flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-sf-line px-4 py-3">
        <h2 id="checkout-title" className="text-lg font-bold">
          {t('cart.title')}
        </h2>
        <CloseButton label={t('product.close')} onClick={onClose} />
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {cart.lines.length === 0 ? (
          <p className="py-6 text-center text-sf-muted">{t('cart.empty')}</p>
        ) : (
          <ul className="divide-y divide-sf-line" data-testid="cart-lines">
            {cart.lines.map(({ line, product, variantName, addons, totalCents: lineTotal }) => (
              <li key={line.key} className="flex gap-3 py-3 first:pt-0" data-testid="cart-line">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-semibold leading-snug">
                    {product.name}
                    {variantName ? <span className="font-normal text-sf-muted"> · {variantName}</span> : null}
                  </p>
                  {addons.length > 0 ? <p className="text-sm text-sf-muted">{addons.map((a) => a.name).join(' · ')}</p> : null}
                  {line.note ? <p className="text-sm text-sf-muted">{t('cart.note', { note: line.note })}</p> : null}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <Quantity
                      size="sm"
                      min={0}
                      value={line.quantity}
                      onChange={(quantity) => cart.setQuantity(line.key, quantity)}
                      lessLabel={line.quantity === 1 ? t('cart.remove', { name: product.name }) : t('cart.less', { name: product.name })}
                      moreLabel={t('cart.more', { name: product.name })}
                    />
                    <span className="font-semibold">{money(fromCents(lineTotal))}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={onClose} className="text-sm font-semibold text-sf-accent underline-offset-4 hover:underline">
          {t('cart.addMore')}
        </button>

        {types.length === 0 ? (
          <p className="rounded-xl bg-sf-surface p-3 text-sm">{t('info.noOrders')}</p>
        ) : (
          <fieldset className="space-y-3">
            <legend className="mb-2 font-semibold">{t('checkout.how')}</legend>
            {types.length > 1 ? (
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t('checkout.how')}>
                {types.map((option) => (
                  <label
                    key={option}
                    className={cn(
                      'sf-button flex min-h-12 cursor-pointer items-center justify-center border px-3 text-center text-sm font-semibold',
                      type === option ? 'border-sf-primary bg-sf-primary text-sf-on-primary' : 'border-sf-line',
                    )}
                  >
                    <input type="radio" name="type" value={option} checked={type === option} onChange={() => setType(option)} className="sr-only" />
                    {t(`checkout.${option}`)}
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-sm font-medium">{t(`checkout.${types[0]!}`)}</p>
            )}

            {delivery ? (
              <>
                <Field id={`${ids}-zone_id`} label={t('checkout.zone')} error={fieldError('zone_id')}>
                  <select
                    id={`${ids}-zone_id`}
                    value={zoneId ?? ''}
                    onChange={(event) => setZoneId(event.target.value || null)}
                    aria-invalid={fieldErrors.zone_id ? true : undefined}
                    className={control}
                  >
                    <option value="">{t('checkout.chooseZone')}</option>
                    {branch.zones.map((zone) => (
                      <option key={zone.id} value={zone.id}>
                        {zone.fee > 0 ? t('checkout.zoneFee', { name: zone.name, fee: money(zone.fee) }) : t('checkout.zoneFree', { name: zone.name })}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id={`${ids}-address`} label={t('checkout.address')} error={fieldError('address')}>
                  <textarea
                    id={`${ids}-address`}
                    value={address}
                    rows={2}
                    maxLength={300}
                    autoComplete="street-address"
                    placeholder={t('checkout.addressHint')}
                    onChange={(event) => setAddress(event.target.value)}
                    aria-invalid={fieldErrors.address ? true : undefined}
                    className={cn(control, 'h-auto py-2')}
                  />
                </Field>
              </>
            ) : null}
          </fieldset>
        )}

        <fieldset className="space-y-3">
          <legend className="mb-2 font-semibold">{t('checkout.you')}</legend>
          <Field id={`${ids}-customer_name`} label={t('checkout.name')} error={fieldError('customer_name')}>
            <input
              id={`${ids}-customer_name`}
              value={name}
              maxLength={60}
              autoComplete="name"
              onChange={(event) => setName(event.target.value)}
              aria-invalid={fieldErrors.customer_name ? true : undefined}
              className={control}
            />
          </Field>
          <Field id={`${ids}-customer_phone`} label={t('checkout.phone')} hint={t('checkout.phoneHint')} error={fieldError('customer_phone')}>
            <div className="flex gap-2" dir="ltr">
              <select
                aria-label={t('checkout.country')}
                value={phoneCountry}
                onChange={(event) => setPhoneCountry(event.target.value)}
                className={cn(control, 'w-24 shrink-0')}
              >
                {countries.map((code) => (
                  <option key={code} value={code}>
                    +{code}
                  </option>
                ))}
              </select>
              <input
                id={`${ids}-customer_phone`}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                maxLength={20}
                placeholder="05X XXX XXXX"
                onChange={(event) => setPhone(event.target.value)}
                aria-invalid={fieldErrors.customer_phone ? true : undefined}
                aria-describedby={`${ids}-customer_phone-hint`}
                className={control}
              />
            </div>
          </Field>
          <Field id={`${ids}-notes`} label={t('checkout.notes')} error={fieldError('notes')}>
            <textarea
              id={`${ids}-notes`}
              value={notes}
              rows={2}
              maxLength={MAX_ORDER_NOTES}
              placeholder={t('checkout.notesHint')}
              onChange={(event) => setNotes(event.target.value)}
              aria-invalid={fieldErrors.notes ? true : undefined}
              className={cn(control, 'h-auto py-2')}
            />
          </Field>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="size-5 accent-[var(--sf-primary)]" />
            {t('checkout.remember')}
          </label>
          {/* robots fill every field; people never see this one */}
          <div aria-hidden className="absolute -start-[10000px] top-0 h-px w-px overflow-hidden">
            <label>
              Website
              <input name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
            </label>
          </div>
        </fieldset>

        <dl className="space-y-2 rounded-xl bg-sf-surface p-4 text-sm" data-testid="checkout-summary">
          <Row label={t('checkout.subtotal')}>{money(fromCents(cart.subtotalCents))}</Row>
          {delivery ? <Row label={t('checkout.deliveryFee')}>{zoneId ? money(fromCents(feeCents)) : '—'}</Row> : null}
          <Row label={t('checkout.payment')}>{t(delivery ? 'checkout.cashOnDelivery' : 'checkout.cashAtPickup')}</Row>
          <div className="flex items-center justify-between gap-3 border-t border-sf-line pt-2 text-base font-bold">
            <dt>{t('checkout.total')}</dt>
            <dd data-testid="checkout-total">{money(fromCents(totalCents))}</dd>
          </div>
        </dl>
      </div>

      <div className="space-y-2 border-t border-sf-line p-4">
        {!open ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900" role="status">
            {stateText}
          </p>
        ) : null}
        {open && cart.lines.length > 0 && missingCents > 0 ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900" role="status">
            {t('checkout.belowMinimum', { minimum: money(fromCents(minCents)), missing: money(fromCents(missingCents)) })}
          </p>
        ) : null}
        {failure ? (
          <p className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700" role="alert" data-testid="checkout-error">
            {failureText(failure, t)}
          </p>
        ) : Object.keys(fieldErrors).length > 0 ? (
          <p className="text-sm font-medium text-red-600" role="alert">
            {t('checkout.fix')}
          </p>
        ) : null}
        {view.mode === 'demo' ? <p className="text-xs text-sf-muted">{t('demo.note')}</p> : null}
        <button
          type="submit"
          disabled={blocked || pending}
          className="sf-button flex h-13 w-full items-center justify-center gap-2 bg-sf-primary px-4 text-base font-bold text-sf-on-primary disabled:opacity-50"
          data-testid="place-order"
        >
          {pending ? t('checkout.submitting') : `${t('checkout.submit')} · ${money(fromCents(totalCents))}`}
        </button>
        <p className="text-center text-xs text-sf-muted">{t('checkout.howItWorks')}</p>
      </div>
    </form>
  );
}

type Translator = ReturnType<typeof useTranslations<'storefront'>>;

/**
 * Identifies one checkout attempt, so a retry after a lost connection returns the same order
 * instead of a second one. crypto.randomUUID needs https; getRandomValues works everywhere.
 */
function newRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const LINE_ERRORS: OrderErrorKey[] = ['ITEM_UNAVAILABLE', 'VARIANT_REQUIRED', 'INVALID_VARIANT', 'INVALID_OPTIONS', 'INVALID_QUANTITY', 'NOTE_TOO_LONG'];

function failureText(failure: Failure, t: Translator): string {
  const problem = t(`errors.${failure.error}`);
  const line = failure.detail?.line;
  const name = line ? failure.names?.[line - 1] : undefined;
  return name && LINE_ERRORS.includes(failure.error) ? t('checkout.lineProblem', { name, problem }) : problem;
}

const control =
  'block h-12 w-full min-w-0 rounded-xl border border-sf-line bg-sf-bg px-3 text-base text-sf-text placeholder:text-sf-muted ' +
  'focus:border-sf-accent focus:outline-none aria-invalid:border-red-500';

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error: string | null; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-sf-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm font-medium text-red-600" data-testid="field-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-sf-muted">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
