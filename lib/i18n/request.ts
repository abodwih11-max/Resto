import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { isLocale, LOCALE_COOKIE, localeFromAcceptLanguage, PLATFORM_TIME_ZONE, type Locale } from './config';

// Platform pages (login, dashboards) take the language from the cookie the language switcher sets,
// falling back to the browser's Accept-Language. Restaurant pages (milestone 5) will pass the
// language explicitly with setRequestLocale, so they do not depend on cookies.
export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  let locale: Locale;
  if (isLocale(requested)) {
    locale = requested;
  } else {
    const fromCookie = (await cookies()).get(LOCALE_COOKIE)?.value;
    locale = isLocale(fromCookie) ? fromCookie : localeFromAcceptLanguage((await headers()).get('accept-language'));
  }

  return {
    locale,
    timeZone: PLATFORM_TIME_ZONE,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
