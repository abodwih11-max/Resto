// Menu forms: what the browser sends, and the payload the database functions receive. The
// database checks every rule (see supabase/migrations/*_owner_dashboard.sql); here we only shape
// and normalize the input, so a future phone app can send the same payloads.
import { z } from 'zod';
import { latinDigits } from './common';
import { cleanLocalized, menuSlugSuggestion, priceForDb } from './localized';

const text = z.string().max(5000);
const localized = z.object({ ar: text.optional(), he: text.optional(), en: text.optional() });
const id = z.string().uuid();

export const productFormSchema = z.object({
  id: id.optional(),
  category_id: z.string(),
  name: localized,
  description: localized,
  pricing: z.enum(['single', 'sizes']),
  price: z.string().max(40),
  variants: z
    .array(z.object({ id: id.optional(), name: localized, price: z.string().max(40), is_default: z.boolean() }))
    .max(20),
  addon_group_ids: z.array(id).max(20),
  is_visible: z.boolean(),
  is_available: z.boolean(),
  is_featured: z.boolean(),
  is_new: z.boolean(),
});
export type ProductFormValues = z.infer<typeof productFormSchema>;

/** The payload of menu_save_product. New products get a link suggestion from their name. */
export function toProductPayload(values: ProductFormValues) {
  const name = cleanLocalized(values.name);
  const sizes = values.pricing === 'sizes';
  return {
    id: values.id ?? null,
    category_id: values.category_id,
    name,
    description: cleanLocalized(values.description),
    price: sizes ? null : priceForDb(values.price),
    variants: sizes
      ? values.variants.map((v) => ({
          id: v.id ?? null,
          name: cleanLocalized(v.name),
          price: priceForDb(v.price),
          is_default: v.is_default,
        }))
      : [],
    addon_group_ids: [...new Set(values.addon_group_ids)],
    is_visible: values.is_visible,
    is_available: values.is_available,
    is_featured: values.is_featured,
    is_new: values.is_new,
    ...(values.id ? {} : { slug: menuSlugSuggestion(name) }),
  };
}

export const addonGroupFormSchema = z.object({
  id: id.optional(),
  name: localized,
  required: z.boolean(),
  min_select: z.string().max(10),
  max_select: z.string().max(10),
  addons: z
    .array(z.object({ id: id.optional(), name: localized, price: z.string().max(40), is_available: z.boolean() }))
    .max(50),
});
export type AddonGroupFormValues = z.infer<typeof addonGroupFormSchema>;

function wholeOrText(value: string): number | string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const digits = latinDigits(trimmed);
  return /^\d{1,3}$/.test(digits) ? Number(digits) : trimmed;
}

/**
 * The payload of menu_save_addon_group. "Required" means at least one choice; an empty maximum
 * means no limit. Empty prices are free options.
 */
export function toAddonGroupPayload(values: AddonGroupFormValues) {
  const min = wholeOrText(values.min_select);
  return {
    id: values.id ?? null,
    name: cleanLocalized(values.name),
    min_select: values.required ? (min === null || min === 0 ? 1 : min) : 0,
    max_select: wholeOrText(values.max_select),
    addons: values.addons.map((a) => ({
      id: a.id ?? null,
      name: cleanLocalized(a.name),
      price: a.price.trim() ? priceForDb(a.price) : 0,
      is_available: a.is_available,
    })),
  };
}

export const PRODUCT_FLAGS = ['is_visible', 'is_available', 'is_featured', 'is_new'] as const;
export type ProductFlag = (typeof PRODUCT_FLAGS)[number];

export function isProductFlag(value: unknown): value is ProductFlag {
  return typeof value === 'string' && (PRODUCT_FLAGS as readonly string[]).includes(value);
}

export const MOVE_KINDS = ['category', 'product', 'addon_group', 'image'] as const;
export type MoveKind = (typeof MOVE_KINDS)[number];

export function isMoveKind(value: unknown): value is MoveKind {
  return typeof value === 'string' && (MOVE_KINDS as readonly string[]).includes(value);
}
