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
    // platform pages and restaurant pages have separate root layouts, so the 404 for unknown
    // addresses is app/global-not-found.tsx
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
};

export default withNextIntl(nextConfig);
