import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/display';
import { requireAdmin } from '@/lib/auth/context';
import { createServerSupabase } from '@/lib/db/server';
import { restaurantUrlPrefix } from '@/lib/env';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { getRestaurantProfile } from '@/lib/services/restaurants';
import { EditRestaurantForm } from './edit-form';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('admin.edit');
  return { title: t('title') };
}

type Props = { params: Promise<{ id: string }> };

export default async function EditRestaurantPage({ params }: Props) {
  const { id } = await params;
  await requireAdmin(`/admin/restaurants/${id}/edit`);
  if (!UUID.test(id)) notFound();
  const result = await getRestaurantProfile(await createServerSupabase(), id);
  if (!result.ok) throw new Error(`admin_get_restaurant failed: ${result.error.key}`);
  if (!result.data) notFound();
  const { restaurant, main_branch: branch } = result.data;

  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const defaults: Record<string, string | string[]> = {
    name_ar: restaurant.name.ar ?? '',
    name_he: restaurant.name.he ?? '',
    name_en: restaurant.name.en ?? '',
    slug: restaurant.slug,
    default_locale: restaurant.default_locale,
    enabled_locales: restaurant.enabled_locales,
    whatsapp_e164: branch?.whatsapp_e164 ?? '',
    timezone: branch?.timezone ?? 'Asia/Jerusalem',
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={t('admin.edit.title')}
        description={pickLocalized(restaurant.name, locale, restaurant.default_locale)}
        back={
          <Link href={`/admin/restaurants/${id}`} className="text-sm text-stone-500 hover:text-stone-800">
            {pickLocalized(restaurant.name, locale, restaurant.default_locale)}
          </Link>
        }
      />
      <EditRestaurantForm restaurantId={id} defaults={defaults} urlPrefix={restaurantUrlPrefix()} />
    </div>
  );
}
