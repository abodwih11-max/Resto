'use client';

import { useTranslations } from 'next-intl';
import { Input, Textarea } from '@/components/ui/form';
import { directionOf, type Locale } from '@/lib/i18n/config';
import { cn } from '@/lib/utils';

type Props = {
  /** base name: inputs are named `${name}_ar`, `${name}_he`, `${name}_en` */
  name: string;
  label: string;
  locales: Locale[];
  defaultLocale: Locale;
  /** uncontrolled defaults, or controlled values with onChange */
  values: Partial<Record<Locale, string>>;
  onChange?: (locale: Locale, value: string) => void;
  required?: boolean;
  multiline?: boolean;
  maxLength?: number;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  className?: string;
};

/**
 * One text, one input per language the restaurant uses. The main language comes first and is the
 * one the database requires; visitors see it whenever a translation is missing.
 */
export function LocalizedField({
  name,
  label,
  locales,
  defaultLocale,
  values,
  onChange,
  required,
  multiline,
  maxLength = 100,
  placeholder,
  hint,
  error,
  className,
}: Props) {
  const t = useTranslations();
  const ordered = [defaultLocale, ...locales.filter((l) => l !== defaultLocale)];
  const several = ordered.length > 1;
  const errorId = `${name}-error`;
  const hintId = `${name}-hint`;

  return (
    <div className={cn('space-y-1.5', className)}>
      {ordered.map((locale) => {
        const id = `${name}_${locale}`;
        const controlProps = {
          id,
          name: id,
          lang: locale,
          dir: directionOf(locale),
          maxLength,
          placeholder: locale === defaultLocale ? placeholder : undefined,
          'aria-invalid': error && locale === defaultLocale ? true : undefined,
          'aria-describedby': [error ? errorId : null, hint && !error ? hintId : null].filter(Boolean).join(' ') || undefined,
          ...(onChange
            ? { value: values[locale] ?? '', onChange: (e: { target: { value: string } }) => onChange(locale, e.target.value) }
            : { defaultValue: values[locale] ?? '' }),
        };
        return (
          <div key={locale} className="space-y-1">
            <label htmlFor={id} className="block text-sm font-medium text-stone-800">
              {several ? t('owner.common.inLanguage', { label, language: t(`language.${locale}`) }) : label}
              {required && locale === defaultLocale && several ? (
                <span className="ms-2 text-xs font-normal text-stone-500">{t('owner.common.mainLanguage')}</span>
              ) : null}
              {!required || locale !== defaultLocale ? (
                <span className="ms-2 text-xs font-normal text-stone-500">{t('common.optional')}</span>
              ) : null}
            </label>
            {multiline ? <Textarea {...controlProps} rows={3} /> : <Input {...controlProps} />}
          </div>
        );
      })}
      {hint && !error ? (
        <p id={hintId} className="text-xs text-stone-500">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-red-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}
