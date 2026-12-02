import type { SessionContext } from '@/lib/db/types';
import { safeNextPath } from '@/lib/utils';

type RoutingContext = Pick<SessionContext, 'admin_role' | 'is_platform_admin' | 'memberships'>;

/** Where a signed-in user belongs. */
export function homePathFor(ctx: RoutingContext): string {
  if (ctx.admin_role === 'admin') return ctx.is_platform_admin ? '/admin' : '/mfa';
  if (ctx.memberships.length > 0) return '/dashboard';
  return '/no-access';
}

/**
 * Where to go right after a successful password sign-in. A requested page is honoured only when it
 * belongs to the user's area, and admins always pass the second factor first.
 */
export function destinationAfterSignIn(ctx: RoutingContext, next?: string | null): string {
  const requested = safeNextPath(next ?? '', '');
  if (ctx.admin_role === 'admin') {
    const target = requested === '/admin' || requested.startsWith('/admin/') ? requested : '/admin';
    return ctx.is_platform_admin ? target : `/mfa?next=${encodeURIComponent(target)}`;
  }
  if (ctx.memberships.length > 0) {
    return requested === '/dashboard' || requested.startsWith('/dashboard/') ? requested : '/dashboard';
  }
  return '/no-access';
}
