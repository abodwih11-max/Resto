import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { restaurantUrlPrefix } from '@/lib/env';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatMoney } from '@/lib/i18n/format';
import { listPlans } from '@/lib/services/restaurants';
import { NewRestaurantForm } from './new-restaurant-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.new');
  return { title: t('title') };
}

export default async function NewRestaurantPage() {
  await requireAdmin('/admin/restaurants/new');
  const plans = await listPlans(await createServerSupabase());
  if (!plans.ok) throw new Error(`admin_list_plans failed: ${plans.error.key}`);

  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const options = plans.data.map((plan) => ({
    code: plan.code,
    label: t('admin.form.planOption', {
      name: pickLocalized(plan.name, locale),
      setup: formatMoney(plan.setup_fee, plan.currency, locale),
      monthly: formatMoney(plan.monthly_price, plan.currency, locale),
    }),
  }));

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={t('admin.new.title')}
        description={t('admin.new.description')}
        back={
          <Link href="/admin/restaurants" className="text-sm text-stone-500 hover:text-stone-800">
            {t('nav.restaurants')}
          </Link>
        }
      />
      <NewRestaurantForm plans={options} urlPrefix={restaurantUrlPrefix()} />
    </div>
  );
}
