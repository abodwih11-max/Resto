// The visitor's cart. Pure functions, safe in the browser. Prices here are only a preview: the
// server sends ids and quantities, and place_order prices everything again from the database.
// Money is counted in agorot (cents) so 12.5 + 0.1 stays exact.
import type { AddonView, BranchView, ProductView } from '@/lib/storefront/view';

export const MAX_QUANTITY = 20; // per line (place_order: INVALID_QUANTITY)
export const MAX_LINES = 50; // per order (place_order: TOO_MANY_ITEMS)
export const MAX_ITEM_NOTE = 200; // place_order: NOTE_TOO_LONG
export const MAX_ORDER_NOTES = 500; // place_order: NOTES_TOO_LONG

export type CartLine = {
  key: string;
  productId: string;
  variantId: string | null;
  addonIds: string[];
  quantity: number;
  note: string;
};

export type Selection = { variantId: string | null; addonIds: string[] };

export const toCents = (amount: number): number => Math.round(amount * 100);
export const fromCents = (cents: number): number => cents / 100;

/** Two lines with the same product, size, options and note are one line with a bigger quantity. */
export function lineKey(productId: string, variantId: string | null, addonIds: readonly string[], note: string): string {
  return [productId, variantId ?? '', [...addonIds].sort().join('+'), note.trim()].join('|');
}

export function makeLine(productId: string, selection: Selection, quantity: number, note: string): CartLine {
  const cleanNote = note.trim().slice(0, MAX_ITEM_NOTE);
  return {
    key: lineKey(productId, selection.variantId, selection.addonIds, cleanNote),
    productId,
    variantId: selection.variantId,
    addonIds: [...selection.addonIds].sort(),
    quantity: clampQuantity(quantity),
    note: cleanNote,
  };
}

export function clampQuantity(quantity: number): number {
  return Math.min(MAX_QUANTITY, Math.max(1, Math.floor(Number.isFinite(quantity) ? quantity : 1)));
}

/** The size picked when the sheet opens: the restaurant's default, else the first one in stock. */
export function defaultSelection(product: ProductView): Selection {
  const variant = product.variants.find((v) => v.isDefault && v.available) ?? product.variants.find((v) => v.available);
  return { variantId: variant?.id ?? null, addonIds: [] };
}

/** Picking an option: groups of one behave like radio buttons, others stop at their maximum. */
export function toggleAddon(product: ProductView, selection: Selection, groupId: string, addonId: string): Selection {
  const group = product.groups.find((g) => g.id === groupId);
  const addon = group?.addons.find((a) => a.id === addonId);
  if (!group || !addon || !addon.available) return selection;
  const inGroup = new Set(group.addons.map((a) => a.id));
  const chosen = selection.addonIds.filter((id) => inGroup.has(id));
  const others = selection.addonIds.filter((id) => !inGroup.has(id));
  let next: string[];
  if (chosen.includes(addonId)) {
    next = chosen.filter((id) => id !== addonId);
  } else if (group.max === 1) {
    next = [addonId];
  } else if (group.max !== null && chosen.length >= group.max) {
    return selection;
  } else {
    next = [...chosen, addonId];
  }
  return { ...selection, addonIds: [...others, ...next] };
}

export type GroupProblem = { groupId: string; name: string; min: number; max: number | null; chosen: number };

export type SelectionCheck = {
  /** the product has sizes and none (or a sold-out one) is picked */
  sizeMissing: boolean;
  groups: GroupProblem[];
  ok: boolean;
};

/** Same rules as place_order: a size when there are sizes, each group within its min and max. */
export function checkSelection(product: ProductView, selection: Selection): SelectionCheck {
  const variant = product.variants.find((v) => v.id === selection.variantId);
  const sizeMissing = product.variants.length > 0 ? !variant || !variant.available : selection.variantId !== null;
  const groups: GroupProblem[] = [];
  for (const group of product.groups) {
    const chosen = group.addons.filter((a) => selection.addonIds.includes(a.id)).length;
    if (chosen < group.min || (group.max !== null && chosen > group.max)) {
      groups.push({ groupId: group.id, name: group.name, min: group.min, max: group.max, chosen });
    }
  }
  const known = new Set(product.groups.flatMap((g) => g.addons.filter((a) => a.available).map((a) => a.id)));
  const strays = selection.addonIds.some((id) => !known.has(id));
  return { sizeMissing, groups, ok: product.available && !sizeMissing && groups.length === 0 && !strays };
}

