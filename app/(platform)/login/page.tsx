import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/components/auth-shell';
import { Alert } from '@/components/ui/display';
import { getSessionContext } from '@/lib/auth/context';
import { destinationAfterSignIn } from '@/lib/auth/routing';
import { safeNextPath } from '@/lib/utils';
import { LoginForm } from './login-form';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.login');
  return { title: t('title') };
}

type Props = { searchParams: Promise<{ next?: string; error?: string }> };

export default async function LoginPage({ searchParams }: Props) {
  const params = await searchParams;
  const next = safeNextPath(params.next, '');
  const ctx = await getSessionContext();
  if (ctx) redirect(destinationAfterSignIn(ctx, next));

  const t = await getTranslations();
  return (
    <AuthShell
      title={t('auth.login.title')}
      subtitle={t('auth.login.subtitle')}
      footer={
        <Link href="/forgot-password" className="font-medium text-brand-700 hover:underline">
          {t('auth.login.forgot')}
        </Link>
      }
    >
      {params.error === 'link' ? (
        <Alert tone="error" className="mb-4">
          {t('errors.LINK_INVALID')}
        </Alert>
      ) : null}
      <LoginForm next={next} />
    </AuthShell>
  );
}
