import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { publicConfig } from '@/lib/env';
import { serverConfig } from '@/lib/env.server';

/**
 * Supabase client acting as the signed-in user (publishable key + session cookies). Every query
 * and RPC goes through RLS and the database's own permission checks. Create one per request.
 */
export async function createServerSupabase() {
  const { supabaseUrl, supabasePublishableKey } = publicConfig();
  const cookieStore = await cookies();
  return createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot write cookies. proxy.ts refreshes the session before render,
          // and Server Actions / Route Handlers (where writing works) are where sessions change.
        }
      },
    },
  });
}

/**
 * Stateless client for public Auth endpoints that must not touch the caller's cookies
 * (sending a password-reset email). Implicit flow: the emailed link carries a token hash that
 * /auth/confirm verifies, so it works on any device.
 */
export function createPublicAuthClient() {
  const { supabaseUrl, supabasePublishableKey } = publicConfig();
  return createClient(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'implicit' },
  });
}

/**
 * Visitor client (publishable key, no session, no cookies): the restaurant page reads exactly what
 * any visitor may read with it, get_storefront and get_order_confirmation. Stateless, so pages
 * that use it can be cached.
 */
export function createVisitorSupabase() {
  const { supabaseUrl, supabasePublishableKey } = publicConfig();
  return createClient(supabaseUrl, supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/**
 * Secret-key client: it BYPASSES RLS. Allowed only for the uses listed in CLAUDE.md rule 7:
 * login support (username lookup), rate limits, Auth user management, place_order, cron jobs,
 * webhooks and the AI worker. Never pass its results to the browser unfiltered.
 */
export function createServiceSupabase() {
  const { supabaseUrl } = publicConfig();
  const { supabaseSecretKey } = serverConfig();
  return createClient(supabaseUrl, supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type ServerSupabase = Awaited<ReturnType<typeof createServerSupabase>>;
export type ServiceSupabase = ReturnType<typeof createServiceSupabase>;
