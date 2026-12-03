import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { REQUEST_PATH_HEADER } from '@/lib/auth/routing';

// Proxy (formerly "middleware") runs before platform pages. It only keeps the Supabase session
// fresh and sends signed-out visitors of private areas to the login page. Real authorization
// happens in each page and Server Action (lib/auth/context.ts) and in the database itself.
// Restaurant pages are deliberately not matched: they stay fast and cacheable.

const PRIVATE_PREFIXES = ['/admin', '/dashboard'];

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // Rebuilt after each cookie refresh so pages see both the new cookies and the path.
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set(REQUEST_PATH_HEADER, path + request.nextUrl.search);
    return NextResponse.next({ request: { headers } });
  };

  let response = forward();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = forward();
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [header, value] of Object.entries(headers)) response.headers.set(header, value);
      },
    },
  });

  // Validates the session and refreshes it when it expired. Nothing may run between
  // createServerClient and this call, or sessions get dropped at random.
  const { data } = await supabase.auth.getClaims();

  const isPrivate = PRIVATE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  if (!data?.claims && isPrivate) {
    const login = request.nextUrl.clone();
    login.pathname = '/login';
    login.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    const redirect = NextResponse.redirect(login);
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }
  return response;
}

export const config = {
  matcher: [
    '/',
    '/login',
    '/forgot-password',
    '/reset-password',
    '/mfa',
    '/no-access',
    '/auth/:path*',
    '/admin/:path*',
    '/dashboard/:path*',
  ],
};
