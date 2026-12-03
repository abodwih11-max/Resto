import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { PrintButton } from '@/components/owner/print-button';
import { buttonClasses } from '@/components/ui/button';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/display';
import { restaurantUrl } from '@/lib/env';
import { directionOf, pickLocalized } from '@/lib/i18n/config';
import { mediaUrl } from '@/lib/media';
import { ownerPath } from '@/lib/owner/ids';
import { loadDashboard } from '@/lib/owner/load';
import { qrSource, qrSvg, qrTarget } from '@/lib/owner/qr';
import { QR_SOURCES } from '@/lib/storefront/events';
import { cn } from '@/lib/utils';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ src?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.qr');
  return { title: t('title') };
}

// The restaurant's QR codes: one per place it is used (tables, posters, flyers), so statistics show
// where visits come from. A printable card (the browser's print window also saves it as a PDF, with
// the Arabic and Hebrew text drawn correctly) and a large PNG for the restaurant's own designs.
export default async function QrPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { src } = await searchParams;
  const data = await loadDashboard(restaurantId);
  const t = await getTranslations('owner.qr');
  const source = qrSource(src);
  const target = qrTarget(data.restaurant.slug, source);
  const svg = await qrSvg(target);
  const shortUrl = restaurantUrl(data.restaurant.slug).replace(/^https?:\/\//, '');
  const main = data.restaurant.default_locale;
  const languages = [main, ...data.restaurant.enabled_locales.filter((l) => l !== main)];
  const captions = await Promise.all(
    languages.map(async (language) => ({
      language,
      text: (await getTranslations({ locale: language, namespace: 'owner.qr' }))('card.scan'),
    })),
  );
  const logo = mediaUrl(data.branding?.logo_path ?? null);

  return (
    <>
      <PageHeader title={t('title')} description={t('intro')} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title={t('where.title')} description={t('where.intro')} />
            <CardBody>
              <nav aria-label={t('where.title')} className="flex flex-wrap gap-2" data-testid="qr-sources">
                {QR_SOURCES.map((option) => (
                  <Link
                    key={option}
                    href={ownerPath(restaurantId, 'qr', { src: option })}
                    aria-current={option === source ? 'page' : undefined}
                    className={cn(
                      'rounded-full border px-3 py-1 text-sm',
                      option === source ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-300 text-stone-700 hover:bg-stone-100',
                    )}
                  >
                    {t(`where.options.${option}`)}
                  </Link>
                ))}
              </nav>
              <p className="mt-4 text-xs text-stone-500">{t('where.address')}</p>
              <p className="mt-1 break-all text-sm text-stone-800" data-testid="qr-target">
                <span dir="ltr">{target}</span>
              </p>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={t('use.title')} />
            <CardBody className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <a
                  href={`${ownerPath(restaurantId, 'qr/png')}?src=${source}`}
                  download
                  className={buttonClasses('primary', 'md')}
                  data-testid="qr-download"
                >
                  {t('use.download')}
                </a>
                <PrintButton label={t('use.print')} className="h-10 px-4" />
              </div>
              <p className="text-sm text-stone-600">{t('use.printHint')}</p>
              <p className="text-sm text-stone-600">{t('use.testHint')}</p>
            </CardBody>
          </Card>
        </div>

        <section aria-label={t('card.label')} className="min-w-0">
          <div
            className="print-area mx-auto w-full max-w-sm rounded-2xl border border-stone-200 bg-white p-6 text-center shadow-xs print:max-w-[11cm] print:border-stone-300 print:shadow-none"
            data-testid="qr-card"
          >
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- printed as is, no image optimization needed
              <img src={logo} alt="" className="mx-auto mb-3 size-16 rounded-xl object-cover" />
            ) : null}
            <p className="text-xl font-bold text-stone-900" dir={directionOf(main)}>
              {pickLocalized(data.restaurant.name, main)}
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element -- an SVG made on the server */}
            <img
              src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
              alt={t('card.alt', { address: shortUrl })}
              className="mx-auto my-4 aspect-square w-full max-w-64"
              data-testid="qr-image"
            />
            {captions.map(({ language, text }, i) => (
              <p
                key={language}
                lang={language}
                dir={directionOf(language)}
                className={i === 0 ? 'text-base font-semibold text-stone-900' : 'text-sm text-stone-600'}
              >
                {text}
              </p>
            ))}
            <p className="mt-3 text-sm font-medium text-stone-700">
              <span dir="ltr">{shortUrl}</span>
            </p>
          </div>
          <p className="mt-2 text-center text-xs text-stone-500 print:hidden">{t('card.note')}</p>
        </section>
      </div>
    </>
  );
}
