import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./lib/i18n/request.ts');

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    // platform pages and restaurant pages have separate root layouts, so the 404 for addresses
    // nothing matches (/r/... is reserved, everything else may be a restaurant) is
    // app/global-not-found.tsx
    globalNotFound: true,
    serverActions: {
      // photo uploads: phones shrink photos first and lib/media.ts refuses more than 4 MB; the
      // rest is room for the multipart envelope (Vercel's own request limit is 4.5 MB)
      bodySizeLimit: '4.4mb',
    },
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  async rewrites() {
    // Restaurant pages: /abu-ali[/en][/...] is served by app/(storefront)/r/<language or _>/abu-ali/...
    // "fallback" rewrites apply only when no platform page matched, and they are resolved by the
    // host's router, so cached restaurant pages are served without running any function first.
    return {
      beforeFiles: [],
      afterFiles: [],
      fallback: [
        { source: '/:slug/:locale(ar|he|en)', destination: '/r/:locale/:slug' },
        { source: '/:slug/:locale(ar|he|en)/:path*', destination: '/r/:locale/:slug/:path*' },
        { source: '/:slug', destination: '/r/_/:slug' },
        { source: '/:slug/:path*', destination: '/r/_/:slug/:path*' },
      ],
    };
  },
};

export default withNextIntl(nextConfig);
