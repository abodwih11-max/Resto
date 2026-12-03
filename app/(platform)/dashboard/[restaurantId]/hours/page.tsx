import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { BranchPicker } from '@/components/owner/branch-picker';
import { BranchStatus } from '@/components/owner/branch-status';
import { InlineButton } from '@/components/owner/inline-button';
import { PageNotice } from '@/components/owner/page-notice';
import { Alert, Card, CardBody, CardHeader, PageHeader } from '@/components/ui/display';
import { Fieldset } from '@/components/ui/form';
import { pickLocalized, type Locale } from '@/lib/i18n/config';
import { formatDateTime } from '@/lib/i18n/format';
import { loadBranch, loadDashboard } from '@/lib/owner/load';
import { branchParam } from '@/lib/owner/ids';
import { CLOSE_OPTIONS, localDateTimeInput, PAUSE_OPTIONS, weekFromShifts } from '@/lib/validation/branch';
import { closeForAWhileAction, deleteClosureAction, pauseOrdersAction } from '../branch-actions';
import { ClosureForm } from './closure-form';
import { HoursForm } from './hours-form';

type Props = {
  params: Promise<{ restaurantId: string }>;
  searchParams: Promise<{ branch?: string; notice?: string; error?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('owner.hours');
  return { title: t('title') };
}

function duration(minutes: number): 'm15' | 'm30' | 'h1' | 'h2' | 'h3' | 'd1' {
  return ({ 15: 'm15', 30: 'm30', 60: 'h1', 120: 'h2', 180: 'h3', 1440: 'd1' } as const)[minutes as 15] ?? 'h1';
}

// When the branch takes orders: right now (pause, close for a while), every week, and on holidays.
export default async function HoursPage({ params, searchParams }: Props) {
  const { restaurantId } = await params;
  const { branch: branchQuery, notice, error } = await searchParams;
  const data = await loadDashboard(restaurantId);
  const settings = await loadBranch(restaurantId, branchParam(branchQuery));
  const t = await getTranslations('owner');
  const locale = (await getLocale()) as Locale;
  const { branch, can } = settings;
  const tz = branch.timezone;
  const now = new Date();

  return (
    <>
      <PageHeader title={t('hours.title')} description={t('hours.intro')} />
      <BranchPicker branches={settings.branches} current={branch.id} locale={locale} fallback={data.restaurant.default_locale} />
      <PageNotice notice={notice} error={error} />
      <div className="space-y-6">
        <Card>
          <CardHeader title={t('hours.now')} />
          <CardBody className="space-y-5">
            <BranchStatus branch={branch} locale={locale} timeZone={tz} />
            {can.pause ? (
              <div className="space-y-2">
                <p className="text-sm font-medium text-stone-900">{t('hours.pauseTitle')}</p>
                <p className="text-xs text-stone-500">{t('hours.pauseHint')}</p>
                <div className="flex flex-wrap gap-2" data-testid="pause-buttons">
                  {branch.orders_paused_until ? (
                    <form action={pauseOrdersAction.bind(null, restaurantId, branch.id, 0)}>
                      <InlineButton variant="primary">{t('hours.resume')}</InlineButton>
                    </form>
                  ) : (
                    PAUSE_OPTIONS.map((minutes) => (
                      <form key={minutes} action={pauseOrdersAction.bind(null, restaurantId, branch.id, minutes)}>
                        <InlineButton>{t(`durations.${duration(minutes)}`)}</InlineButton>
                      </form>
                    ))
                  )}
                </div>
              </div>
            ) : null}
            {can.hours ? (
              <div className="space-y-2">
                <p className="text-sm font-medium text-stone-900">{t('hours.closeTitle')}</p>
                <p className="text-xs text-stone-500">{t('hours.closeHint')}</p>
                <div className="flex flex-wrap gap-2" data-testid="close-buttons">
                  {branch.temp_closed_until ? (
                    <form action={closeForAWhileAction.bind(null, restaurantId, branch.id, 0)}>
                      <InlineButton variant="primary">{t('hours.reopen')}</InlineButton>
                    </form>
                  ) : (
                    CLOSE_OPTIONS.map((minutes) => (
                      <form key={minutes} action={closeForAWhileAction.bind(null, restaurantId, branch.id, minutes)}>
                        <InlineButton>{t(`durations.${duration(minutes)}`)}</InlineButton>
                      </form>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </CardBody>
        </Card>

        {can.hours ? (
          <HoursForm restaurantId={restaurantId} branchId={branch.id} initial={weekFromShifts(settings.hours)} />
        ) : (
          <Alert tone="info">{t('common.readOnly')}</Alert>
        )}

        <Fieldset legend={t('closures.title')} description={t('closures.intro')}>
          {settings.closures.length === 0 ? (
            <p className="text-sm text-stone-500">{t('closures.none')}</p>
          ) : (
            <ul className="divide-y divide-stone-100" data-testid="closures">
              {settings.closures.map((closure) => (
                <li key={closure.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-stone-900">
                      {t('closures.period', {
                        from: formatDateTime(closure.starts_at, locale, tz),
                        to: formatDateTime(closure.ends_at, locale, tz),
                      })}
                    </p>
                    {pickLocalized(closure.reason, locale, data.restaurant.default_locale) ? (
                      <p className="text-xs text-stone-500">{pickLocalized(closure.reason, locale, data.restaurant.default_locale)}</p>
                    ) : null}
                  </div>
                  {can.hours ? (
                    <form action={deleteClosureAction.bind(null, restaurantId, branch.id, closure.id)}>
                      <InlineButton className="text-red-700">{t('closures.remove')}</InlineButton>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {can.hours ? (
            <div className="border-t border-stone-100 pt-4">
              <ClosureForm
                restaurantId={restaurantId}
                branchId={branch.id}
                locales={data.restaurant.enabled_locales}
                defaultLocale={data.restaurant.default_locale}
                defaults={{
                  starts_at: localDateTimeInput(new Date(now.getTime() + 24 * 3600_000), tz).slice(0, 11) + '00:00',
                  ends_at: localDateTimeInput(new Date(now.getTime() + 48 * 3600_000), tz).slice(0, 11) + '00:00',
                }}
              />
            </div>
          ) : null}
        </Fieldset>
      </div>
    </>
  );
}
