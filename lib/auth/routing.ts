import type { SessionContext } from '@/lib/db/types';
import { safeNextPath } from '@/lib/utils';

type RoutingContext = Pick<SessionContext, 'admin_role' | 'is_platform_admin' | 'memberships'>;

/** Set by proxy.ts: the page that was asked for (layouts do not receive the URL). */
export const REQUEST_PATH_HEADER = 'x-resto-path';

/**
 * The requested page when it lies inside `area` ("/admin", "/dashboard"), so a guard in a layout
 * can send the user back to that exact page after signing in. Anything else gives `area`.
 */
export function pathWithin(area: string, requested: string | null | undefined): string {
  const path = safeNextPath(requested ?? '', area);
  return path === area || path.startsWith(`${area}/`) || path.startsWith(`${area}?`) ? path : area;
}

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
