// The restaurant's branding as CSS variables and data attributes on the page's <body>
// (app/storefront.css reads them). The template changes the layout only; the data is the same.
import type { CSSProperties } from 'react';
import type { Branding } from '@/lib/db/types';
import { brandingInput, contrastRatio, luminance, readableOn } from '@/lib/validation/branding';

export type StorefrontTheme = {
  style: CSSProperties;
  attributes: {
    'data-template': string;
    'data-font': string;
    'data-buttons': string;
    'data-cards': string;
    'data-images': string;
  };
  /** browser bar colour on phones */
  themeColor: string;
};

export function storefrontTheme(branding: Branding | null): StorefrontTheme {
  const input = brandingInput(branding);
  const { primary, background, text } = input.colors;
  // links and prices in the primary colour must stay readable; fall back to the text colour
  const accent = contrastRatio(primary, background) >= 3 ? primary : text;
  return {
    style: {
      '--sf-primary': primary,
      '--sf-on-primary': readableOn(primary),
      '--sf-accent': accent,
      '--sf-bg': background,
      '--sf-text': text,
      // native controls (select arrows, scrollbars, date pickers) follow a dark background
      colorScheme: luminance(background) < 0.2 ? 'dark' : 'light',
    } as CSSProperties,
    attributes: {
      'data-template': input.template,
      'data-font': input.font,
      'data-buttons': input.button_style,
      'data-cards': input.card_style,
      'data-images': input.image_size,
    },
    themeColor: primary,
  };
}
