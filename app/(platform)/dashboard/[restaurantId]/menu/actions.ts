'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import type { UploadResult } from '@/components/owner/image-picker';
import { currentUser } from '@/lib/auth/context';
import { storefrontChanged } from '@/lib/cache';
import { createServerSupabase } from '@/lib/db/server';
import { supabaseMediaStorage } from '@/lib/integrations/media-storage';
import { MAX_UPLOAD_BYTES } from '@/lib/media';
import { failureState, formValues, type FormState } from '@/lib/owner/form-state';
import { isUuid, ownerPath } from '@/lib/owner/ids';
import {
  addProductImage,
  deleteAddonGroup,
  deleteCategory,
  deleteProduct,
  moveMenuItem,
  removeProductImage,
  saveAddonGroup,
  saveCategory,
  saveProduct,
  setProductFlag,
} from '@/lib/services/menu';
import { localizedFromForm } from '@/lib/validation/localized';
import { addonGroupFormSchema, isMoveKind, isProductFlag, productFormSchema } from '@/lib/validation/menu';

// The menu's Server Actions. Each one is a public endpoint: it checks that someone is signed in,
// and the database checks again, on every call, that this user may change this restaurant's menu.

/** Where an inline action (switch, move, remove) returns to; only dashboard sections. */
function backTo(restaurantId: string, section: string, error?: string) {
  const safe = /^[a-z0-9/-]{0,120}$/.test(section) ? section : 'menu';
  return ownerPath(restaurantId, safe, { error });
}

async function signedIn(): Promise<boolean> {
  return (await currentUser()) !== null;
}

// --- sections ---------------------------------------------------------------------------------

export async function saveCategoryAction(
  restaurantId: string,
  categoryId: string | null,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  if (!isUuid(restaurantId) || (categoryId !== null && !isUuid(categoryId))) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const result = await saveCategory(await createServerSupabase(), restaurantId, {
    id: categoryId ?? undefined,
    name: localizedFromForm(formData, 'name'),
    is_visible: formData.get('is_visible') === 'on',
  });
  if (!result.ok) return failureState(result, formValues(formData));
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'menu', { notice: 'category-saved' }));
}

export async function deleteCategoryAction(restaurantId: string, categoryId: string, _prev: FormState): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(categoryId)) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const result = await deleteCategory(await createServerSupabase(), restaurantId, categoryId);
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'menu', { notice: 'category-deleted' }));
}

export async function moveItemAction(
  restaurantId: string,
  kind: string,
  id: string,
  direction: number,
  returnTo: string,
): Promise<void> {
  if (!isUuid(restaurantId) || !isUuid(id) || !isMoveKind(kind)) return;
  if (!(await signedIn())) redirect('/login');
  const result = await moveMenuItem(await createServerSupabase(), restaurantId, kind, id, direction < 0 ? -1 : 1);
  if (!result.ok) redirect(backTo(restaurantId, returnTo, result.error.key));
  storefrontChanged(restaurantId);
  refresh();
}

// --- products ---------------------------------------------------------------------------------

export async function saveProductAction(restaurantId: string, input: unknown): Promise<FormState> {
  if (!isUuid(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const parsed = productFormSchema.safeParse(input);
  if (!parsed.success) return { error: 'UNEXPECTED' };
  const result = await saveProduct(await createServerSupabase(), restaurantId, parsed.data);
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  if (parsed.data.id) redirect(ownerPath(restaurantId, 'menu', { notice: 'product-saved' }));
  redirect(ownerPath(restaurantId, `menu/products/${result.data}`, { notice: 'product-created' }));
}

export async function setProductFlagAction(
  restaurantId: string,
  productId: string,
  flag: string,
  value: boolean,
  returnTo: string,
): Promise<void> {
  if (!isUuid(restaurantId) || !isUuid(productId) || !isProductFlag(flag)) return;
  if (!(await signedIn())) redirect('/login');
  const result = await setProductFlag(await createServerSupabase(), restaurantId, productId, flag, value);
  if (!result.ok) redirect(backTo(restaurantId, returnTo, result.error.key));
  storefrontChanged(restaurantId);
  refresh();
}

export async function deleteProductAction(restaurantId: string, productId: string, _prev: FormState): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(productId)) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const result = await deleteProduct(await createServerSupabase(), restaurantId, productId);
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'menu', { notice: 'product-deleted' }));
}

export async function uploadProductImageAction(restaurantId: string, productId: string, formData: FormData): Promise<UploadResult> {
  if (!isUuid(restaurantId) || !isUuid(productId)) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const file = formData.get('image');
  if (!file || typeof file === 'string') return { error: 'INVALID_IMAGE' };
  if (file.size > MAX_UPLOAD_BYTES) return { error: 'IMAGE_TOO_LARGE' };
  const supabase = await createServerSupabase();
  const result = await addProductImage(
    { db: supabase, storage: supabaseMediaStorage(supabase) },
    { restaurantId, productId, bytes: new Uint8Array(await file.arrayBuffer()) },
  );
  if (!result.ok) return { error: result.error.key };
  storefrontChanged(restaurantId);
  refresh();
}

export async function removeProductImageAction(restaurantId: string, imageId: string, returnTo: string): Promise<void> {
  if (!isUuid(restaurantId) || !isUuid(imageId)) return;
  if (!(await signedIn())) redirect('/login');
  const supabase = await createServerSupabase();
  const result = await removeProductImage({ db: supabase, storage: supabaseMediaStorage(supabase) }, { restaurantId, imageId });
  if (!result.ok) redirect(backTo(restaurantId, returnTo, result.error.key));
  storefrontChanged(restaurantId);
  refresh();
}

// --- add-on groups ----------------------------------------------------------------------------

export async function saveAddonGroupAction(restaurantId: string, input: unknown): Promise<FormState> {
  if (!isUuid(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const parsed = addonGroupFormSchema.safeParse(input);
  if (!parsed.success) return { error: 'UNEXPECTED' };
  const result = await saveAddonGroup(await createServerSupabase(), restaurantId, parsed.data);
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'addons', { notice: 'group-saved' }));
}

export async function deleteAddonGroupAction(restaurantId: string, groupId: string, _prev: FormState): Promise<FormState> {
  if (!isUuid(restaurantId) || !isUuid(groupId)) return { error: 'NOT_FOUND' };
  if (!(await signedIn())) return { error: 'SESSION_EXPIRED' };
  const result = await deleteAddonGroup(await createServerSupabase(), restaurantId, groupId);
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'addons', { notice: 'group-deleted' }));
}
