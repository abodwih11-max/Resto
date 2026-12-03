import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ImagePicker } from '@/components/owner/image-picker';
import { InlineButton } from '@/components/owner/inline-button';
import { PageNotice } from '@/components/owner/page-notice';
import { PageHeader } from '@/components/ui/display';
import { Fieldset } from '@/components/ui/form';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { mediaUrl } from '@/lib/media';
import { loadDashboard } from '@/lib/owner/load';
import { brandingInput } from '@/lib/validation/branding';
import { removeBrandingImageAction, uploadBrandingImageAction } from './actions';
import { BrandingForm } from './branding-form';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.branding');
  return { title: t('title') };
}

export default async function BrandingPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  if (!data.can.branding_write) notFound();
  const t = await getTranslations('owner.branding');
  const locale = (await getLocale()) as Locale;
  const logo = mediaUrl(data.branding?.logo_path);
  const cover = mediaUrl(data.branding?.cover_path);

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      <PageNotice notice={notice} error={error} />
      <div className="mb-6 grid gap-6 md:grid-cols-2">
        <Fieldset legend={t('logo')} description={t('logoHint')}>
          {logo ? (
            <Image src={logo} alt={t('logo')} width={96} height={96} unoptimized className="size-24 rounded-xl border border-stone-200 bg-stone-50 object-contain" data-testid="logo-image" />
          ) : null}
          <div className="flex flex-wrap items-start gap-2">
            <ImagePicker
              name="logo-file"
              label={logo ? t('replaceLogo') : t('uploadLogo')}
              action={uploadBrandingImageAction.bind(null, restaurantId, 'logo')}
            />
            {logo ? (
              <form action={removeBrandingImageAction.bind(null, restaurantId, 'logo')}>
                <InlineButton className="text-red-700">{t('remove')}</InlineButton>
              </form>
            ) : null}
          </div>
        </Fieldset>
        <Fieldset legend={t('cover')} description={t('coverHint')}>
          {cover ? (
            <Image src={cover} alt={t('cover')} width={480} height={160} unoptimized className="aspect-[3/1] w-full rounded-xl border border-stone-200 bg-stone-50 object-cover" />
          ) : null}
          <div className="flex flex-wrap items-start gap-2">
            <ImagePicker
              name="cover-file"
              label={cover ? t('replaceCover') : t('uploadCover')}
              action={uploadBrandingImageAction.bind(null, restaurantId, 'cover')}
            />
            {cover ? (
              <form action={removeBrandingImageAction.bind(null, restaurantId, 'cover')}>
                <InlineButton className="text-red-700">{t('remove')}</InlineButton>
              </form>
            ) : null}
          </div>
        </Fieldset>
      </div>
      <BrandingForm
        restaurantId={restaurantId}
        initial={brandingInput(data.branding)}
        restaurantName={pickLocalized(data.restaurant.name, locale, data.restaurant.default_locale)}
        logoUrl={logo}
      />
    </>
  );
}
