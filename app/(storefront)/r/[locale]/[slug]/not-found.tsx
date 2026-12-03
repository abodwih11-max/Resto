'use client';

import { useTranslations } from 'next-intl';

// Unknown restaurant, switched-off page, section or product that does not exist (any more).
// A client component: it takes its texts from the layout's provider, in the address's language.
export default function StorefrontNotFound() {
  const t = useTranslations('storefront.notFound');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-5xl" aria-hidden>
        🍽️
      </p>
      <h1 className="text-xl font-bold">{t('title')}</h1>
      <p className="text-sf-muted">{t('body')}</p>
    </main>
  );
}
