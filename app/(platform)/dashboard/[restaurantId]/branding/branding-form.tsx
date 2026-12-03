'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Field, Fieldset, Select } from '@/components/ui/form';
import { BUTTON_STYLES, CARD_STYLES, COLOR_KEYS, FONTS, IMAGE_SIZES, TEMPLATES } from '@/lib/db/types';
import type { FormState } from '@/lib/owner/form-state';
import { contrastWarnings, readableOn, type BrandingInput } from '@/lib/validation/branding';
import { cn } from '@/lib/utils';
import { saveBrandingAction } from './actions';

const FONT_FAMILY: Record<string, string> = {
  plex: 'var(--font-sans)',
  noto: '"Noto Sans Arabic", "Noto Sans Hebrew", "Noto Sans", system-ui, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
};
const RADIUS: Record<string, string> = { rounded: '0.5rem', pill: '9999px', square: '0' };
const IMAGE_HEIGHT: Record<string, string> = { small: '4rem', medium: '6rem', large: '8.5rem' };

/** Template, colours, font and shapes, with a live preview of a menu card and a readability check. */
export function BrandingForm({
  restaurantId,
  initial,
  restaurantName,
  logoUrl,
}: {
  restaurantId: string;
  initial: BrandingInput;
  restaurantName: string;
  logoUrl: string | null;
}) {
  const t = useTranslations();
  const [values, setValues] = useState<BrandingInput>(initial);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();
  const warnings = contrastWarnings(values.colors);
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveBrandingAction(restaurantId, values);
      if (result) setState(result);
    });
  }

  const radius = RADIUS[values.button_style];
  const card =
    values.card_style === 'elevated'
      ? 'shadow-md'
      : values.card_style === 'outlined'
        ? 'border border-current/15'
        : '';

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-5" noValidate>
      <div className="space-y-6 lg:col-span-3">
        {state.error ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}

        <Fieldset legend={t('owner.branding.template')} description={t('owner.branding.templateHint')}>
          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('owner.branding.template')}>
            {TEMPLATES.map((template) => (
              <label
                key={template}
                className={cn(
                  'flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm',
                  values.template === template ? 'border-brand-600 bg-brand-50' : 'border-stone-200',
                )}
              >
                <input
                  type="radio"
                  name="template"
                  value={template}
                  checked={values.template === template}
                  onChange={() => setValues((v) => ({ ...v, template }))}
                  className="mt-0.5 size-4 accent-brand-600"
                />
                <span>
                  <span className="font-medium text-stone-900">{t(`templates.${template}`)}</span>
                  <span className="block text-xs text-stone-500">{t(`owner.branding.templateHints.${template}`)}</span>
                </span>
              </label>
            ))}
          </div>
          {error('template') ? <p role="alert" className="text-xs font-medium text-red-600">{error('template')}</p> : null}
        </Fieldset>

        <Fieldset legend={t('owner.branding.colors')} description={t('owner.branding.colorsHint')}>
          <div className="grid gap-4 sm:grid-cols-3">
            {COLOR_KEYS.map((key) => (
              <Field key={key} label={t(`owner.branding.color.${key}`)} htmlFor={`color_${key}`} error={error(`colors.${key}`)}>
                <div className="flex items-center gap-2">
                  <input
                    id={`color_${key}`}
                    name={`color_${key}`}
                    type="color"
                    value={values.colors[key]}
                    onChange={(e) => setValues((v) => ({ ...v, colors: { ...v.colors, [key]: e.target.value.toLowerCase() } }))}
                    className="h-10 w-14 shrink-0 cursor-pointer rounded-md border border-stone-300 bg-white p-1"
                  />
                  <span className="ltr text-sm text-stone-600" dir="ltr">
                    {values.colors[key]}
                  </span>
                </div>
              </Field>
            ))}
          </div>
          {warnings.map((warning) => (
            <Alert key={warning} tone="warning">
              {t(`owner.branding.contrast.${warning}`)}
            </Alert>
          ))}
        </Fieldset>

        <Fieldset legend={t('owner.branding.style')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('owner.branding.font')} htmlFor="font" error={error('font')}>
              <Select id="font" name="font" value={values.font} onChange={(e) => setValues((v) => ({ ...v, font: e.target.value as BrandingInput['font'] }))}>
                {FONTS.map((font) => (
                  <option key={font} value={font}>
                    {t(`owner.branding.fonts.${font}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('owner.branding.buttons')} htmlFor="button_style" error={error('button_style')}>
              <Select
                id="button_style"
                name="button_style"
                value={values.button_style}
                onChange={(e) => setValues((v) => ({ ...v, button_style: e.target.value as BrandingInput['button_style'] }))}
              >
                {BUTTON_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {t(`owner.branding.buttonStyles.${style}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('owner.branding.cards')} htmlFor="card_style" error={error('card_style')}>
              <Select
                id="card_style"
                name="card_style"
                value={values.card_style}
                onChange={(e) => setValues((v) => ({ ...v, card_style: e.target.value as BrandingInput['card_style'] }))}
              >
                {CARD_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {t(`owner.branding.cardStyles.${style}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('owner.branding.imageSize')} htmlFor="image_size" error={error('image_size')}>
              <Select
                id="image_size"
                name="image_size"
                value={values.image_size}
                onChange={(e) => setValues((v) => ({ ...v, image_size: e.target.value as BrandingInput['image_size'] }))}
              >
                {IMAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {t(`owner.branding.imageSizes.${size}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Fieldset>

        <div className="flex justify-end">
          <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
            {pending ? t('common.saving') : t('owner.branding.save')}
          </Button>
        </div>
      </div>

      <div className="lg:col-span-2">
        <div className="space-y-2 lg:sticky lg:top-4">
          <p className="text-sm font-medium text-stone-800">{t('owner.branding.preview')}</p>
          <div
            data-testid="branding-preview"
            className="space-y-3 overflow-hidden rounded-xl border border-stone-200 p-4"
            style={{ background: values.colors.background, color: values.colors.text, fontFamily: FONT_FAMILY[values.font] }}
          >
            <div className="flex items-center gap-3">
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- preview of a stored file, already resized
                <img src={logoUrl} alt="" className="size-10 rounded-full object-cover" />
              ) : (
                <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-full text-sm font-bold" style={{ background: values.colors.primary, color: readableOn(values.colors.primary) }}>
                  {restaurantName.slice(0, 1)}
                </span>
              )}
              <span className="min-w-0 truncate font-semibold">{restaurantName}</span>
            </div>
            <div className={cn('flex gap-3 rounded-xl p-3', card)} style={{ borderRadius: values.card_style === 'flat' ? 0 : undefined }}>
              <div aria-hidden="true" className="shrink-0 rounded-lg bg-current/10" style={{ width: IMAGE_HEIGHT[values.image_size], height: IMAGE_HEIGHT[values.image_size] }} />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="font-semibold">{t('owner.branding.sampleProduct')}</p>
                <p className="text-sm opacity-75">{t('owner.branding.sampleDescription')}</p>
                <span
                  className="inline-flex h-9 items-center px-4 text-sm font-medium"
                  style={{ background: values.colors.primary, color: readableOn(values.colors.primary), borderRadius: radius }}
                >
                  {t('owner.branding.sampleButton')}
                </span>
              </div>
            </div>
          </div>
          <p className="text-xs text-stone-500">{t('owner.branding.previewHint')}</p>
        </div>
      </div>
    </form>
  );
}
