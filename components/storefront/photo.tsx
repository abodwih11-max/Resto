import type { ComponentProps } from 'react';

/**
 * A stored photo. Plain <img>: the files are already resized WebP (lib/services/images.ts, with a
 * 480 px copy for lists) and cached for a year, so Next's image optimizer would only add a step.
 */
export function Photo({ alt, loading = 'lazy', ...props }: ComponentProps<'img'> & { alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- stored photos are already optimized
  return <img alt={alt} loading={loading} decoding="async" {...props} />;
}
