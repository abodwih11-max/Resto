import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AuthShell } from '@/components/auth-shell';
import { SubmitButton } from '@/components/submit-button';
import { signOutAction } from '@/app/(platform)/actions';
import { homePathFor, requireUser } from '@/lib/auth/context';

// A valid account with no restaurant (for example an owner whose membership was removed).
export default async function NoAccessPage() {
  const ctx = await requireUser('/no-access');
  const home = homePathFor(ctx);
  if (home !== '/no-access') redirect(home);
  const t = await getTranslations();

  return (
    <AuthShell title={t('auth.noAccess.title')}>
      <p className="text-sm leading-6 text-stone-600">{t('auth.noAccess.body')}</p>
      <form action={signOutAction} className="mt-6">
        <SubmitButton variant="outline" className="w-full" pendingLabel={t('common.processing')}>
          {t('common.signOut')}
        </SubmitButton>
      </form>
    </AuthShell>
  );
}
