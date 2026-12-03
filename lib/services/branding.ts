import type { Result } from '@/lib/errors';
import type { MediaStorage } from '@/lib/integrations/media-storage';
import { storeImage } from './images';
import { callRpc, type RpcClient } from './rpc';

// The restaurant's look: template, colours, font and styles, logo and cover. Every change is also
// kept as a design version in the database (design_versions).

export type BrandingPayload = {
  template: string;
  colors: Record<string, string>;
  font: string;
  button_style: string;
  card_style: string;
  image_size: string;
};

export function saveBranding(db: RpcClient, restaurantId: string, input: BrandingPayload) {
  return callRpc<null>(db, 'branding_save', { p_restaurant: restaurantId, p: input });
}

/** Stores a new logo or cover and deletes the previous file once the database points to the new one. */
export async function replaceBrandingImage(
  deps: { db: RpcClient; storage: MediaStorage },
  input: { restaurantId: string; kind: 'logo' | 'cover'; bytes: Uint8Array },
): Promise<Result<null>> {
  const result = await storeImage(deps, { restaurantId: input.restaurantId, kind: input.kind, bytes: input.bytes }, (path) =>
    callRpc<string | null>(deps.db, 'branding_set_image', { p_restaurant: input.restaurantId, p_kind: input.kind, p_path: path }),
  );
  if (!result.ok) return result;
  if (result.data) await deps.storage.remove([result.data]);
  return { ok: true, data: null };
}

export async function removeBrandingImage(
  deps: { db: RpcClient; storage: MediaStorage },
  input: { restaurantId: string; kind: 'logo' | 'cover' },
): Promise<Result<null>> {
  const result = await callRpc<string | null>(deps.db, 'branding_set_image', {
    p_restaurant: input.restaurantId,
    p_kind: input.kind,
    p_path: null,
  });
  if (!result.ok) return result;
  if (result.data) await deps.storage.remove([result.data]);
  return { ok: true, data: null };
}
