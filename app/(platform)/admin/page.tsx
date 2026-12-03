import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/context';

type Props = { searchParams: Promise<{ notice?: string }> };

export default async function AdminHome({ searchParams }: Props) {
  await requireAdmin('/admin');
  const { notice } = await searchParams;
  redirect(notice === 'password-updated' ? '/admin/restaurants?notice=password-updated' : '/admin/restaurants');
}
