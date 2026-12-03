import 'server-only';

import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createServerSupabase } from '@/lib/db/server';
import type { SessionContext } from '@/lib/db/types';
import { homePathFor, pathWithin, REQUEST_PATH_HEADER } from './routing';

export { homePathFor };

/** The page being rendered, when it is inside `area` (for guards in layouts). */
export async function requestedPath(area: string): Promise<string> {
  return pathWithin(area, (await headers()).get(REQUEST_PATH_HEADER));
}

// Authorization for pages and Server Actions. The decision always comes from the database
// (get_my_context runs with the caller's verified JWT), never from cookies the browser could edit.
// Pages use the require* guards; Server Actions call them again because an action is a public
// endpoint that can be invoked without ever loading the page.

/** The signed-in user's context, or null. Cached for the duration of one request. */
export const getSessionContext = cache(async (): Promise<SessionContext | null> => {
  const supabase = await createServerSupabase();
  const { data, error } = await supabase.rpc('get_my_context');
  if (error) {
    // 42501: no session (the anonymous role cannot call it); PGRST3xx: missing/expired/invalid JWT
    if (error.code === '42501' || error.code?.startsWith('PGRST3')) return null;
    throw new Error(`get_my_context failed (${error.code}): ${error.message}`);
  }
  return (data as SessionContext | null) ?? null;
});

function loginPath(next?: string): string {
  return next ? `/login?next=${encodeURIComponent(next)}` : '/login';
}

export async function requireUser(next?: string): Promise<SessionContext> {
  const ctx = await getSessionContext();
  if (!ctx) redirect(loginPath(next));
  return ctx;
}

/** Admin pages: the admin role AND the second factor (aal2). */
export async function requireAdmin(next = '/admin'): Promise<SessionContext> {
  const ctx = await requireUser(next);
  if (ctx.admin_role !== 'admin') redirect(homePathFor(ctx));
  if (!ctx.is_platform_admin) redirect(`/mfa?next=${encodeURIComponent(next)}`);
  return ctx;
}

/** Restaurant dashboard pages: at least one active membership. */
export async function requireMember(next = '/dashboard'): Promise<SessionContext> {
  const ctx = await requireUser(next);
  if (ctx.memberships.length === 0) redirect(homePathFor(ctx));
  return ctx;
}

/** For Server Actions: the context of a fully signed-in admin, or null (never redirects). */
export async function currentAdmin(): Promise<SessionContext | null> {
  const ctx = await getSessionContext();
  return ctx?.is_platform_admin ? ctx : null;
}

/**
 * For the restaurant's Server Actions: the signed-in user's context, or null (never redirects).
 * What the user may change in a restaurant is decided by the database on every call.
 */
export async function currentUser(): Promise<SessionContext | null> {
  return getSessionContext();
}
