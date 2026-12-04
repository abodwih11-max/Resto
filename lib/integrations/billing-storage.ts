import 'server-only';

import type { ServerSupabase } from '@/lib/db/server';

export const BILLING_BUCKET = 'billing';

/**
 * Where payment proofs (transfer receipts, photos of a check) are kept: the private "billing"
 * bucket. The Supabase implementation runs with the admin's own session, so Storage policies decide
 * (platform admins with MFA only, payments folders only). Tests replace it with an in-memory fake.
 */
export interface ProofStorage {
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<{ ok: true } | { ok: false; forbidden: boolean }>;
  /** Best effort: an upload whose payment was refused is removed again. */
  remove(paths: string[]): Promise<void>;
  download(path: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export function supabaseProofStorage(supabase: ServerSupabase): ProofStorage {
  const bucket = supabase.storage.from(BILLING_BUCKET);
  return {
    async upload(path, bytes, contentType) {
      const { error } = await bucket.upload(path, bytes, { contentType, cacheControl: 'no-cache', upsert: false });
      if (!error) return { ok: true };
      const status = Number((error as { statusCode?: string | number }).statusCode ?? 0);
      console.error('proof upload failed', status, error.message);
      return { ok: false, forbidden: status === 403 || /row-level security|unauthorized/i.test(error.message) };
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket.remove(paths);
      if (error) console.error('proof removal failed', error.message);
    },
    async download(path) {
      const { data, error } = await bucket.download(path);
      if (error || !data) return null;
      return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type || 'application/octet-stream' };
    },
  };
}
