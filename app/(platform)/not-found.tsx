import { getTranslations } from 'next-intl/server';
import { LinkButton } from '@/components/ui/button';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <main className="grid min-h-[70dvh] place-items-center p-6">
      <div className="max-w-md space-y-3 text-center">
        <p className="text-5xl font-semibold text-stone-300">404</p>
        <h1 className="text-xl font-semibold">{t('pages.notFoundTitle')}</h1>
        <p className="text-sm text-stone-600">{t('pages.notFoundBody')}</p>
        <LinkButton href="/" variant="outline">
          {t('common.home')}
        </LinkButton>
      </div>
    </main>
  );
}
