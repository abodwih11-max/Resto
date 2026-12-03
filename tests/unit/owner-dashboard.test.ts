import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { DbError } from '@/lib/errors';
import type { MediaStorage } from '@/lib/integrations/media-storage';
import { MAX_UPLOAD_BYTES, mediaUrl, thumbPath } from '@/lib/media';
import { addonRule } from '@/lib/owner/addon-rule';
import { branchParam, isUuid, ownerPath } from '@/lib/owner/ids';
import { replaceBrandingImage } from '@/lib/services/branding';
import { processImage, storeImage } from '@/lib/services/images';
import { removeProductImage, saveCategory, saveProduct } from '@/lib/services/menu';
import type { RpcClient } from '@/lib/services/rpc';
import { isOvernight, localDateTimeInput, toHoursPayload, weekFromShifts } from '@/lib/validation/branch';
import { brandingInput, contrastRatio, contrastWarnings, readableOn } from '@/lib/validation/branding';
import {
  cleanLocalized,
  menuSlugSuggestion,
  parsePrice,
  parseWholeNumber,
  priceForDb,
  priceText,
  transliterate,
} from '@/lib/validation/localized';
import { toAddonGroupPayload, toProductPayload, type ProductFormValues } from '@/lib/validation/menu';

const RID = '10000000-0000-4000-8000-00000000000a';
const PID = '40000000-0000-4000-8000-0000000000a1';

function fakeDb(replies: Record<string, { data?: unknown; error?: DbError }> = {}) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const db: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args });
      const reply = replies[fn] ?? {};
      return Promise.resolve({ data: reply.data ?? null, error: reply.error ?? null });
    },
  };
  return { db, calls };
}

function fakeStorage(options: { failOn?: string; forbidden?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const removed: string[] = [];
  const storage: MediaStorage = {
    async upload(path, bytes) {
      if (options.failOn && path.includes(options.failOn)) return { ok: false, forbidden: Boolean(options.forbidden) };
      files.set(path, bytes);
      return { ok: true };
    },
    async remove(paths) {
      for (const path of paths) {
        removed.push(path);
        files.delete(path);
      }
    },
  };
  return { storage, files, removed };
}

async function photo(width: number, height: number, format: 'png' | 'jpeg' = 'jpeg'): Promise<Uint8Array> {
  const image = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } } });
  return new Uint8Array(await (format === 'png' ? image.png() : image.jpeg()).toBuffer());
}

describe('prices and numbers as typed on a phone', () => {
  it.each([
    ['25', 25],
    ['25.5', 25.5],
    ['٢٥٫٥', 25.5],
    ['25,50', 25.5],
    ['₪ 25', 25],
    ['1,200', 1200],
    ['0', 0],
    [32.5, 32.5],
    [0.1, 0.1],
  ])('%s is a price', (input, price) => {
    expect(parsePrice(input)).toBe(price);
  });

  it.each(['', 'abc', '-1', '1.005', '100000', '25₪5', Number.NaN, -3])('%s is not', (input) => {
    expect(parsePrice(input)).toBeNull();
  });

  it('sends unreadable prices as typed, so the database names the field', () => {
    expect(priceForDb('١٢')).toBe(12);
    expect(priceForDb('twelve')).toBe('twelve');
    expect(priceText(28.5)).toBe('28.5');
    expect(priceText(30)).toBe('30');
    expect(priceText(null)).toBe('');
  });

  it('reads whole numbers with Arabic digits', () => {
    expect(parseWholeNumber('٢٠')).toBe(20);
    expect(parseWholeNumber('20.5')).toBeNull();
    expect(parseWholeNumber('')).toBeNull();
  });
});

describe('texts in three languages', () => {
  it('keeps trimmed, non-empty texts of the supported languages only', () => {
    expect(cleanLocalized({ ar: '  شاورما ', he: '', en: 'Shawarma', fr: 'x', de: 1 })).toEqual({ ar: 'شاورما', en: 'Shawarma' });
    expect(cleanLocalized(null)).toEqual({});
  });

  it('suggests readable link names from Arabic, Hebrew or English names', () => {
    expect(transliterate('شاورما')).toBe('shawrma');
    expect(menuSlugSuggestion({ ar: 'شاورما' })).toBe('shawrma');
    expect(menuSlugSuggestion({ ar: 'شاورما', en: 'Chicken Shawarma!' })).toBe('chicken-shawarma');
    expect(menuSlugSuggestion({ he: 'פלאפל' })).toBe('plapl');
    expect(menuSlugSuggestion({ ar: 'وجبة ٢' })).toBe('wjba-2');
    expect(menuSlugSuggestion({ ar: '؟' })).toBe('');
  });
});

