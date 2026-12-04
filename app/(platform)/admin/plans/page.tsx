import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { Badge, Card, CardBody, CardHeader, EmptyState, PageHeader } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { amountText } from '@/lib/billing';
import { createServerSupabase } from '@/lib/db/server';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { currencySymbol, formatMoney } from '@/lib/i18n/format';
import { listPlansOverview } from '@/lib/services/billing';
import { NEW_PLAN, PlanForm } from './forms';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.plans');
  return { title: t('title') };
}

export default async function PlansPage() {
  await requireAdmin('/admin/plans');
  const t = await getTranslations('admin.plans');
  const locale = (await getLocale()) as Locale;
  const result = await listPlansOverview(await createServerSupabase());
  if (!result.ok) throw new Error(`admin_plans_overview failed: ${result.error.key}`);
  const plans = result.data;
  const sign = currencySymbol('ILS', locale);

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="mb-6">
        <PlanForm planId={null} defaults={NEW_PLAN} openLabel={t('new')} currencySign={sign} />
      </div>
      {plans.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {plans.map((plan) => {
            const money = (value: number) => formatMoney(value, plan.currency, locale);
            return (
              <Card key={plan.id} data-testid="plan" data-code={plan.code}>
                <CardHeader
                  title={pickLocalized(plan.name, locale)}
                  description={<span className="ltr">{plan.code}</span>}
                  actions={
                    <>
                      {plan.is_public ? <Badge tone="blue">{t('public')}</Badge> : null}
                      <Badge tone={plan.is_active ? 'green' : 'neutral'}>{plan.is_active ? t('active') : t('withdrawn')}</Badge>
                    </>
                  }
                />
                <CardBody className="space-y-4">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                    <div>
                      <dt className="text-stone-500">{t('monthlyPrice')}</dt>
                      <dd className="font-semibold text-stone-900" data-testid="plan-monthly">{money(plan.monthly_price)}</dd>
                    </div>
                    <div>
                      <dt className="text-stone-500">{t('setupFee')}</dt>
                      <dd className="font-semibold text-stone-900">{money(plan.setup_fee)}</dd>
                    </div>
                    {plan.yearly_price !== null ? (
                      <div>
                        <dt className="text-stone-500">{t('yearlyPrice')}</dt>
                        <dd className="font-semibold text-stone-900">{money(plan.yearly_price)}</dd>
                      </div>
                    ) : null}
                    <div>
                      <dt className="text-stone-500">{t('trialDays')}</dt>
                      <dd>{t('days', { count: plan.trial_days, shown: String(plan.trial_days) })}</dd>
                    </div>
                    <div>
                      <dt className="text-stone-500">{t('delays')}</dt>
                      <dd>{t('delaysValue', { overdue: String(plan.overdue_days), grace: String(plan.grace_days) })}</dd>
                    </div>
                    <div>
                      <dt className="text-stone-500">{t('restaurants')}</dt>
                      <dd data-testid="plan-restaurants">{String(plan.subscriptions)}</dd>
                    </div>
                  </dl>
                  <PlanForm
                    planId={plan.id}
                    openLabel={t('edit')}
                    currencySign={sign}
                    defaults={{
                      code: plan.code,
                      name_ar: plan.name.ar ?? '',
                      name_he: plan.name.he ?? '',
                      name_en: plan.name.en ?? '',
                      setup_fee: amountText(plan.setup_fee),
                      monthly_price: amountText(plan.monthly_price),
                      yearly_price: plan.yearly_price === null ? '' : amountText(plan.yearly_price),
                      trial_days: String(plan.trial_days),
                      overdue_days: String(plan.overdue_days),
                      grace_days: String(plan.grace_days),
                      ai_monthly_limit_usd: amountText(plan.ai_monthly_limit_usd),
                      is_public: plan.is_public,
                      is_active: plan.is_active,
                    }}
                  />
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
