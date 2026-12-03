import type { Viewport } from 'next';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { defaultLocale, directionOf, isLocale, type Locale } from '@/lib/i18n/config';
import { loadStorefront } from '@/lib/services/storefront';
import { MAIN_LANGUAGE_PARAM, pageLanguage } from '@/lib/storefront/paths';
import { storefrontTheme } from '@/lib/storefront/theme';
import '@/app/globals.css';
import '@/app/storefront.css';

// Root layout of restaurant pages. Public addresses (/abu-ali, /abu-ali/en/...) are rewritten to
// /r/<language or _>/<link>/... by next.config.ts, so every page knows its language without reading
// cookies, and stays cacheable. Nothing of the platform appears here: the page is the restaurant's.

type Params = Promise<{ locale: string; slug: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  const { slug } = await params;
  const data = await loadStorefront(slug);
  return {
    width: 'device-width',
    initialScale: 1,
    themeColor: storefrontTheme(data?.branding ?? null).themeColor,
  };
}

export default async function StorefrontRootLayout({ children, params }: { children: ReactNode; params: Params }) {
  const { locale: param, slug } = await params;
  const data = await loadStorefront(slug);
  const language = data ? pageLanguage(param, data.restaurant) : null;
  // unknown restaurant or language: a plain page in the address's language says "not found"
  const locale: Locale = language?.locale ?? (isLocale(param) ? param : defaultLocale);
  setRequestLocale(locale);
  const messages = await getMessages();
  const theme = storefrontTheme(data?.branding ?? null);
  const timeZone = data?.branches[0]?.timezone ?? 'Asia/Jerusalem';

  return (
    <html lang={locale} dir={directionOf(locale)}>
      <head>
        {data && param === MAIN_LANGUAGE_PARAM && data.restaurant.enabled_locales.length > 1 ? (
          <SavedLanguage restaurantId={data.restaurant.id} mainLocale={data.restaurant.default_locale} enabled={data.restaurant.enabled_locales} />
        ) : null}
      </head>
      <body className="storefront min-h-dvh antialiased" style={theme.style} {...theme.attributes}>
        <NextIntlClientProvider
          locale={locale}
          timeZone={timeZone}
          messages={{ storefront: messages.storefront, language: messages.language } as typeof messages}
        >
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}

/**
 * A visitor who chose another language on this restaurant's page before gets it again: the
 * choice lives in the browser (localStorage), so cached pages stay the same for everybody. Runs
 * before the page is drawn, so the main language does not flash first.
 */
function SavedLanguage({ restaurantId, mainLocale, enabled }: { restaurantId: string; mainLocale: Locale; enabled: Locale[] }) {
  const script =
    `(function(){try{var l=localStorage.getItem(${JSON.stringify(`resto:lang:${restaurantId}`)});` +
    `if(!l||l===${JSON.stringify(mainLocale)}||${JSON.stringify(enabled)}.indexOf(l)<0)return;` +
    `var p=location.pathname.split('/');p.splice(2,0,l);` +
    `location.replace(p.join('/')+location.search+location.hash);}catch(e){}})();`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
