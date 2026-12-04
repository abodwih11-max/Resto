import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { directionOf, isLocale, localeFromAcceptLanguage, locales, pickLocalized } from '@/lib/i18n/config';
import { formatDay, formatMoney } from '@/lib/i18n/format';
import { ORDER_STATUSES } from '@/lib/db/types';
import { ERROR_KEYS, ORDER_ERROR_KEYS } from '@/lib/errors';

type Catalogue = Record<string, unknown>;

function load(locale: string): Catalogue {
  return JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')) as Catalogue;
}

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keys(child, prefix ? `${prefix}.${key}` : key));
}

describe('message catalogues', () => {
  const reference = keys(load('ar')).sort();

  it.each(['he', 'en'])('%s has exactly the keys of the Arabic catalogue', (locale) => {
    expect(keys(load(locale)).sort()).toEqual(reference);
  });

  it('has a sentence for every error key', () => {
    for (const key of ERROR_KEYS) expect(reference).toContain(`errors.${key}`);
  });

  it('has a sentence for every ordering error the restaurant page can show', () => {
    for (const key of ORDER_ERROR_KEYS) expect(reference).toContain(`storefront.errors.${key}`);
    const extra = reference.filter((k) => k.startsWith('storefront.errors.')).map((k) => k.slice('storefront.errors.'.length));
    expect(extra.sort()).toEqual([...ORDER_ERROR_KEYS].sort());
  });

  it('has a status sentence for every order status', () => {
    for (const status of ORDER_STATUSES) expect(reference).toContain(`storefront.confirmation.statuses.${status}`);
  });

  it.each(locales)('every %s message is valid ICU and renders', (locale) => {
    const messages = load(locale);
    const t = createTranslator({ locale, messages, onError: (error) => { throw error; } });
    const values = {
      count: 2, date: '1', name: 'x', page: 1, pages: 2, url: 'x', email: 'x', setup: '1', monthly: '1',
      // the restaurant's dashboard (milestone 4)
      label: 'x', language: 'x', time: '1', done: 1, total: 6, price: '1', max: 3, min: 1, number: 1,
      currency: '₪', from: '1', to: '2', fee: '1',
      // the restaurant page (milestone 5)
      when: 'x', day: 'x', minutes: 5, shown: '5', amount: '1', groups: 'x', note: 'x', minimum: '1', missing: '1',
      problem: 'x', status: 'x', phone: '1', index: '1', quantity: '1', options: 'x', type: 'x', zone: 'x',
      address: 'x', method: 'x', notes: 'x', category: 'x', restaurant: 'x', products: 'x',
      // orders and statistics (milestone 6)
      reason: 'x', numbers: '#1', branch: 'x', first: '1', completed: 1, cancelled: 0, delivery: '1', pickup: '1',
      // subscriptions and payments (milestone 7)
      overdue: '3', grace: '7', invoice: '#1', rate: '18', payments: '2', restaurants: '1', invoices: '1', platform: 'x',
      subject: 'x', average: '1',
    };
    for (const key of keys(messages)) {
      expect(() => (t as unknown as (k: string, v: object) => string)(key, values), key).not.toThrow();
    }
  });
});

describe('languages', () => {
  it('knows the three platform languages and their direction', () => {
    expect(locales).toEqual(['ar', 'he', 'en']);
    expect(isLocale('he')).toBe(true);
    expect(isLocale('fr')).toBe(false);
    expect(directionOf('ar')).toBe('rtl');
    expect(directionOf('he')).toBe('rtl');
    expect(directionOf('en')).toBe('ltr');
  });

  it('picks the browser language by preference', () => {
    expect(localeFromAcceptLanguage('he-IL,he;q=0.9,en;q=0.8')).toBe('he');
    expect(localeFromAcceptLanguage('fr-FR,fr;q=0.9,en;q=0.5')).toBe('en');
    expect(localeFromAcceptLanguage('en;q=0.4, ar;q=0.9')).toBe('ar');
    expect(localeFromAcceptLanguage('iw')).toBe('he');
    expect(localeFromAcceptLanguage('de')).toBe('ar');
    expect(localeFromAcceptLanguage(null)).toBe('ar');
  });

  it('falls back to the restaurant language when a translation is missing', () => {
    expect(pickLocalized({ ar: 'بيت الفلافل', en: 'Falafel House' }, 'en')).toBe('Falafel House');
    expect(pickLocalized({ ar: 'بيت الفلافل' }, 'he')).toBe('بيت الفلافل');
    expect(pickLocalized({ he: 'בית', en: ' ' }, 'en', 'he')).toBe('בית');
    expect(pickLocalized(null, 'ar')).toBe('');
  });
});

describe('regional formatting', () => {
  it('uses Levantine month names and Latin digits in Arabic', () => {
    const text = formatDay('2026-12-02', 'ar');
    expect(text).toContain('2026');
    expect(text).toMatch(/كانون/);
    expect(text).not.toMatch(/[٠-٩]/);
  });

  it('formats shekels for each language', () => {
    expect(formatMoney(39, 'ILS', 'en')).toContain('39');
    expect(formatMoney(39, 'ILS', 'he')).toContain('₪');
    expect(formatMoney('199.50', 'ILS', 'ar')).toContain('199.50');
  });

  it('keeps calendar dates on their day whatever the time zone', () => {
    expect(formatDay('2026-01-31', 'en')).toContain('31');
  });
});
