'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRef } from 'react';
import { setLocaleAction } from '@/app/(platform)/actions';
import { locales } from '@/lib/i18n/config';
import { cn } from '@/lib/utils';

/** Changes the interface language. Works without JavaScript too (the button submits). */
export function LanguageSwitcher({ className }: { className?: string }) {
  const t = useTranslations('language');
  const locale = useLocale();
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form ref={formRef} action={setLocaleAction} className={cn('flex items-center gap-1', className)}>
      <label htmlFor="locale-switcher" className="sr-only">
        {t('label')}
      </label>
      <select
        id="locale-switcher"
        name="locale"
        defaultValue={locale}
        onChange={() => formRef.current?.requestSubmit()}
        className="h-8 rounded-md border border-stone-300 bg-white ps-2 pe-7 text-sm text-stone-700"
      >
        {locales.map((code) => (
          <option key={code} value={code} lang={code}>
            {t(code)}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="h-8 rounded-md border border-stone-300 px-2 text-sm">
          {t('apply')}
        </button>
      </noscript>
    </form>
  );
}
