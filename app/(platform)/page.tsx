import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { LanguageSwitcher } from '@/components/language-switcher';
import { LinkButton } from '@/components/ui/button';
import { getSessionContext, homePathFor } from '@/lib/auth/context';
import { platformName } from '@/lib/env';

// The platform's own front page. Signed-in people go straight to their area.
export default async function HomePage() {
  const ctx = await getSessionContext();
  if (ctx) redirect(homePathFor(ctx));
  const t = await getTranslations();

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-end px-4 py-4 sm:px-6">
        <LanguageSwitcher />
      </header>
      <main className="flex flex-1 items-center justify-center px-6 pb-24">
        <div className="max-w-lg space-y-6 text-center">
          <h1 className="text-4xl font-semibold tracking-tight text-stone-900 sm:text-5xl">{platformName()}</h1>
          <p className="text-lg leading-8 text-stone-600">{t('home.tagline')}</p>
          <div className="space-y-2">
            <LinkButton href="/login" size="lg">
              {t('common.signIn')}
            </LinkButton>
            <p className="text-sm text-stone-500">{t('home.portal')}</p>
          </div>
        </div>
      </main>
    </div>
  );
}
