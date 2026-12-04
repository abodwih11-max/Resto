import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PublicModeBadge, SubscriptionBadge } from '@/components/status-badges';
import { buttonClasses, LinkButton } from '@/components/ui/button';
import { Alert, Badge, Card, CardBody, CardHeader, InfoRow, PageHeader } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { billingEventKey } from '@/lib/billing';
import { createServerSupabase } from '@/lib/db/server';
import type { RestaurantProfile } from '@/lib/db/types';
import { restaurantUrl, siteUrl } from '@/lib/env';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDateTime, formatDay, formatMoney, formatNumber, isolateLtr } from '@/lib/i18n/format';
import { getRestaurantProfile } from '@/lib/services/restaurants';
import { CancelForm, NoteForm, OwnerAccountActions, TrialForm } from './forms';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string; saved?: string }> };

async function loadProfile(id: string): Promise<RestaurantProfile> {
  if (!UUID.test(id)) notFound();
  const result = await getRestaurantProfile(await createServerSupabase(), id);
  if (!result.ok) throw new Error(`admin_get_restaurant failed: ${result.error.key}`);
  if (!result.data) notFound();
  return result.data;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return {};
  const result = await getRestaurantProfile(await createServerSupabase(), id);
  const locale = (await getLocale()) as Locale;
  return result.ok && result.data ? { title: pickLocalized(result.data.restaurant.name, locale) } : {};
}

