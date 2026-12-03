import 'server-only';

import sharp from 'sharp';
import type { Storefront } from '@/lib/db/types';
import { mediaUrl } from '@/lib/media';
import { brandingInput } from '@/lib/validation/branding';

// Pictures made from the restaurant's stored photos for link previews and browser icons. The
// photos are public files of the media bucket; nothing here reads private data.

const SHARE = { width: 1200, height: 630 };

async function download(path: string): Promise<Buffer | null> {
  const url = mediaUrl(path);
  if (!url) return null;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) return null;
  return Buffer.from(await response.arrayBuffer());
}

/** The product's first photo, else the cover, else the logo on the brand colour. */
export async function shareImage(data: Storefront, productSlug: string | null): Promise<Buffer | null> {
  const product = productSlug ? data.categories.flatMap((c) => c.products).find((p) => p.slug === productSlug) : undefined;
  const photo = product?.images[0]?.path ?? data.branding?.cover_path ?? null;
  try {
    if (photo) {
      const input = await download(photo);
      if (!input) return null;
      return await sharp(input).resize(SHARE.width, SHARE.height, { fit: 'cover' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    }
    const logoPath = data.branding?.logo_path;
    if (!logoPath) return null;
    const logo = await download(logoPath);
    if (!logo) return null;
    const mark = await sharp(logo).resize(440, 440, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    return await sharp({
      create: { width: SHARE.width, height: SHARE.height, channels: 3, background: brandingInput(data.branding).colors.primary },
    })
      .composite([{ input: mark, gravity: 'center' }])
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();
  } catch (error) {
    console.error('share image failed', error instanceof Error ? error.message : error);
    return null;
  }
}

/** The logo as a square PNG; the 180 px one (iPhone home screen) gets the page background. */
export async function iconImage(data: Storefront, size: 192 | 180): Promise<Buffer | null> {
  const logoPath = data.branding?.logo_path;
  if (!logoPath) return null;
  try {
    const logo = await download(logoPath);
    if (!logo) return null;
    const background = brandingInput(data.branding).colors.background;
    const image = sharp(logo).resize(size, size, {
      fit: 'contain',
      background: size === 180 ? background : { r: 0, g: 0, b: 0, alpha: 0 },
    });
    return await (size === 180 ? image.flatten({ background }) : image).png().toBuffer();
  } catch (error) {
    console.error('icon failed', error instanceof Error ? error.message : error);
    return null;
  }
}
