import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/components/auth-shell';
import { LinkButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { getSessionContext } from '@/lib/auth/context';
import { ResetForm } from './reset-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.reset');
  return { title: t('title') };
}

// Reached from the emailed link (via /auth/confirm, which signs the user in) or by a signed-in
// user. Without a session the link has expired or was used already.
export default async function ResetPasswordPage() {
  const t = await getTranslations('auth.reset');
  const ctx = await getSessionContext();

  if (!ctx) {
    return (
      <AuthShell title={t('title')}>
        <div className="space-y-4">
          <Alert tone="warning">{t('expired')}</Alert>
          <LinkButton href="/forgot-password" variant="outline" className="w-full">
            {t('requestNew')}
          </LinkButton>
        </div>
      </AuthShell>
    );
  }
  if (ctx.admin_role === 'admin' && ctx.aal !== 'aal2') redirect('/mfa?next=/reset-password');

  return (
    <AuthShell title={t('title')} subtitle={t('subtitle')}>
      <ResetForm />
    </AuthShell>
  );
}
