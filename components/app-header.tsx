import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { signOutAction } from '@/app/(platform)/actions';
import { LanguageSwitcher } from '@/components/language-switcher';
import { NavLinks, type NavItem } from '@/components/nav-links';
import { Badge } from '@/components/ui/display';
import type { SessionContext } from '@/lib/db/types';
import { platformName } from '@/lib/env';

/** Top bar of the admin and restaurant dashboards. */
export async function AppHeader({ ctx, nav, badge }: { ctx: SessionContext; nav: NavItem[]; badge?: string }) {
  const t = await getTranslations();
  const who = ctx.profile?.full_name || ctx.profile?.username || ctx.email || '';

  return (
    <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-2">
          <Link href="/" className="text-base font-semibold tracking-tight text-stone-900">
            {platformName()}
          </Link>
          {badge ? <Badge tone="violet">{badge}</Badge> : null}
        </div>
        <NavLinks items={nav} label={t('nav.main')} />
        <div className="ms-auto flex items-center gap-2">
          <span className="hidden max-w-48 truncate text-sm text-stone-600 md:inline" title={who}>
            {who}
          </span>
          <LanguageSwitcher />
          <form action={signOutAction}>
            <button type="submit" className="h-8 rounded-md px-2 text-sm font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900">
              {t('common.signOut')}
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
