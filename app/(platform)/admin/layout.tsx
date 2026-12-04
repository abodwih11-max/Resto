import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { AppHeader } from '@/components/app-header';
import { requestedPath, requireAdmin } from '@/lib/auth/context';

// Every admin page also checks requireAdmin itself (layouts do not re-run on client navigation),
// and every admin database function checks the admin role and MFA once more.
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const ctx = await requireAdmin(await requestedPath('/admin'));
  const t = await getTranslations('nav');
  return (
    <div className="min-h-dvh">
      <AppHeader
        ctx={ctx}
        badge={t('adminBadge')}
        nav={[
          { href: '/admin/restaurants', label: t('restaurants') },
          { href: '/admin/plans', label: t('plans') },
          { href: '/admin/finance', label: t('finance') },
          { href: '/admin/support', label: t('support') },
          { href: '/admin/settings', label: t('settings') },
        ]}
      />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
