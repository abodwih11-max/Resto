'use client';

import { useTranslations } from 'next-intl';

// A temporary failure while building a restaurant page (the database did not answer). Cached pages
// keep being served meanwhile; this shows only when there is nothing to serve yet.
export default function StorefrontError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations('storefront.error');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-bold">{t('title')}</h1>
      <p className="text-sf-muted">{t('body')}</p>
      <button type="button" onClick={reset} className="sf-button mt-2 h-11 bg-sf-primary px-6 font-semibold text-sf-on-primary">
        {t('retry')}
      </button>
    </main>
  );
}
