import type { MetadataRoute } from 'next';

// Restaurant pages are for search engines; the platform's own pages are not. /r/ is the internal
// form of restaurant addresses (next.config.ts), never linked: the public addresses are canonical.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // "$" ends a rule exactly there: /login-burger can be a restaurant
        disallow: [
          '/admin$', '/admin/', '/dashboard$', '/dashboard/', '/login$', '/forgot-password$', '/reset-password$',
          '/mfa$', '/no-access$', '/auth/', '/api/', '/r/',
        ],
      },
    ],
  };
}
