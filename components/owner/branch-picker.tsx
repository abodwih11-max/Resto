import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { pickLocalized, type Locale, type LocalizedText } from '@/lib/i18n/config';
import { cn } from '@/lib/utils';

/** Shown only when the user works with more than one branch (multiple branches arrive in phase 2). */
export async function BranchPicker({
  branches,
  current,
  locale,
  fallback,
}: {
  branches: { id: string; name: LocalizedText; is_main: boolean }[];
  current: string;
  locale: Locale;
  fallback: Locale;
}) {
  if (branches.length < 2) return null;
  const t = await getTranslations('owner');
  return (
    <nav aria-label={t('branchPicker')} className="mb-6 flex flex-wrap gap-2">
      {branches.map((branch) => (
        <Link
          key={branch.id}
          href={`?branch=${branch.id}`}
          aria-current={branch.id === current ? 'page' : undefined}
          className={cn(
            'rounded-full border px-3 py-1 text-sm',
            branch.id === current ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-stone-300 text-stone-700 hover:bg-stone-100',
          )}
        >
          {pickLocalized(branch.name, locale, fallback)}
        </Link>
      ))}
    </nav>
  );
}
