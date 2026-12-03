import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { latinDigits } from '@/lib/validation/common';
import { generatePassword, passwordProblem } from '@/lib/validation/password';
import { normalizePhone, whatsappLinkNumber } from '@/lib/validation/phone';
import {
  RESERVED_SLUGS,
  slugProblem,
  toDbPayload,
  validateNewRestaurant,
  validateRestaurantUpdate,
} from '@/lib/validation/restaurant';
import { suggestSlug } from '@/lib/validation/slug';
import { safeNextPath } from '@/lib/utils';

describe('phone numbers', () => {
  it.each([
    ['+972 52-123-4567', '+972521234567'],
    ['00970 59 123 4567', '+970591234567'],
    ['(+972) 52.123.4567', '+972521234567'],
    ['+٩٧٢٥٢١٢٣٤٥٦٧', '+972521234567'],
    ['‎+972521234567‏', '+972521234567'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['0521234567', '+0521234567', '+97252', 'phone', ''])('refuses %s (never guesses +972 or +970)', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('builds the number wa.me expects', () => {
    expect(whatsappLinkNumber('+972521234567')).toBe('972521234567');
  });

  it('converts Arabic-Indic digits', () => {
    expect(latinDigits('٠١٢٣٤٥٦٧٨٩ ۰۱۲')).toBe('0123456789 012');
  });
});

describe('passwords', () => {
  it('needs 10 characters with letters and digits', () => {
    expect(passwordProblem('short1')).toBe('WEAK_PASSWORD');
    expect(passwordProblem('onlyletterslong')).toBe('WEAK_PASSWORD');
    expect(passwordProblem('1234567890')).toBe('WEAK_PASSWORD');
    expect(passwordProblem('kitchen-door-42')).toBeNull();
    expect(passwordProblem('مطبخ-الباب-42')).toBeNull();
  });

  it('refuses passwords Supabase would silently cut at 72 bytes', () => {
    expect(passwordProblem(`a1${'ب'.repeat(40)}`)).toBe('WEAK_PASSWORD');
  });

  it('generates readable, valid, different passwords', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i += 1) {
      const password = generatePassword();
      expect(password).toMatch(/^[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}-[a-zA-Z2-9]{4}$/);
      expect(password).not.toMatch(/[01OIl]/);
      expect(passwordProblem(password)).toBeNull();
      seen.add(password);
    }
    expect(seen.size).toBe(50);
  });
});

describe('restaurant links', () => {
  it('accepts lower-case latin words joined by hyphens', () => {
    expect(slugProblem('abu-ali-grill')).toBeNull();
    expect(slugProblem('ab')).toBe('INVALID_SLUG');
    expect(slugProblem('Abu-Ali')).toBe('INVALID_SLUG');
    expect(slugProblem('abu--ali')).toBe('INVALID_SLUG');
    expect(slugProblem('أبو-علي')).toBe('INVALID_SLUG');
    expect(slugProblem('admin')).toBe('RESERVED_SLUG');
  });

  it('suggests a link from an English name', () => {
    expect(suggestSlug('Abu Ali Grill!')).toBe('abu-ali-grill');
    expect(suggestSlug('  Café Résumé  ')).toBe('cafe-resume');
    expect(suggestSlug('بيت الفلافل')).toBe('');
  });

  it('reserves exactly the words the database reserves', () => {
    const sql = readFileSync(new URL('../../supabase/migrations/20261202170000_foundation.sql', import.meta.url), 'utf8');
    const block = /is_reserved_slug[\s\S]*?array\[([\s\S]*?)\]/.exec(sql)?.[1] ?? '';
    const fromSql = new Set([...block.matchAll(/'([a-z]+)'/g)].map((m) => m[1]));
    expect(fromSql.size).toBeGreaterThan(20);
    expect([...RESERVED_SLUGS].sort()).toEqual([...fromSql].sort());
  });
});

describe('post-login destinations', () => {
  it('keeps only same-site paths', () => {
    expect(safeNextPath('/admin/restaurants?q=1')).toBe('/admin/restaurants?q=1');
    expect(safeNextPath('https://evil.example/')).toBe('/');
    expect(safeNextPath('//evil.example/x')).toBe('/');
    expect(safeNextPath('/\\evil.example')).toBe('/');
    expect(safeNextPath('/ok\nSet-Cookie:x')).toBe('/');
    expect(safeNextPath(undefined, '/login')).toBe('/login');
  });
});

const validForm = {
  name_ar: 'بيت الفلافل',
  name_he: '',
  name_en: 'Falafel House',
  slug: ' Falafel-House ',
  default_locale: 'ar',
  enabled_locales: ['ar', 'en'],
  template: 'modern',
  whatsapp_e164: '+970 59-123-4567',
  timezone: 'Asia/Hebron',
  plan_code: 'BASIC',
  discount_percent: '',
  owner_mode: 'new',
  owner_name: 'سامي',
  owner_email: 'Sami@Example.com',
  owner_username: 'Sami',
  owner_phone: '00970599000111',
  owner_password: 'kitchen-door-42',
  owner_locale: '',
};

describe('the "new restaurant" form', () => {
  it('normalizes a valid form', () => {
    const result = validateNewRestaurant(validForm);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      name: { ar: 'بيت الفلافل', en: 'Falafel House' },
      slug: 'falafel-house',
      enabledLocales: ['ar', 'en'],
      whatsapp: '+970591234567',
      planCode: 'basic',
      discountPercent: null,
      owner: { mode: 'new', email: 'sami@example.com', username: 'sami', phone: '+970599000111', locale: 'ar' },
    });
  });

  it('reports every problem at once', () => {
    const result = validateNewRestaurant({
      ...validForm,
      name_ar: '',
      slug: 'login',
      enabled_locales: ['en'],
      whatsapp_e164: '052-1234567',
      timezone: 'Europe/Paris',
      discount_percent: '120',
      owner_email: 'not-an-email',
      owner_name: 'x',
      owner_username: 'Bad Name',
      owner_phone: '052',
      owner_password: 'short',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.fields).toEqual({
      name: 'INVALID_NAME',
      slug: 'RESERVED_SLUG',
      enabled_locales: 'INVALID_LOCALES',
      whatsapp_e164: 'INVALID_WHATSAPP',
      timezone: 'INVALID_TIMEZONE',
      discount_percent: 'INVALID_DISCOUNT',
      owner_email: 'INVALID_EMAIL',
      owner_name: 'REQUIRED',
      owner_username: 'INVALID_USERNAME',
      owner_phone: 'INVALID_PHONE',
      owner_password: 'WEAK_PASSWORD',
    });
  });

  it('needs only the email to link an existing account', () => {
    const result = validateNewRestaurant({ ...validForm, owner_mode: 'existing', owner_name: '', owner_password: '' });
    expect(result.ok && result.data.owner).toEqual({ mode: 'existing', email: 'sami@example.com' });
  });

  it('accepts a discount written with Arabic digits and a comma', () => {
    const result = validateNewRestaurant({ ...validForm, discount_percent: '١٢,٥' });
    expect(result.ok && result.data.discountPercent).toBe(12.5);
  });

  it('sends the database exactly what it expects, never the password', () => {
    const result = validateNewRestaurant(validForm);
    if (!result.ok) throw new Error('form should be valid');
    const payload = toDbPayload(result.data, '11111111-1111-1111-1111-111111111111');
    expect(payload).toEqual({
      slug: 'falafel-house',
      name: { ar: 'بيت الفلافل', en: 'Falafel House' },
      default_locale: 'ar',
      enabled_locales: ['ar', 'en'],
      template: 'modern',
      whatsapp_e164: '+970591234567',
      timezone: 'Asia/Hebron',
      plan_code: 'basic',
      owner_name: 'سامي',
      owner_username: 'sami',
      owner_phone: '+970599000111',
      owner_locale: 'ar',
      owner_user_id: '11111111-1111-1111-1111-111111111111',
    });
    expect(JSON.stringify(payload)).not.toContain('kitchen-door-42');
  });
});

describe('the "edit restaurant" form', () => {
  it('checks only the restaurant basics', () => {
    const result = validateRestaurantUpdate({ ...validForm, plan_code: '', owner_email: '' });
    expect(result.ok).toBe(true);
  });

  it('reports bad basics', () => {
    const result = validateRestaurantUpdate({ ...validForm, slug: 'x', default_locale: 'he' });
    expect(!result.ok && result.error.fields).toEqual({ slug: 'INVALID_SLUG', enabled_locales: 'INVALID_LOCALES', name: 'INVALID_NAME' });
  });
});