export default async function RestaurantProfilePage({ params, searchParams }: Props) {
  const { id } = await params;
  await requireAdmin(`/admin/restaurants/${id}`);
  const query = await searchParams;
  const profile = await loadProfile(id);
  const { restaurant, subscription, main_branch: branch, stats } = profile;

  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const name = pickLocalized(restaurant.name, locale, restaurant.default_locale);
  const owners = profile.members.filter((m) => m.role === 'owner');
  const loginUrl = `${siteUrl().replace(/^https?:\/\//, '')}/login`;
  const money = (amount: number, currency = subscription?.currency ?? restaurant.currency) => formatMoney(amount, currency, locale);

  return (
    <>
      <PageHeader
        title={name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="ltr text-stone-600">/{restaurant.slug}</span>
            <SubscriptionBadge status={subscription?.status ?? null} />
            <PublicModeBadge mode={profile.public_mode} />
          </span>
        }
        back={
          <Link href="/admin/restaurants" className="text-sm text-stone-500 hover:text-stone-800">
            {t('nav.restaurants')}
          </Link>
        }
        actions={
          <>
            <a href={restaurantUrl(restaurant.slug)} target="_blank" rel="noreferrer" className={buttonClasses('outline')}>
              {t('admin.profile.openPage')}
            </a>
            <LinkButton href={`/admin/restaurants/${restaurant.id}/billing`} variant="secondary">
              {t('admin.profile.billing')}
            </LinkButton>
            <LinkButton href={`/admin/restaurants/${restaurant.id}/edit`} variant="secondary">
              {t('admin.profile.editInfo')}
            </LinkButton>
          </>
        }
      />

      {query.created ? (
        <Alert tone="success" className="mb-6" title={t(query.created === 'linked' ? 'admin.profile.createdLinked' : 'admin.profile.created')}>
          {t('admin.profile.loginInstructions', { url: isolateLtr(loginUrl) })}
        </Alert>
      ) : null}
      {query.saved ? (
        <Alert tone="success" className="mb-6">
          {t('admin.edit.saved')}
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader title={t('admin.profile.sectionInfo')} />
            <CardBody>
              <dl className="divide-y divide-stone-100">
                <InfoRow label={t('admin.profile.name')}>
                  <ul className="space-y-0.5">
                    {(['ar', 'he', 'en'] as const)
                      .filter((l) => restaurant.name[l])
                      .map((l) => (
                        <li key={l} lang={l} dir={l === 'en' ? 'ltr' : 'rtl'} className="text-start">
                          {restaurant.name[l]}
                        </li>
                      ))}
                  </ul>
                </InfoRow>
                <InfoRow label={t('admin.profile.link')}>
                  <a href={restaurantUrl(restaurant.slug)} target="_blank" rel="noreferrer" className="ltr text-brand-700 hover:underline">
                    {restaurantUrl(restaurant.slug).replace(/^https?:\/\//, '')}
                  </a>
                </InfoRow>
                <InfoRow label={t('admin.profile.languages')}>
                  <span className="flex flex-wrap gap-1.5">
                    {restaurant.enabled_locales.map((l) => (
                      <Badge key={l} tone={l === restaurant.default_locale ? 'violet' : 'neutral'}>
                        {t(`language.${l}`)}
                        {l === restaurant.default_locale ? ` · ${t('admin.profile.defaultLocale')}` : ''}
                      </Badge>
                    ))}
                  </span>
                </InfoRow>
                {branch ? (
                  <>
                    <InfoRow label={t('admin.profile.whatsapp')}>
                      <span className="ltr">{branch.whatsapp_e164}</span>
                    </InfoRow>
                    <InfoRow label={t('admin.profile.timezone')}>{branch.timezone}</InfoRow>
                  </>
                ) : null}
                <InfoRow label={t('admin.profile.branches')}>{formatNumber(profile.branches_count, locale)}</InfoRow>
                <InfoRow label={t('admin.profile.createdAt')}>
                  {formatDateTime(restaurant.created_at, locale)}
                  {restaurant.created_by_name ? ` · ${t('admin.profile.createdBy')}: ${restaurant.created_by_name}` : ''}
                </InfoRow>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('admin.profile.sectionTeam')} />
            <ul className="divide-y divide-stone-100">
              {profile.members.map((member) => (
                <li key={member.membership_id} className="space-y-3 px-4 py-4 sm:px-6" data-testid="member">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-stone-900">{member.full_name || member.username || member.email}</p>
                    <Badge tone={member.role === 'owner' ? 'violet' : 'neutral'}>{t(`roles.${member.role}`)}</Badge>
                  </div>
                  <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    <div className="flex gap-2">
                      <dt className="text-stone-500">{t('admin.profile.email')}:</dt>
                      <dd className="ltr truncate">{member.email}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-stone-500">{t('admin.profile.username')}:</dt>
                      <dd className="ltr">{member.username ?? t('common.none')}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-stone-500">{t('admin.profile.phone')}:</dt>
                      <dd className="ltr">{member.phone ?? t('common.none')}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="text-stone-500">{t('admin.profile.lastSignIn')}:</dt>
                      <dd>{member.last_sign_in_at ? formatDateTime(member.last_sign_in_at, locale) : t('admin.profile.neverSignedIn')}</dd>
                    </div>
                  </dl>
                  {member.role === 'owner' ? <OwnerAccountActions restaurantId={restaurant.id} userId={member.user_id} /> : null}
                </li>
              ))}
              {owners.length === 0 ? <li className="px-4 py-4 text-sm text-stone-500 sm:px-6">{t('admin.list.noOwner')}</li> : null}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title={t('admin.profile.sectionSubscription')}
              actions={
                <LinkButton href={`/admin/restaurants/${restaurant.id}/billing`} variant="outline" size="sm">
                  {t('admin.profile.manageBilling')}
                </LinkButton>
              }
            />
            <CardBody className="space-y-4">
              {subscription ? (
                <dl className="divide-y divide-stone-100">
                  <InfoRow label={t('admin.profile.status')}>
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <SubscriptionBadge status={subscription.status} />
                      <span className="text-xs text-stone-500">{t('admin.profile.since', { date: formatDateTime(subscription.status_changed_at, locale) })}</span>
                    </span>
                  </InfoRow>
                  <InfoRow label={t('admin.profile.plan')}>{pickLocalized(subscription.plan_name, locale)}</InfoRow>
                  <InfoRow label={t('admin.profile.setupFee')}>{money(subscription.setup_fee)}</InfoRow>
                  <InfoRow label={t('admin.profile.monthlyPrice')}>{money(subscription.monthly_price)}</InfoRow>
                  {Number(subscription.discount_percent) > 0 ? (
                    <InfoRow label={t('admin.profile.discount')}>{formatNumber(subscription.discount_percent, locale)}%</InfoRow>
                  ) : null}
                  {subscription.trial_ends_on ? <InfoRow label={t('admin.profile.trialEnds')}>{formatDay(subscription.trial_ends_on, locale)}</InfoRow> : null}
                  {subscription.current_period_end ? (
                    <InfoRow label={t('admin.profile.paidUntil')}>{formatDay(subscription.current_period_end, locale)}</InfoRow>
                  ) : null}
                  {subscription.overdue_since ? (
                    <InfoRow label={t('admin.profile.overdueSince')}>{formatDay(subscription.overdue_since, locale)}</InfoRow>
                  ) : null}
                </dl>
              ) : null}
              <p className="text-xs text-stone-500">
                {t(`publicMode.${profile.public_mode}Hint` as 'publicMode.liveHint' | 'publicMode.demoHint' | 'publicMode.offHint')}
              </p>
              {subscription?.status === 'pending_payment' ? <TrialForm restaurantId={restaurant.id} /> : null}
              {subscription && subscription.status !== 'cancelled' ? <CancelForm restaurantId={restaurant.id} /> : null}
            </CardBody>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader title={t('admin.profile.sectionInvoices')} />
              {profile.invoices.length === 0 ? (
                <CardBody className="text-sm text-stone-500">{t('admin.profile.noInvoices')}</CardBody>
              ) : (
                <ul className="divide-y divide-stone-100 text-sm">
                  {profile.invoices.map((invoice) => (
                    <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
                      <span className="ltr font-medium">#{invoice.invoice_no ?? '—'}</span>
                      <span>{money(invoice.total, invoice.currency)}</span>
                      <Badge tone={invoice.status === 'paid' ? 'green' : invoice.status === 'void' ? 'neutral' : 'amber'}>
                        {t(`admin.invoiceStatus.${invoice.status}`)}
                      </Badge>
                      {invoice.due_date ? (
                        <span className="w-full text-xs text-stone-500">
                          {t('admin.profile.dueDate')}: {formatDay(invoice.due_date, locale)}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <CardHeader title={t('admin.profile.sectionPayments')} />
              {profile.payments.length === 0 ? (
                <CardBody className="text-sm text-stone-500">{t('admin.profile.noPayments')}</CardBody>
              ) : (
                <ul className="divide-y divide-stone-100 text-sm">
                  {profile.payments.map((payment) => (
                    <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
                      <span className={payment.kind === 'reversal' ? 'text-red-700' : 'font-medium'}>{money(payment.amount, payment.currency)}</span>
                      <span className="text-stone-600">
                        {payment.kind === 'reversal' ? t('admin.profile.reversal') : t(`admin.paymentMethod.${payment.method}`)}
                      </span>
                      <span className="w-full text-xs text-stone-500">
                        {formatDateTime(payment.paid_at, locale)}
                        {payment.invoice_no ? ` · ${isolateLtr(`#${payment.invoice_no}`)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card>
            <CardHeader title={t('admin.profile.sectionHistory')} />
            <ol className="divide-y divide-stone-100 text-sm">
              {profile.billing_events.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-6">
                  <span className="font-medium text-stone-800">
                    {t(`admin.billingEvent.${billingEventKey(event.event)}`)}
                  </span>
                  {event.to_status ? <SubscriptionBadge status={event.to_status} /> : null}
                  <span className="text-xs text-stone-500">
                    {formatDateTime(event.created_at, locale)} · {event.actor_kind === 'system' ? t('admin.profile.system') : (event.actor_name ?? '')}
                  </span>
                </li>
              ))}
            </ol>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title={t('admin.profile.sectionStats')} />
            <CardBody>
              <dl className="grid grid-cols-2 gap-4">
                {(
                  [
                    ['categories', stats.categories],
                    ['products', stats.products],
                    ['orders30d', stats.orders_30d],
                    ['ordersTotal', stats.orders_total],
                    ['openTickets', stats.open_tickets],
                  ] as const
                ).map(([key, value]) => (
                  <div key={key}>
                    <dt className="text-xs text-stone-500">{t(`admin.profile.${key}`)}</dt>
                    <dd className="text-xl font-semibold text-stone-900">{formatNumber(value, locale)}</dd>
                  </div>
                ))}
                <div>
                  <dt className="text-xs text-stone-500">{t('admin.profile.aiCost')}</dt>
                  <dd className="text-xl font-semibold text-stone-900">{formatMoney(stats.ai_cost_month_usd, 'USD', locale)}</dd>
                </div>
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={t('admin.profile.sectionNotes')} description={t('admin.profile.notesHint')} />
            <CardBody className="space-y-4">
              <NoteForm restaurantId={restaurant.id} />
              {profile.notes.length === 0 ? (
                <p className="text-sm text-stone-500">{t('admin.profile.noNotes')}</p>
              ) : (
                <ul className="space-y-3" data-testid="notes">
                  {profile.notes.map((note) => (
                    <li key={note.id} className="rounded-lg bg-amber-50/60 px-3 py-2 ring-1 ring-amber-100">
                      <p className="text-sm whitespace-pre-line text-stone-800">{note.body}</p>
                      <p className="mt-1 text-xs text-stone-500">
                        {note.author_name ? `${note.author_name} · ` : ''}
                        {formatDateTime(note.created_at, locale)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
