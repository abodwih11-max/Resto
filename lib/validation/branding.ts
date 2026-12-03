// Branding: colours and the readability check shown while the owner picks them. The plan asks to
// warn (not to forbid) when text becomes hard to read; WCAG asks 4.5:1 for normal text.
import {
  BUTTON_STYLES,
  CARD_STYLES,
  FONTS,
  IMAGE_SIZES,
  TEMPLATES,
  type Branding,
  type ButtonStyle,
  type CardStyle,
  type ColorKey,
  type Font,
  type ImageSize,
  type Template,
} from '@/lib/db/types';

export const DEFAULT_COLORS: Record<ColorKey, string> = {
  primary: '#c2410c',
  background: '#ffffff',
  text: '#1c1917',
};

export const MIN_TEXT_CONTRAST = 4.5;
export const MIN_BUTTON_CONTRAST = 3;

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function channel(hex: string, offset: number): number {
  const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of #rrggbb. */
export function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** WCAG contrast ratio, from 1 (same colour) to 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Black or white, whichever reads better on the given background (button labels). */
export function readableOn(background: string): '#000000' | '#ffffff' {
  return contrastRatio(background, '#000000') >= contrastRatio(background, '#ffffff') ? '#000000' : '#ffffff';
}

export type ContrastWarning = 'text' | 'primary';

/** Which colour pairs are hard to read: body text on the background, buttons on the background. */
export function contrastWarnings(colors: Record<ColorKey, string>): ContrastWarning[] {
  const warnings: ContrastWarning[] = [];
  if (isHexColor(colors.text) && isHexColor(colors.background)
      && contrastRatio(colors.text, colors.background) < MIN_TEXT_CONTRAST) {
    warnings.push('text');
  }
  if (isHexColor(colors.primary) && isHexColor(colors.background)
      && contrastRatio(colors.primary, colors.background) < MIN_BUTTON_CONTRAST) {
    warnings.push('primary');
  }
  return warnings;
}

export type BrandingInput = {
  template: Template;
  colors: Record<ColorKey, string>;
  font: Font;
  button_style: ButtonStyle;
  card_style: CardStyle;
  image_size: ImageSize;
};

function pick<T extends string>(list: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** The editable settings, with defaults for anything not chosen yet. */
export function brandingInput(branding: Branding | null): BrandingInput {
  const stored: Partial<Record<ColorKey, string>> = branding?.colors ?? {};
  const color = (key: ColorKey) => {
    const value = stored[key];
    return isHexColor(value) ? value.toLowerCase() : DEFAULT_COLORS[key];
  };
  return {
    template: pick(TEMPLATES, branding?.template, 'modern'),
    colors: { primary: color('primary'), background: color('background'), text: color('text') },
    font: pick(FONTS, branding?.font, 'plex'),
    button_style: pick(BUTTON_STYLES, branding?.button_style, 'rounded'),
    card_style: pick(CARD_STYLES, branding?.card_style, 'elevated'),
    image_size: pick(IMAGE_SIZES, branding?.image_size, 'medium'),
  };
}

/** Branding settings from the form (FormData), as the database expects them. */
export function brandingFromForm(formData: FormData) {
  const value = (name: string) => {
    const raw = formData.get(name);
    return typeof raw === 'string' ? raw.trim() : '';
  };
  return {
    template: value('template'),
    colors: { primary: value('color_primary'), background: value('color_background'), text: value('color_text') },
    font: value('font'),
    button_style: value('button_style'),
    card_style: value('card_style'),
    image_size: value('image_size'),
  };
}
