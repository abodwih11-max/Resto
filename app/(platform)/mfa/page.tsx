import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/components/auth-shell';
import { signOutAction } from '@/app/(platform)/actions';
import { getSessionContext, homePathFor } from '@/lib/auth/context';
import { getMfaStatus } from '@/lib/services/auth';
import { safeNextPath } from '@/lib/utils';
import { MfaChallengeForm, MfaEnrollForm } from './mfa-forms';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.mfa');
  return { title: t('challengeTitle') };
}

type Props = { searchParams: Promise<{ next?: string }> };

// Platform admins must pass a second factor (aal2) before the database treats them as admins.
export default async function MfaPage({ searchParams }: Props) {
  const params = await searchParams;
  const requested = safeNextPath(params.next, '/admin');
  const next = requested.startsWith('/admin') || requested === '/reset-password' ? requested : '/admin';

  const ctx = await getSessionContext();
  if (!ctx) redirect(`/login?next=${encodeURIComponent(next)}`);
  if (ctx.admin_role !== 'admin') redirect(homePathFor(ctx));
  if (ctx.aal === 'aal2') redirect(next);

  const status = await getMfaStatus();
  if (!status) redirect('/login');
  const t = await getTranslations();

  const signOut = (
    <form action={signOutAction}>
      <button type="submit" className="font-medium text-stone-600 hover:text-stone-900 hover:underline">
        {t('common.signOut')}
      </button>
    </form>
  );

  if (status.verifiedFactorId) {
    return (
      <AuthShell title={t('auth.mfa.challengeTitle')} subtitle={t('auth.mfa.challengeIntro')} footer={signOut}>
        <MfaChallengeForm factorId={status.verifiedFactorId} next={next} />
        <p className="mt-4 text-xs leading-5 text-stone-500">{t('auth.mfa.lostDevice')}</p>
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t('auth.mfa.setupTitle')} subtitle={t('auth.mfa.setupIntro')} footer={signOut}>
      <MfaEnrollForm next={next} />
    </AuthShell>
  );
}
