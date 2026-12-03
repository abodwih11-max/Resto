'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

export type SectionTab = { href: string; label: string; exact?: boolean; /** a count to notice, e.g. new orders */ badge?: string };

/** The restaurant's sections. Scrolls sideways on phones instead of widening the page. */
export function SectionTabs({ items, label }: { items: SectionTab[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-stone-200">
        {items.map((item) => {
          const active = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors',
                  active ? 'border-brand-600 text-brand-700' : 'border-transparent text-stone-600 hover:text-stone-900',
                )}
              >
                {item.label}
                {item.badge ? (
                  <span className="ms-1.5 rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-white" data-testid="tab-badge">
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
