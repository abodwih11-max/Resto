// Restaurant photos, logos and covers live in the public Storage bucket "media", under
// <restaurant_id>/products/ and <restaurant_id>/branding/ (see the owner-dashboard migration).
// Safe in the browser: it only builds public addresses.

export const MEDIA_BUCKET = 'media';

/** Uploads larger than this are refused before they reach the server (phones shrink first). */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export type MediaKind = 'product' | 'logo' | 'cover';

export function mediaFolder(kind: MediaKind): 'products' | 'branding' {
  return kind === 'product' ? 'products' : 'branding';
}

/** Width of the small copy kept next to every product photo, for lists and menu cards. */
export const THUMB_WIDTH = 480;

/** The small copy of a product photo: <name>.webp -> <name>-480.webp. */
export function thumbPath(path: string): string {
  return path.replace(/\.webp$/, `-${THUMB_WIDTH}.webp`);
}

/**
 * Public address of a stored file. Files never change (a new upload gets a new name), so browsers
 * and CDNs may keep them for a year. `thumb` gives the small copy of a product photo.
 */
export function mediaUrl(path: string | null | undefined, size: 'full' | 'thumb' = 'full'): string | null {
  if (!path) return null;
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const file = size === 'thumb' ? thumbPath(path) : path;
  return `${base}/storage/v1/object/public/${MEDIA_BUCKET}/${file.split('/').map(encodeURIComponent).join('/')}`;
}
