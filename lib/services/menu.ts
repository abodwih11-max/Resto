import type { LocalizedText } from '@/lib/i18n/config';
import type { MenuEditor } from '@/lib/db/types';
import { fail, type Result } from '@/lib/errors';
import type { MediaStorage } from '@/lib/integrations/media-storage';
import { toAddonGroupPayload, toProductPayload, type AddonGroupFormValues, type MoveKind, type ProductFlag, type ProductFormValues } from '@/lib/validation/menu';
import { menuSlugSuggestion } from '@/lib/validation/localized';
import { mediaFiles, storeImage } from './images';
import { callRpc, type RpcClient } from './rpc';

// The menu as the restaurant edits it: sections, products with their sizes and add-on groups,
// photos. The database functions check permissions and every rule; these wrappers shape payloads.

export function getMenuEditor(db: RpcClient, restaurantId: string) {
  return callRpc<MenuEditor>(db, 'menu_get_editor', { p_restaurant: restaurantId });
}

export function saveCategory(
  db: RpcClient,
  restaurantId: string,
  input: { id?: string; name: LocalizedText; is_visible: boolean },
) {
  return callRpc<string>(db, 'menu_save_category', {
    p_restaurant: restaurantId,
    p: { ...input, ...(input.id ? {} : { slug: menuSlugSuggestion(input.name) }) },
  });
}

export function deleteCategory(db: RpcClient, restaurantId: string, categoryId: string) {
  return callRpc<null>(db, 'menu_delete_category', { p_restaurant: restaurantId, p_category: categoryId });
}

export function moveMenuItem(db: RpcClient, restaurantId: string, kind: MoveKind, id: string, direction: -1 | 1) {
  return callRpc<null>(db, 'menu_move_item', { p_restaurant: restaurantId, p_kind: kind, p_id: id, p_direction: direction });
}

export function saveProduct(db: RpcClient, restaurantId: string, values: ProductFormValues): Promise<Result<string>> {
  if (values.pricing === 'sizes' && values.variants.length === 0) {
    return Promise.resolve(fail('REQUIRED', { variants: 'REQUIRED' }));
  }
  return callRpc<string>(db, 'menu_save_product', { p_restaurant: restaurantId, p: toProductPayload(values) });
}

export function setProductFlag(db: RpcClient, restaurantId: string, productId: string, flag: ProductFlag, value: boolean) {
  return callRpc<null>(db, 'menu_set_product_flag', {
    p_restaurant: restaurantId,
    p_product: productId,
    p_flag: flag,
    p_value: value,
  });
}

export function deleteProduct(db: RpcClient, restaurantId: string, productId: string) {
  return callRpc<null>(db, 'menu_delete_product', { p_restaurant: restaurantId, p_product: productId });
}

export function saveAddonGroup(db: RpcClient, restaurantId: string, values: AddonGroupFormValues) {
  return callRpc<string>(db, 'menu_save_addon_group', { p_restaurant: restaurantId, p: toAddonGroupPayload(values) });
}

export function deleteAddonGroup(db: RpcClient, restaurantId: string, groupId: string) {
  return callRpc<null>(db, 'menu_delete_addon_group', { p_restaurant: restaurantId, p_group: groupId });
}

/** Stores a product photo (WebP, resized) and attaches it to the product. */
export function addProductImage(
  deps: { db: RpcClient; storage: MediaStorage },
  input: { restaurantId: string; productId: string; bytes: Uint8Array },
) {
  return storeImage(deps, { restaurantId: input.restaurantId, kind: 'product', bytes: input.bytes }, (path) =>
    callRpc<string>(deps.db, 'menu_add_product_image', {
      p_restaurant: input.restaurantId,
      p_product: input.productId,
      p_path: path,
    }),
  );
}

/** Detaches a photo, then deletes its file. */
export async function removeProductImage(
  deps: { db: RpcClient; storage: MediaStorage },
  input: { restaurantId: string; imageId: string },
): Promise<Result<null>> {
  const removed = await callRpc<string>(deps.db, 'menu_remove_product_image', {
    p_restaurant: input.restaurantId,
    p_image: input.imageId,
  });
  if (!removed.ok) return removed;
  await deps.storage.remove(mediaFiles(removed.data, 'product'));
  return { ok: true, data: null };
}
