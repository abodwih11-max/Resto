import 'server-only';

import type { ServerSupabase } from '@/lib/db/server';
import { MEDIA_BUCKET } from '@/lib/media';

/**
 * Where restaurant photos are stored. The Supabase implementation runs with the signed-in user's
 * session, so Storage policies decide (only the restaurant's own folders). Services depend on this
 * port, which tests replace with an in-memory fake.
 */
export interface MediaStorage {
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<{ ok: true } | { ok: false; forbidden: boolean }>;
  /** Best effort: a file left behind is harmless, a failed removal is only logged. */
  remove(paths: string[]): Promise<void>;
}

export function supabaseMediaStorage(supabase: ServerSupabase): MediaStorage {
  const bucket = supabase.storage.from(MEDIA_BUCKET);
  return {
    async upload(path, bytes, contentType) {
      const { error } = await bucket.upload(path, bytes, {
        contentType,
        cacheControl: '31536000',
        upsert: false,
      });
      if (!error) return { ok: true };
      const status = Number((error as { statusCode?: string | number }).statusCode ?? 0);
      console.error('media upload failed', status, error.message);
      return { ok: false, forbidden: status === 403 || /row-level security|unauthorized/i.test(error.message) };
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket.remove(paths);
      if (error) console.error('media removal failed', error.message);
    },
  };
}
