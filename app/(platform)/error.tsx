'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

export default function PlatformError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations();
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="grid min-h-[70dvh] place-items-center p-6">
      <div className="max-w-md space-y-3 text-center">
        <h1 className="text-xl font-semibold">{t('pages.errorTitle')}</h1>
        <p className="text-sm text-stone-600">{t('pages.errorBody')}</p>
        {error.digest ? <p className="ltr text-xs text-stone-400">{error.digest}</p> : null}
        <Button variant="outline" onClick={reset}>
          {t('common.tryAgain')}
        </Button>
      </div>
    </main>
  );
}