describe('menu payloads', () => {
  const base: ProductFormValues = {
    category_id: '30000000-0000-4000-8000-0000000000a1',
    name: { ar: ' فلافل ', en: '' },
    description: { ar: '' },
    pricing: 'single',
    price: '١٠',
    variants: [{ name: { ar: 'عادي' }, price: '25', is_default: false }],
    addon_group_ids: ['42000000-0000-4000-8000-0000000000a1', '42000000-0000-4000-8000-0000000000a1'],
    is_visible: true,
    is_available: true,
    is_featured: false,
    is_new: true,
  };

  it('a single price ignores the sizes, and a new product gets a link name', () => {
    const payload = toProductPayload(base);
    expect(payload.price).toBe(10);
    expect(payload.variants).toEqual([]);
    expect(payload.name).toEqual({ ar: 'فلافل' });
    expect(payload.addon_group_ids).toHaveLength(1);
    expect(payload).toHaveProperty('slug', 'flafl');
  });

  it('sizes send full prices and no single price; an edited product keeps its link', () => {
    const payload = toProductPayload({
      ...base,
      id: '40000000-0000-4000-8000-0000000000a9',
      pricing: 'sizes',
      variants: [
        { name: { ar: 'عادي' }, price: '25', is_default: false },
        { id: '41000000-0000-4000-8000-0000000000a2', name: { ar: 'كبير' }, price: '٣٢', is_default: true },
      ],
    });
    expect(payload.price).toBeNull();
    expect(payload.variants).toEqual([
      { id: null, name: { ar: 'عادي' }, price: 25, is_default: false },
      { id: '41000000-0000-4000-8000-0000000000a2', name: { ar: 'كبير' }, price: 32, is_default: true },
    ]);
    expect(payload).not.toHaveProperty('slug');
  });

  it('an add-on group: required means at least one; empty maximum means no limit; empty price is free', () => {
    const optional = toAddonGroupPayload({
      name: { ar: 'إضافات' },
      required: false,
      min_select: '3',
      max_select: '',
      addons: [{ name: { ar: 'جبنة' }, price: '', is_available: true }],
    });
    expect(optional).toMatchObject({ min_select: 0, max_select: null, addons: [{ price: 0 }] });
    const required = toAddonGroupPayload({
      name: { ar: 'الصوص' },
      required: true,
      min_select: '',
      max_select: '٢',
      addons: [{ name: { ar: 'ثوم' }, price: '1.5', is_available: false }],
    });
    expect(required).toMatchObject({ min_select: 1, max_select: 2, addons: [{ price: 1.5, is_available: false }] });
    expect(toAddonGroupPayload({ name: { ar: 'x' }, required: true, min_select: 'abc', max_select: 'x', addons: [] }))
      .toMatchObject({ min_select: 'abc', max_select: 'x' });
  });

  it('describes choice rules', () => {
    expect(addonRule(0, null)).toEqual({ key: 'optionalAny' });
    expect(addonRule(0, 2)).toEqual({ key: 'optionalUpTo', max: 2 });
    expect(addonRule(1, 1)).toEqual({ key: 'requiredOne' });
    expect(addonRule(2, null)).toEqual({ key: 'requiredAtLeast', min: 2 });
    expect(addonRule(1, 3)).toEqual({ key: 'requiredRange', min: 1, max: 3 });
    expect(addonRule(2, 2)).toEqual({ key: 'requiredExactly', count: 2 });
  });
});

describe('the weekly hours editor', () => {
  it('turns stored shifts into days and back', () => {
    const shifts = [
      { id: 'a', day: 0, opens: '00:00', closes: '24:00' },
      { id: 'b', day: 5, opens: '18:00', closes: '02:00' },
      { id: 'c', day: 1, opens: '17:00', closes: '23:00' },
      { id: 'd', day: 1, opens: '10:00', closes: '15:00' },
    ];
    const week = weekFromShifts(shifts);
    expect(week[0]?.mode).toBe('allday');
    expect(week[1]).toEqual({ mode: 'open', shifts: [{ opens: '10:00', closes: '15:00' }, { opens: '17:00', closes: '23:00' }] });
    expect(week[2]?.mode).toBe('closed');
    expect(toHoursPayload(week)).toEqual([
      { day: 0, opens: '00:00', closes: '24:00' },
      { day: 1, opens: '10:00', closes: '15:00' },
      { day: 1, opens: '17:00', closes: '23:00' },
      { day: 5, opens: '18:00', closes: '02:00' },
    ]);
  });

  it('knows a night shift', () => {
    expect(isOvernight({ opens: '18:00', closes: '02:00' })).toBe(true);
    expect(isOvernight({ opens: '10:00', closes: '23:00' })).toBe(false);
    expect(isOvernight({ opens: '25:00', closes: '02:00' })).toBe(false);
  });

  it('writes date-time inputs in the branch time zone', () => {
    // 2026-12-03 22:30 UTC is 00:30 the next day in Jerusalem (UTC+2 in winter)
    expect(localDateTimeInput(new Date('2026-12-03T22:30:00Z'), 'Asia/Jerusalem')).toBe('2026-12-04T00:30');
  });
});

