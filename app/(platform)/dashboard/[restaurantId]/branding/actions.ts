'use server';

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';
import type { UploadResult } from '@/components/owner/image-picker';
import { currentUser } from '@/lib/auth/context';
import { storefrontChanged } from '@/lib/cache';
import { createServerSupabase } from '@/lib/db/server';
import { supabaseMediaStorage } from '@/lib/integrations/media-storage';
import { MAX_UPLOAD_BYTES } from '@/lib/media';
import { failureState, type FormState } from '@/lib/owner/form-state';
import { isUuid, ownerPath } from '@/lib/owner/ids';
import { removeBrandingImage, replaceBrandingImage, saveBranding, type BrandingPayload } from '@/lib/services/branding';

// Branding Server Actions. The database allows them to restaurant-wide members with branding.write
// (the owner and the menu manager) and keeps every change as a design version.

const KINDS = new Set(['logo', 'cover']);

export async function saveBrandingAction(restaurantId: string, input: BrandingPayload): Promise<FormState> {
  if (!isUuid(restaurantId)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const payload: BrandingPayload = {
    template: String(input?.template ?? ''),
    colors: {
      primary: String(input?.colors?.primary ?? ''),
      background: String(input?.colors?.background ?? ''),
      text: String(input?.colors?.text ?? ''),
    },
    font: String(input?.font ?? ''),
    button_style: String(input?.button_style ?? ''),
    card_style: String(input?.card_style ?? ''),
    image_size: String(input?.image_size ?? ''),
  };
  const result = await saveBranding(await createServerSupabase(), restaurantId, payload);
  if (!result.ok) return failureState(result);
  storefrontChanged(restaurantId);
  redirect(ownerPath(restaurantId, 'branding', { notice: 'branding-saved' }));
}

export async function uploadBrandingImageAction(restaurantId: string, kind: string, formData: FormData): Promise<UploadResult> {
  if (!isUuid(restaurantId) || !KINDS.has(kind)) return { error: 'NOT_FOUND' };
  if (!(await currentUser())) return { error: 'SESSION_EXPIRED' };
  const file = formData.get('image');
  if (!file || typeof file === 'string') return { error: 'INVALID_IMAGE' };
  if (file.size > MAX_UPLOAD_BYTES) return { error: 'IMAGE_TOO_LARGE' };
  const supabase = await createServerSupabase();
  const result = await replaceBrandingImage(
    { db: supabase, storage: supabaseMediaStorage(supabase) },
    { restaurantId, kind: kind as 'logo' | 'cover', bytes: new Uint8Array(await file.arrayBuffer()) },
  );
  if (!result.ok) return { error: result.error.key };
  storefrontChanged(restaurantId);
  refresh();
}

export async function removeBrandingImageAction(restaurantId: string, kind: string): Promise<void> {
  if (!isUuid(restaurantId) || !KINDS.has(kind)) return;
  if (!(await currentUser())) redirect('/login');
  const supabase = await createServerSupabase();
  const result = await removeBrandingImage({ db: supabase, storage: supabaseMediaStorage(supabase) }, { restaurantId, kind: kind as 'logo' | 'cover' });
  if (!result.ok) redirect(ownerPath(restaurantId, 'branding', { error: result.error.key }));
  storefrontChanged(restaurantId);
  refresh();
}
