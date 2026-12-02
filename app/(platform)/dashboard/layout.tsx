import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { AppHeader } from '@/components/app-header';
import { requestedPath, requireMember } from '@/lib/auth/context';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const ctx = await requireMember(await requestedPath('/dashboard'));
  const t = await getTranslations('nav');
  return (
    <div className="min-h-dvh">
      <AppHeader ctx={ctx} nav={[{ href: '/dashboard', label: t('dashboard') }]} />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </div>
  );
}