describe('branding colours', () => {
  it('measures contrast like WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
    expect(readableOn('#ffffff')).toBe('#000000');
    expect(readableOn('#1c1917')).toBe('#ffffff');
  });

  it('warns about hard-to-read text and buttons, and is quiet otherwise', () => {
    expect(contrastWarnings({ primary: '#c2410c', background: '#ffffff', text: '#1c1917' })).toEqual([]);
    expect(contrastWarnings({ primary: '#fefefe', background: '#ffffff', text: '#cccccc' })).toEqual(['text', 'primary']);
  });

  it('fills defaults for a restaurant that chose nothing yet', () => {
    expect(brandingInput(null)).toMatchObject({ template: 'modern', font: 'plex', colors: { background: '#ffffff' } });
    expect(
      brandingInput({
        template: 'fast_food',
        colors: { primary: '#ABCDEF', text: 'red' },
        font: 'comic',
        button_style: 'pill',
        card_style: 'flat',
        image_size: 'large',
        logo_path: null,
        cover_path: null,
      }),
    ).toMatchObject({ template: 'fast_food', font: 'plex', colors: { primary: '#abcdef', text: '#1c1917' } });
  });
});

describe('addresses and media', () => {
  it('builds dashboard addresses and checks ids', () => {
    expect(ownerPath(RID)).toBe(`/dashboard/${RID}`);
    expect(ownerPath(RID, 'hours', { branch: 'b', notice: null })).toBe(`/dashboard/${RID}/hours?branch=b`);
    expect(isUuid(RID)).toBe(true);
    expect(isUuid('../admin')).toBe(false);
    expect(branchParam(['a', 'b'])).toBeNull();
  });

  it('gives public file addresses, with the small copy of product photos', () => {
    const path = `${RID}/products/abc-def.webp`;
    expect(thumbPath(path)).toBe(`${RID}/products/abc-def-480.webp`);
    expect(mediaUrl(path)).toMatch(new RegExp(`/storage/v1/object/public/media/${RID}/products/abc-def\\.webp$`));
    expect(mediaUrl(path, 'thumb')).toMatch(/abc-def-480\.webp$/);
    expect(mediaUrl(null)).toBeNull();
  });
});

