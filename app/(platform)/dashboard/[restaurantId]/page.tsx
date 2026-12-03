import type { Metadata } from 'next';
import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { BranchStatus } from '@/components/owner/branch-status';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui/display';
import { restaurantUrl } from '@/lib/env';
import type { Locale } from '@/lib/i18n/config';
import { loadDashboard } from '@/lib/owner/load';
import { ownerPath } from '@/lib/owner/ids';
import { cn } from '@/lib/utils';

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.overview');
  return { title: t('title') };
}

// The restaurant's home: what is left to set up before the page can take orders, and how the
// main branch is doing right now.
export default async function OverviewPage({ params }: Props) {
  const { restaurantId } = await params;
  const data = await loadDashboard(restaurantId);
  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const main = data.branches.find((b) => b.is_main) ?? data.branches[0] ?? null;
  const { stats } = data;

  const steps = [
    data.can.menu_read && { key: 'categories', done: stats.categories > 0, href: ownerPath(restaurantId, 'menu') },
    data.can.menu_read && { key: 'products', done: stats.products > 0, href: ownerPath(restaurantId, 'menu') },
    data.can.menu_read && { key: 'photos', done: stats.products_with_images > 0, href: ownerPath(restaurantId, 'menu') },
    data.can.branding_write && { key: 'branding', done: Boolean(data.branding?.logo_path), href: ownerPath(restaurantId, 'branding') },
    main && { key: 'hours', done: stats.hours_days > 0, href: ownerPath(restaurantId, 'hours') },
    main && main.accepts_delivery && { key: 'zones', done: stats.active_zones > 0, href: ownerPath(restaurantId, 'delivery') },
  ].filter((s): s is { key: 'categories' | 'products' | 'photos' | 'branding' | 'hours' | 'zones'; done: boolean; href: string } => Boolean(s));
  const done = steps.filter((s) => s.done).length;
  const url = restaurantUrl(data.restaurant.slug);

  return (
    <>
      <PageHeader title={t('overview.title')} description={t('overview.intro')} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={t('overview.checklist')} description={t('overview.progress', { done, total: steps.length })} />
          <ol className="divide-y divide-stone-100" data-testid="checklist">
            {steps.map((step) => (
              <li key={step.key} className="flex items-start gap-3 px-4 py-3 sm:px-6">
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                    step.done ? 'bg-emerald-600 text-white' : 'border-2 border-stone-300 text-transparent',
                  )}
                >
                  ✓
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-stone-900">
                    {t(`overview.steps.${step.key}`)}
                    <span className="sr-only">{step.done ? ` — ${t('overview.doneLabel')}` : ''}</span>
                  </p>
                  <p className="text-xs text-stone-500">{t(`overview.hints.${step.key}`)}</p>
                </div>
                <Link href={step.href} className="shrink-0 text-sm font-medium text-brand-700 hover:underline">
                  {step.done ? t('overview.review') : t('overview.start')}
                </Link>
              </li>
            ))}
          </ol>
        </Card>
        <div className="space-y-6">
          {data.can.orders ? (
            <Card>
              <CardHeader title={t('overview.orders')} />
              <CardBody className="space-y-3">
                <p className={cn('text-sm', data.new_orders > 0 ? 'font-semibold text-amber-800' : 'text-stone-600')} data-testid="overview-new-orders">
                  {data.new_orders > 0 ? t('overview.newOrders', { count: data.new_orders }) : t('overview.noNewOrders')}
                </p>
                <Link href={ownerPath(restaurantId, 'orders')} className="inline-block text-sm font-medium text-brand-700 hover:underline">
                  {t('overview.openOrders')}
                </Link>
              </CardBody>
            </Card>
          ) : null}
          {main ? (
            <Card>
              <CardHeader title={t('overview.now')} />
              <CardBody>
                <BranchStatus branch={main} locale={locale} />
                <Link href={ownerPath(restaurantId, 'hours')} className="mt-3 inline-block text-sm font-medium text-brand-700 hover:underline">
                  {t('overview.manageHours')}
                </Link>
              </CardBody>
            </Card>
          ) : null}
          <Card>
            <CardHeader title={t('overview.yourPage')} />
            <CardBody className="space-y-2">
              <a href={url} target="_blank" rel="noreferrer" className="ltr block break-all text-sm text-brand-700 hover:underline">
                {url.replace(/^https?:\/\//, '')}
              </a>
              <p className="text-xs text-stone-500">{t(`overview.mode.${data.public_mode}`)}</p>
              <Link href={ownerPath(restaurantId, 'qr')} className="inline-block text-sm font-medium text-brand-700 hover:underline">
                {t('overview.qr')}
              </Link>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
