// Languages of the platform. Adding a fourth language means a new messages/<code>.json file and
// an entry here; no screen code changes.

export const locales = ['ar', 'he', 'en'] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = 'ar';

/** Cookie that remembers the interface language (also synced to profiles.locale when signed in). */
export const LOCALE_COOKIE = 'NEXT_LOCALE';

/** Dates in the dashboards are shown in the platform's time zone unless a branch says otherwise. */
export const PLATFORM_TIME_ZONE = process.env.PLATFORM_TIME_ZONE || 'Asia/Jerusalem';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}

export function directionOf(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'en' ? 'ltr' : 'rtl';
}

/** Picks the best supported language from an Accept-Language header. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale {
  if (!header) return defaultLocale;
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      const weight = q ? Number.parseFloat(q.trim().slice(2)) : 1;
      return { lang: tag.toLowerCase().split('-')[0] ?? '', weight: Number.isNaN(weight) ? 0 : weight, index };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  // "iw" is the legacy code for Hebrew that some browsers still send
  const match = ranked.map((entry) => (entry.lang === 'iw' ? 'he' : entry.lang)).find(isLocale);
  return match ?? defaultLocale;
}

/** A localized database text: {"ar": "...", "he": "...", "en": "..."}. */
export type LocalizedText = Partial<Record<Locale, string>>;

/**
 * Picks the text for `locale`, then the restaurant's default language, then any non-empty value.
 * Mirrors the rule in the plan: a missing translation shows the restaurant's main language.
 */
export function pickLocalized(text: LocalizedText | null | undefined, locale: Locale, fallback?: Locale): string {
  if (!text) return '';
  const candidates = [locale, fallback, defaultLocale, ...locales];
  for (const candidate of candidates) {
    const value = candidate ? text[candidate]?.trim() : undefined;
    if (value) return value;
  }
  return '';
}