describe('photo processing', () => {
  it('scales product photos down to WebP with a small copy for lists', async () => {
    const result = await processImage(await photo(3000, 2000), 'product');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const main = await sharp(result.data.main).metadata();
    const thumb = await sharp(result.data.thumb!).metadata();
    expect([main.format, main.width, main.height]).toEqual(['webp', 1200, 800]);
    expect([thumb.format, thumb.width, thumb.height]).toEqual(['webp', 480, 320]);
  });

  it('turns photos upright and drops their metadata (no GPS of the kitchen)', async () => {
    const tagged = await sharp(await photo(400, 200))
      .withMetadata({ orientation: 6 })
      .withExif({ IFD0: { Copyright: 'kitchen' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(tagged).metadata()).exif).toBeDefined();
    const result = await processImage(new Uint8Array(tagged), 'product');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const meta = await sharp(result.data.main).metadata();
    expect([meta.width, meta.height]).toEqual([200, 400]);
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it('keeps a logo small and does not enlarge small images', async () => {
    const result = await processImage(await photo(300, 300, 'png'), 'logo');
    expect(result.ok && result.data.thumb).toBe(null);
    if (!result.ok) return;
    expect((await sharp(result.data.main).metadata()).width).toBe(300);
  });

  it('refuses what is not a photo', async () => {
    expect(await processImage(new TextEncoder().encode('<svg onload=alert(1)>'), 'product')).toEqual({
      ok: false,
      error: { key: 'INVALID_IMAGE' },
    });
    expect(await processImage(new Uint8Array(), 'product')).toMatchObject({ ok: false, error: { key: 'INVALID_IMAGE' } });
    expect(await processImage(new Uint8Array(MAX_UPLOAD_BYTES + 1), 'product')).toMatchObject({
      ok: false,
      error: { key: 'IMAGE_TOO_LARGE' },
    });
  });
});

describe('storing photos', () => {
  it('stores the photo and its small copy under the restaurant folder, then records it', async () => {
    const { storage, files } = fakeStorage();
    const recorded: string[] = [];
    const result = await storeImage({ storage }, { restaurantId: RID, kind: 'product', bytes: await photo(800, 600) }, async (path) => {
      recorded.push(path);
      return { ok: true, data: 'image-id' };
    });
    expect(result).toEqual({ ok: true, data: 'image-id' });
    expect(recorded[0]).toMatch(new RegExp(`^${RID}/products/[0-9a-f-]{36}\\.webp$`));
    expect([...files.keys()].sort()).toEqual([recorded[0], thumbPath(recorded[0]!)].sort());
  });

  it('removes the stored files when the database refuses the photo', async () => {
    const { storage, files, removed } = fakeStorage();
    const result = await storeImage({ storage }, { restaurantId: RID, kind: 'product', bytes: await photo(100, 100) }, async () => ({
      ok: false,
      error: { key: 'TOO_MANY_IMAGES' },
    }));
    expect(result).toEqual({ ok: false, error: { key: 'TOO_MANY_IMAGES' } });
    expect(files.size).toBe(0);
    expect(removed).toHaveLength(2);
  });

  it('reports a refused upload as forbidden and records nothing', async () => {
    const { storage } = fakeStorage({ failOn: '/products/', forbidden: true });
    let called = false;
    const result = await storeImage({ storage }, { restaurantId: RID, kind: 'product', bytes: await photo(100, 100) }, async () => {
      called = true;
      return { ok: true, data: null };
    });
    expect(result).toEqual({ ok: false, error: { key: 'FORBIDDEN' } });
    expect(called).toBe(false);
  });

  it('a new logo replaces the old file once the database points to it', async () => {
    const old = `${RID}/branding/old-logo-file.webp`;
    const { db, calls } = fakeDb({ branding_set_image: { data: old } });
    const { storage, files, removed } = fakeStorage();
    const result = await replaceBrandingImage({ db, storage }, { restaurantId: RID, kind: 'logo', bytes: await photo(600, 600, 'png') });
    expect(result).toEqual({ ok: true, data: null });
    expect(calls[0]).toMatchObject({ fn: 'branding_set_image', args: { p_restaurant: RID, p_kind: 'logo' } });
    expect(files.size).toBe(1);
    expect(removed).toEqual([old]);
  });

  it('removing a product photo deletes both of its files', async () => {
    const path = `${RID}/products/abc-photo-file.webp`;
    const { db } = fakeDb({ menu_remove_product_image: { data: path } });
    const { storage, removed } = fakeStorage();
    expect(await removeProductImage({ db, storage }, { restaurantId: RID, imageId: PID })).toEqual({ ok: true, data: null });
    expect(removed).toEqual([path, thumbPath(path)]);
  });
});

describe('menu services', () => {
  it('reports the database field problems of a product', async () => {
    const { db, calls } = fakeDb({
      menu_save_product: {
        error: {
          code: 'RV001',
          message: 'INVALID_PRICE',
          details: JSON.stringify({ errors: [{ field: 'variants.1.price', key: 'INVALID_PRICE' }, { field: 'name', key: 'DEFAULT_TEXT_REQUIRED' }] }),
        },
      },
    });
    const result = await saveProduct(db, RID, {
      category_id: 'c',
      name: {},
      description: {},
      pricing: 'sizes',
      price: '',
      variants: [
        { name: { ar: 'أ' }, price: '1', is_default: false },
        { name: { ar: 'ب' }, price: 'x', is_default: false },
      ],
      addon_group_ids: [],
      is_visible: true,
      is_available: true,
      is_featured: false,
      is_new: false,
    });
    expect(result).toEqual({
      ok: false,
      error: { key: 'INVALID_PRICE', fields: { 'variants.1.price': 'INVALID_PRICE', name: 'DEFAULT_TEXT_REQUIRED' } },
    });
    expect(calls[0]?.args?.p).toMatchObject({ price: null, variants: [{ price: 1 }, { price: 'x' }] });
  });

  it('asks for at least one size before calling the database', async () => {
    const { db, calls } = fakeDb();
    const result = await saveProduct(db, RID, {
      category_id: 'c',
      name: { ar: 'x' },
      description: {},
      pricing: 'sizes',
      price: '',
      variants: [],
      addon_group_ids: [],
      is_visible: true,
      is_available: true,
      is_featured: false,
      is_new: false,
    });
    expect(result).toEqual({ ok: false, error: { key: 'REQUIRED', fields: { variants: 'REQUIRED' } } });
    expect(calls).toHaveLength(0);
  });

  it('suggests a link name for a new section only', async () => {
    const { db, calls } = fakeDb({ menu_save_category: { data: 'id' } });
    await saveCategory(db, RID, { name: { ar: 'مشروبات' }, is_visible: true });
    await saveCategory(db, RID, { id: 'x', name: { ar: 'مشروبات' }, is_visible: true });
    expect(calls[0]?.args?.p).toMatchObject({ slug: 'mshrwbat' });
    expect(calls[1]?.args?.p).not.toHaveProperty('slug');
  });
});
