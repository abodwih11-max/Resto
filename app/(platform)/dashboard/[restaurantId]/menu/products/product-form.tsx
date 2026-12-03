'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, useTransition, type FormEvent } from 'react';
import { LocalizedField } from '@/components/owner/localized-field';
import { Button, LinkButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Fieldset, Input, Select } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import type { ProductFormValues } from '@/lib/validation/menu';
import { saveProductAction } from '../actions';

type Variant = ProductFormValues['variants'][number] & { key: string };
type Values = Omit<ProductFormValues, 'variants'> & { variants: Variant[] };

export type ProductFormOptions = {
  categories: { id: string; name: string }[];
  groups: { id: string; name: string; summary: string }[];
  currency: string;
  locales: Locale[];
  defaultLocale: Locale;
};

let counter = 0;
const newKey = () => `v${Date.now().toString(36)}${(counter++).toString(36)}`;

export function emptyVariant(): Variant {
  return { key: newKey(), name: {}, price: '', is_default: false };
}

/**
 * Product editor. Sizes and add-on groups are part of the same save, so a product is never left
 * half-updated. The database checks every field and answers with the problems of all of them.
 */
export function ProductForm({
  restaurantId,
  initial,
  options,
  cancelHref,
  groupsHref,
}: {
  restaurantId: string;
  initial: Values;
  options: ProductFormOptions;
  cancelHref: string;
  groupsHref: string;
}) {
  const t = useTranslations();
  const [values, setValues] = useState<Values>(initial);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((v) => ({ ...v, [key]: value }));
  const setVariant = (index: number, patch: Partial<Variant>) =>
    setValues((v) => ({ ...v, variants: v.variants.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const payload: ProductFormValues = {
      ...values,
      variants: values.variants.map(({ key: _key, ...rest }) => rest),
    };
    startTransition(async () => {
      const result = await saveProductAction(restaurantId, payload);
      if (result) setState(result);
    });
  }

  const sizes = values.pricing === 'sizes';
  const hasFieldErrors = Boolean(state.fields && Object.keys(state.fields).length > 0);

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {state.error ? (
        <Alert tone="error">{hasFieldErrors ? t('owner.common.fixErrors') : t(`errors.${state.error}`)}</Alert>
      ) : null}

      <Fieldset legend={t('owner.product.basics')}>
        <Field label={t('owner.product.category')} htmlFor="category_id" error={error('category_id')}>
          <Select
            {...fieldAria('category_id', error('category_id'))}
            value={values.category_id}
            onChange={(e) => set('category_id', e.target.value)}
          >
            {options.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <LocalizedField
          name="name"
          label={t('owner.product.name')}
          placeholder={t('owner.product.namePlaceholder')}
          locales={options.locales}
          defaultLocale={options.defaultLocale}
          values={values.name}
          onChange={(locale, value) => set('name', { ...values.name, [locale]: value })}
          required
          maxLength={100}
          error={error('name')}
        />
        <LocalizedField
          name="description"
          label={t('owner.product.description')}
          hint={t('owner.product.descriptionHint')}
          locales={options.locales}
          defaultLocale={options.defaultLocale}
          values={values.description}
          onChange={(locale, value) => set('description', { ...values.description, [locale]: value })}
          multiline
          maxLength={1000}
          error={error('description')}
        />
      </Fieldset>

      <Fieldset legend={t('owner.product.pricing')} description={sizes ? t('owner.product.sizesHint') : undefined}>
        <div className="flex flex-wrap gap-x-6 gap-y-2" role="radiogroup" aria-label={t('owner.product.pricing')}>
          {(['single', 'sizes'] as const).map((mode) => (
            <label key={mode} className="flex items-center gap-2 text-sm text-stone-800">
              <input
                type="radio"
                name="pricing"
                value={mode}
                checked={values.pricing === mode}
                onChange={() =>
                  setValues((v) => ({
                    ...v,
                    pricing: mode,
                    variants: mode === 'sizes' && v.variants.length === 0 ? [emptyVariant(), emptyVariant()] : v.variants,
                  }))
                }
                className="size-4 accent-brand-600"
              />
              {t(`owner.product.pricingMode.${mode}`)}
            </label>
          ))}
        </div>

        {!sizes ? (
          <Field label={t('owner.product.price', { currency: options.currency })} htmlFor="price" error={error('price')}>
            <Input
              {...fieldAria('price', error('price'))}
              name="price"
              inputMode="decimal"
              dir="ltr"
              className="max-w-40"
              placeholder="25"
              value={values.price}
              onChange={(e) => set('price', e.target.value)}
            />
          </Field>
        ) : (
          <div className="space-y-4">
            {error('variants') ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error('variants')}
              </p>
            ) : null}
            {values.variants.map((variant, index) => (
              <div key={variant.key} className="space-y-3 rounded-lg border border-stone-200 p-3" data-testid="variant-row">
                <LocalizedField
                  name={`variant-${index}-name`}
                  label={t('owner.product.sizeName')}
                  placeholder={index === 0 ? t('owner.product.sizePlaceholderSmall') : t('owner.product.sizePlaceholderLarge')}
                  locales={options.locales}
                  defaultLocale={options.defaultLocale}
                  values={variant.name}
                  onChange={(locale, value) => setVariant(index, { name: { ...variant.name, [locale]: value } })}
                  required
                  maxLength={60}
                  error={error(`variants.${index}.name`)}
                />
                <div className="flex flex-wrap items-end gap-4">
                  <Field
                    label={t('owner.product.sizePrice', { currency: options.currency })}
                    htmlFor={`variant-${index}-price`}
                    error={error(`variants.${index}.price`)}
                  >
                    <Input
                      {...fieldAria(`variant-${index}-price`, error(`variants.${index}.price`))}
                      name={`variant-${index}-price`}
                      inputMode="decimal"
                      dir="ltr"
                      className="max-w-32"
                      value={variant.price}
                      onChange={(e) => setVariant(index, { price: e.target.value })}
                    />
                  </Field>
                  <label className="flex h-10 items-center gap-2 text-sm text-stone-800">
                    <input
                      type="radio"
                      name="default_variant"
                      checked={variant.is_default || (!values.variants.some((v) => v.is_default) && index === 0)}
                      onChange={() =>
                        setValues((v) => ({ ...v, variants: v.variants.map((row, i) => ({ ...row, is_default: i === index })) }))
                      }
                      className="size-4 accent-brand-600"
                    />
                    {t('owner.product.defaultSize')}
                  </label>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={values.variants.length <= 1}
                    onClick={() => setValues((v) => ({ ...v, variants: v.variants.filter((_, i) => i !== index) }))}
                  >
                    {t('owner.product.removeSize')}
                  </Button>
                </div>
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              disabled={values.variants.length >= 20}
              onClick={() => setValues((v) => ({ ...v, variants: [...v.variants, emptyVariant()] }))}
            >
              {t('owner.product.addSize')}
            </Button>
          </div>
        )}
      </Fieldset>

      <Fieldset legend={t('owner.product.addons')} description={t('owner.product.addonsHint')}>
        {options.groups.length === 0 ? (
          <p className="text-sm text-stone-500">
            {t('owner.product.noGroups')}{' '}
            <Link href={groupsHref} className="font-medium text-brand-700 hover:underline">
              {t('owner.product.createGroup')}
            </Link>
          </p>
        ) : (
          <ul className="space-y-2">
            {options.groups.map((group) => (
              <li key={group.id}>
                <label className="flex items-start gap-2 text-sm text-stone-800">
                  <Checkbox
                    className="mt-0.5"
                    name="addon_group_ids"
                    value={group.id}
                    checked={values.addon_group_ids.includes(group.id)}
                    onChange={(e) =>
                      set(
                        'addon_group_ids',
                        e.target.checked
                          ? [...values.addon_group_ids, group.id]
                          : values.addon_group_ids.filter((id) => id !== group.id),
                      )
                    }
                  />
                  <span>
                    {group.name}
                    <span className="block text-xs text-stone-500">{group.summary}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {error('addon_group_ids') ? (
          <p role="alert" className="text-xs font-medium text-red-600">
            {error('addon_group_ids')}
          </p>
        ) : null}
      </Fieldset>

      <Fieldset legend={t('owner.product.display')}>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['is_visible', 'is_available', 'is_new', 'is_featured'] as const).map((flag) => (
            <label key={flag} className="flex items-start gap-2 text-sm text-stone-800">
              <Checkbox className="mt-0.5" name={flag} checked={values[flag]} onChange={(e) => set(flag, e.target.checked)} />
              <span>
                {t(`owner.product.flags.${flag}`)}
                <span className="block text-xs text-stone-500">{t(`owner.product.flagHints.${flag}`)}</span>
              </span>
            </label>
          ))}
        </div>
      </Fieldset>

      <div className="flex flex-wrap justify-end gap-2">
        <LinkButton href={cancelHref} variant="ghost">
          {t('common.cancel')}
        </LinkButton>
        <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
          {pending ? t('common.saving') : t('owner.product.save')}
        </Button>
      </div>
    </form>
  );
}
