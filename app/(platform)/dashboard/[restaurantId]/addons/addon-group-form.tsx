'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useState, useTransition, type FormEvent } from 'react';
import { ConfirmButton } from '@/components/owner/confirm-button';
import { LocalizedField } from '@/components/owner/localized-field';
import { Button, LinkButton } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Checkbox, Field, fieldAria, Fieldset, Input } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import type { FormState } from '@/lib/owner/form-state';
import type { AddonGroupFormValues } from '@/lib/validation/menu';
import { deleteAddonGroupAction, saveAddonGroupAction } from '../menu/actions';

type Option = AddonGroupFormValues['addons'][number] & { key: string };
type Values = Omit<AddonGroupFormValues, 'addons'> & { addons: Option[] };

let counter = 0;
function emptyOption(): Option {
  return { key: `o${Date.now().toString(36)}${(counter++).toString(36)}`, name: {}, price: '', is_available: true };
}

/** A group of choices shown with products: its name, how many may be picked, and its options. */
export function AddonGroupForm({
  restaurantId,
  initial,
  locales,
  defaultLocale,
  currency,
  cancelHref,
}: {
  restaurantId: string;
  initial: Values;
  locales: Locale[];
  defaultLocale: Locale;
  currency: string;
  cancelHref: string;
}) {
  const t = useTranslations();
  // a new group starts with two empty options (created here: keys are browser-side)
  const [values, setValues] = useState<Values>(() =>
    initial.addons.length > 0 ? initial : { ...initial, addons: [emptyOption(), emptyOption()] },
  );
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();
  const [deleteState, deleteAction] = useActionState<FormState>(deleteAddonGroupAction.bind(null, restaurantId, initial.id ?? ''), {});
  const error = (field: string) => {
    const key = state.fields?.[field];
    return key ? t(`errors.${key}`) : null;
  };
  const setOption = (index: number, patch: Partial<Option>) =>
    setValues((v) => ({ ...v, addons: v.addons.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));

  function submit(event: FormEvent) {
    event.preventDefault();
    const payload: AddonGroupFormValues = { ...values, addons: values.addons.map(({ key: _key, ...rest }) => rest) };
    startTransition(async () => {
      const result = await saveAddonGroupAction(restaurantId, payload);
      if (result) setState(result);
    });
  }

  const hasFieldErrors = Boolean(state.fields && Object.keys(state.fields).length > 0);

  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="space-y-6" noValidate>
        {state.error ? (
          <Alert tone="error">{hasFieldErrors ? t('owner.common.fixErrors') : t(`errors.${state.error}`)}</Alert>
        ) : null}
        <Fieldset legend={t('owner.group.basics')}>
          <LocalizedField
            name="name"
            label={t('owner.group.name')}
            placeholder={t('owner.group.namePlaceholder')}
            locales={locales}
            defaultLocale={defaultLocale}
            values={values.name}
            onChange={(locale, value) => setValues((v) => ({ ...v, name: { ...v.name, [locale]: value } }))}
            required
            maxLength={60}
            error={error('name')}
          />
          <label className="flex items-start gap-2 text-sm text-stone-800">
            <Checkbox
              className="mt-0.5"
              name="required"
              checked={values.required}
              onChange={(e) => setValues((v) => ({ ...v, required: e.target.checked }))}
            />
            <span>
              {t('owner.group.required')}
              <span className="block text-xs text-stone-500">{t('owner.group.requiredHint')}</span>
            </span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            {values.required ? (
              <Field label={t('owner.group.min')} htmlFor="min_select" hint={t('owner.group.minHint')} error={error('min_select')}>
                <Input
                  {...fieldAria('min_select', error('min_select'), true)}
                  name="min_select"
                  inputMode="numeric"
                  dir="ltr"
                  className="max-w-24"
                  value={values.min_select}
                  onChange={(e) => setValues((v) => ({ ...v, min_select: e.target.value }))}
                />
              </Field>
            ) : null}
            <Field label={t('owner.group.max')} htmlFor="max_select" hint={t('owner.group.maxHint')} error={error('max_select')}>
              <Input
                {...fieldAria('max_select', error('max_select'), true)}
                name="max_select"
                inputMode="numeric"
                dir="ltr"
                className="max-w-24"
                value={values.max_select}
                onChange={(e) => setValues((v) => ({ ...v, max_select: e.target.value }))}
              />
            </Field>
          </div>
        </Fieldset>

        <Fieldset legend={t('owner.group.options')} description={t('owner.group.optionsHint')}>
          {error('addons') ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error('addons')}
            </p>
          ) : null}
          {values.addons.map((option, index) => (
            <div key={option.key} className="space-y-3 rounded-lg border border-stone-200 p-3" data-testid="option-row">
              <LocalizedField
                name={`option-${index}-name`}
                label={t('owner.group.optionName')}
                locales={locales}
                defaultLocale={defaultLocale}
                values={option.name}
                onChange={(locale, value) => setOption(index, { name: { ...option.name, [locale]: value } })}
                required
                maxLength={60}
                error={error(`addons.${index}.name`)}
              />
              <div className="flex flex-wrap items-end gap-4">
                <Field
                  label={t('owner.group.optionPrice', { currency })}
                  htmlFor={`option-${index}-price`}
                  hint={t('owner.group.optionPriceHint')}
                  error={error(`addons.${index}.price`)}
                >
                  <Input
                    {...fieldAria(`option-${index}-price`, error(`addons.${index}.price`))}
                    name={`option-${index}-price`}
                    inputMode="decimal"
                    dir="ltr"
                    className="max-w-28"
                    placeholder="0"
                    value={option.price}
                    onChange={(e) => setOption(index, { price: e.target.value })}
                  />
                </Field>
                <label className="flex h-10 items-center gap-2 text-sm text-stone-800">
                  <Checkbox checked={option.is_available} onChange={(e) => setOption(index, { is_available: e.target.checked })} />
                  {t('owner.group.available')}
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={values.addons.length <= 1}
                  onClick={() => setValues((v) => ({ ...v, addons: v.addons.filter((_, i) => i !== index) }))}
                >
                  {t('owner.group.removeOption')}
                </Button>
              </div>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            disabled={values.addons.length >= 50}
            onClick={() => setValues((v) => ({ ...v, addons: [...v.addons, emptyOption()] }))}
          >
            {t('owner.group.addOption')}
          </Button>
        </Fieldset>

        <div className="flex flex-wrap justify-end gap-2">
          <LinkButton href={cancelHref} variant="ghost">
            {t('common.cancel')}
          </LinkButton>
          <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
            {pending ? t('common.saving') : t('owner.group.save')}
          </Button>
        </div>
      </form>

      {initial.id ? (
        <form action={deleteAction} className="space-y-2 rounded-xl border border-red-200 bg-white p-4 sm:p-6">
          <p className="text-sm font-medium text-stone-900">{t('owner.group.deleteTitle')}</p>
          <p className="text-xs text-stone-500">{t('owner.group.deleteHint')}</p>
          {deleteState.error ? <Alert tone="error">{t(`errors.${deleteState.error}`)}</Alert> : null}
          <ConfirmButton label={t('owner.group.delete')} confirmLabel={t('owner.common.confirmDelete')} cancelLabel={t('common.cancel')} />
        </form>
      ) : null}
    </div>
  );
}