/** One unit with its options, in agorot; null when the product cannot be priced. */
export function unitCents(product: ProductView, selection: Selection): number | null {
  let base: number | null;
  if (product.variants.length > 0) {
    const variant = product.variants.find((v) => v.id === selection.variantId);
    base = variant ? variant.price : null;
  } else {
    base = product.price;
  }
  if (base === null) return null;
  const addons = chosenAddons(product, selection.addonIds);
  return toCents(base) + addons.reduce((sum, a) => sum + toCents(a.price), 0);
}

export function chosenAddons(product: ProductView, addonIds: readonly string[]): AddonView[] {
  return product.groups.flatMap((g) => g.addons.filter((a) => addonIds.includes(a.id)));
}

export type PricedLine = {
  line: CartLine;
  product: ProductView;
  variantName: string | null;
  addons: AddonView[];
  unitCents: number;
  totalCents: number;
};

export type PricedCart = {
  lines: PricedLine[];
  /** lines that can no longer be ordered (sold out, removed, options changed) */
  dropped: CartLine[];
  subtotalCents: number;
  count: number;
};

export function priceCart(lines: readonly CartLine[], products: Map<string, ProductView>): PricedCart {
  const priced: PricedLine[] = [];
  const dropped: CartLine[] = [];
  for (const line of lines) {
    const product = products.get(line.productId);
    const selection = { variantId: line.variantId, addonIds: line.addonIds };
    const unit = product ? unitCents(product, selection) : null;
    if (!product || unit === null || !checkSelection(product, selection).ok) {
      dropped.push(line);
      continue;
    }
    priced.push({
      line,
      product,
      variantName: product.variants.find((v) => v.id === line.variantId)?.name ?? null,
      addons: chosenAddons(product, line.addonIds),
      unitCents: unit,
      totalCents: unit * line.quantity,
    });
  }
  return {
    lines: priced,
    dropped,
    subtotalCents: priced.reduce((sum, p) => sum + p.totalCents, 0),
    count: priced.reduce((sum, p) => sum + p.line.quantity, 0),
  };
}

export function addLine(lines: readonly CartLine[], line: CartLine): CartLine[] {
  const existing = lines.find((l) => l.key === line.key);
  if (existing) {
    return lines.map((l) => (l.key === line.key ? { ...l, quantity: clampQuantity(l.quantity + line.quantity) } : l));
  }
  if (lines.length >= MAX_LINES) return [...lines];
  return [...lines, line];
}

/** Zero removes the line. */
export function setLineQuantity(lines: readonly CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return lines.filter((l) => l.key !== key);
  return lines.map((l) => (l.key === key ? { ...l, quantity: clampQuantity(quantity) } : l));
}

export type OrderType = 'delivery' | 'pickup';

export function deliveryFeeCents(branch: BranchView, type: OrderType, zoneId: string | null): number {
  if (type !== 'delivery') return 0;
  const zone = branch.zones.find((z) => z.id === zoneId);
  return zone ? toCents(zone.fee) : 0;
}

/** place_order: the branch minimum and, for delivery, the zone minimum both apply. */
export function minimumCents(branch: BranchView, type: OrderType, zoneId: string | null): number {
  const zone = type === 'delivery' ? branch.zones.find((z) => z.id === zoneId) : undefined;
  return Math.max(toCents(branch.minOrder), toCents(zone?.minOrder ?? 0));
}

/** Order types the branch offers, delivery first. */
export function orderTypes(branch: BranchView): OrderType[] {
  const types: OrderType[] = [];
  if (branch.acceptsDelivery && branch.zones.length > 0) types.push('delivery');
  if (branch.acceptsPickup) types.push('pickup');
  return types;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A cart read back from the browser's storage: anything malformed is dropped. */
export function parseStoredCart(raw: unknown): CartLine[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { lines?: unknown }).lines)
    ? ((raw as { lines: unknown[] }).lines)
    : [];
  const lines: CartLine[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const { productId, variantId, addonIds, quantity, note } = item as Record<string, unknown>;
    if (typeof productId !== 'string' || !ID.test(productId)) continue;
    if (variantId !== null && (typeof variantId !== 'string' || !ID.test(variantId))) continue;
    if (!Array.isArray(addonIds) || !addonIds.every((id) => typeof id === 'string' && ID.test(id))) continue;
    if (typeof quantity !== 'number') continue;
    const line = makeLine(productId, { variantId: variantId as string | null, addonIds: addonIds as string[] }, quantity, typeof note === 'string' ? note : '');
    if (!lines.some((l) => l.key === line.key) && lines.length < MAX_LINES) lines.push(line);
  }
  return lines;
}
