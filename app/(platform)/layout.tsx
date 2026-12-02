import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { platformName } from '@/lib/env';
import { directionOf } from '@/lib/i18n/config';
import '../globals.css';

// Root layout of the platform's own pages (sign-in, admin, restaurant dashboards). Restaurant
// pages get their own root layout in milestone 5, so they never depend on these cookies.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  const name = platformName();
  return {
    title: { default: name, template: `%s · ${name}` },
    description: t('description'),
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1c1917',
};

export default async function PlatformRootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} dir={directionOf(locale)}>
      <body className="min-h-dvh">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
