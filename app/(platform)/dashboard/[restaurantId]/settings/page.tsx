import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { BranchPicker } from '@/components/owner/branch-picker';
import { PageNotice } from '@/components/owner/page-notice';
import { PageHeader } from '@/components/ui/display';
import { restaurantUrl } from '@/lib/env';
import type { Locale } from '@/lib/i18n/config';
import { currencySymbol } from '@/lib/i18n/format';
import { branchParam } from '@/lib/owner/ids';
import { loadBranch, loadDashboard } from '@/lib/owner/load';
import { priceText } from '@/lib/validation/localized';
import { BranchForm } from './branch-form';
import { ProfileForm } from './profile-form';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ branch?: string; notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.settings');
  return { title: t('title') };
}

export default async function SettingsPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { branch: branchQuery, notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  const editableBranch = data.branches.some((b) => b.can_update);
  if (!data.can.restaurant_update && !editableBranch) notFound();
  const settings = editableBranch ? await loadBranch(restaurantId, branchParam(branchQuery)) : null;
  const t = await getTranslations('owner.settings');
  const locale = (await getLocale()) as Locale;
  const { restaurant } = data;

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      {settings ? (
        <BranchPicker branches={settings.branches} current={settings.branch.id} locale={locale} fallback={restaurant.default_locale} />
      ) : null}
      <PageNotice notice={notice} error={error} />
      <div className="space-y-6">
        {data.can.restaurant_update ? (
          <ProfileForm
            restaurantId={restaurantId}
            link={restaurantUrl(restaurant.slug)}
            defaults={{
              name: restaurant.name,
              description: restaurant.description,
              enabled_locales: restaurant.enabled_locales,
              default_locale: restaurant.default_locale,
              seo_title: restaurant.seo?.title ?? {},
              seo_description: restaurant.seo?.description ?? {},
            }}
          />
        ) : null}
        {settings && settings.can.update ? (
          <BranchForm
            restaurantId={restaurantId}
            branchId={settings.branch.id}
            locales={restaurant.enabled_locales}
            defaultLocale={restaurant.default_locale}
            currency={currencySymbol(restaurant.currency, locale)}
            defaults={{
              whatsapp_e164: settings.branch.whatsapp_e164,
              address: settings.branch.address,
              prep_minutes: String(settings.branch.prep_minutes),
              min_order: priceText(Number(settings.branch.min_order)),
              accepts_delivery: settings.branch.accepts_delivery,
              accepts_pickup: settings.branch.accepts_pickup,
            }}
          />
        ) : null}
      </div>
    </>
  );
}
