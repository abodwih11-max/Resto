import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { PublicModeBadge, SubscriptionBadge } from '@/components/status-badges';
import { buttonClasses, LinkButton } from '@/components/ui/button';
import { Alert, Card, CardBody, CardHeader, InfoRow, PageHeader } from '@/components/ui/display';
import { requireMember } from '@/lib/auth/context';
import { restaurantUrl } from '@/lib/env';
import { pickLocalized, type Locale } from '@/lib/i18n/config';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('dashboard');
  return { title: t('title') };
}

type Props = { searchParams: Promise<{ notice?: string }> };

// The restaurant dashboard's home: every restaurant of the user, with a way into its dashboard.
export default async function DashboardPage({ searchParams }: Props) {
  const ctx = await requireMember('/dashboard');
  const { notice } = await searchParams;
  const t = await getTranslations();
  const locale = (await getLocale()) as Locale;
  const name = ctx.profile?.full_name || ctx.profile?.username || '';

  return (
    <>
      <PageHeader
        title={name ? t('dashboard.greeting', { name }) : t('dashboard.title')}
        description={t('dashboard.intro')}
        actions={ctx.admin_role === 'admin' ? <LinkButton href="/admin" variant="outline">{t('dashboard.adminArea')}</LinkButton> : null}
      />
      {notice === 'password-updated' ? (
        <Alert tone="success" className="mb-6">
          {t('notices.passwordUpdated')}
        </Alert>
      ) : null}
      <div className="grid gap-6 md:grid-cols-2" data-testid="memberships">
        {ctx.memberships.map((membership) => {
          const url = restaurantUrl(membership.slug);
          return (
            <Card key={`${membership.restaurant_id}:${membership.branch_id ?? ''}`}>
              <CardHeader
                title={pickLocalized(membership.name, locale, membership.default_locale)}
                actions={<PublicModeBadge mode={membership.public_mode} />}
              />
              <CardBody>
                <dl className="divide-y divide-stone-100">
                  <InfoRow label={t('dashboard.publicLink')}>
                    <a href={url} target="_blank" rel="noreferrer" className="ltr text-brand-700 hover:underline">
                      {url.replace(/^https?:\/\//, '')}
                    </a>
                  </InfoRow>
                  <InfoRow label={t('dashboard.role')}>{t(`roles.${membership.role}`)}</InfoRow>
                  {membership.subscription_status ? (
                    <InfoRow label={t('dashboard.subscription')}>
                      <SubscriptionBadge status={membership.subscription_status} />
                    </InfoRow>
                  ) : null}
                </dl>
                <p className="mt-3 text-sm text-stone-500">
                  {t(`publicMode.${membership.public_mode}Hint` as 'publicMode.liveHint' | 'publicMode.demoHint' | 'publicMode.offHint')}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <LinkButton href={`/dashboard/${membership.restaurant_id}`} size="sm" data-testid="manage-restaurant">
                    {t('dashboard.manage')}
                  </LinkButton>
                  <a href={url} target="_blank" rel="noreferrer" className={buttonClasses('outline', 'sm')}>
                    {t('dashboard.openPage')}
                  </a>
                </div>
              </CardBody>
            </Card>
          );
        })}
      </div>
    </>
  );
}
