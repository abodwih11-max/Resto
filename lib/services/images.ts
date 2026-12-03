import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { fail, ok, type Result } from '@/lib/errors';
import type { MediaStorage } from '@/lib/integrations/media-storage';
import { MAX_UPLOAD_BYTES, mediaFolder, THUMB_WIDTH, thumbPath, type MediaKind } from '@/lib/media';

// Every photo is re-encoded on the server before it is stored: turned upright, scaled down, saved
// as WebP, and stripped of its metadata (phone photos carry the GPS position of the kitchen). The
// bucket accepts WebP only, so nothing else can be served from it.

const SIZES: Record<MediaKind, { width: number; height: number; quality: number }> = {
  product: { width: 1200, height: 1200, quality: 80 },
  logo: { width: 512, height: 512, quality: 90 },
  cover: { width: 1920, height: 1080, quality: 80 },
};

const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif', 'tiff']);

export type ProcessedImage = { main: Buffer; thumb: Buffer | null };

export async function processImage(input: Uint8Array, kind: MediaKind): Promise<Result<ProcessedImage>> {
  if (input.byteLength === 0) return fail('INVALID_IMAGE');
  if (input.byteLength > MAX_UPLOAD_BYTES) return fail('IMAGE_TOO_LARGE');
  try {
    const image = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 });
    const meta = await image.metadata();
    if (!meta.format || !ACCEPTED_FORMATS.has(meta.format)) return fail('INVALID_IMAGE');
    const { width, height, quality } = SIZES[kind];
    const upright = image.rotate();
    const main = await upright
      .clone()
      .resize({ width, height, fit: 'inside', withoutEnlargement: true })
      .webp({ quality, alphaQuality: 90 })
      .toBuffer();
    // product photos also get a small copy for lists and menu cards
    const thumb =
      kind === 'product'
        ? await upright
            .clone()
            .resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 75 })
            .toBuffer()
        : null;
    return ok({ main, thumb });
  } catch {
    return fail('INVALID_IMAGE');
  }
}

/** <restaurant_id>/<folder>/<random>.webp: a new name for every upload, so caches never go stale. */
export function newMediaPath(restaurantId: string, kind: MediaKind): string {
  return `${restaurantId}/${mediaFolder(kind)}/${randomUUID()}.webp`;
}

/** Every file stored for a photo path (the photo and, for products, its small copy). */
export function mediaFiles(path: string, kind: MediaKind): string[] {
  return kind === 'product' ? [path, thumbPath(path)] : [path];
}

/**
 * Processes and stores a photo, then lets `record` save its path in the database. When storing or
 * recording fails, the files already stored are removed again so nothing is left behind.
 */
export async function storeImage<T>(
  deps: { storage: MediaStorage },
  input: { restaurantId: string; kind: MediaKind; bytes: Uint8Array },
  record: (path: string) => Promise<Result<T>>,
): Promise<Result<T>> {
  const processed = await processImage(input.bytes, input.kind);
  if (!processed.ok) return processed;
  const path = newMediaPath(input.restaurantId, input.kind);
  const stored = await deps.storage.upload(path, processed.data.main, 'image/webp');
  if (!stored.ok) return fail(stored.forbidden ? 'FORBIDDEN' : 'UPLOAD_FAILED');
  if (processed.data.thumb) {
    const small = await deps.storage.upload(thumbPath(path), processed.data.thumb, 'image/webp');
    if (!small.ok) {
      await deps.storage.remove([path]);
      return fail(small.forbidden ? 'FORBIDDEN' : 'UPLOAD_FAILED');
    }
  }
  const recorded = await record(path);
  if (!recorded.ok) await deps.storage.remove(mediaFiles(path, input.kind));
  return recorded;
}
