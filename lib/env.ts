// Public configuration (safe in the browser). Each NEXT_PUBLIC_ variable is written out in full so
// Next.js can inline it at build time.

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing environment variable ${name}. Copy .env.example to .env.local and fill it in.`);
  }
  return value;
}

/** Chosen by the owner before launch (see docs/PLAN.md). Shown on platform pages only. */
export function platformName(): string {
  return process.env.NEXT_PUBLIC_PLATFORM_NAME || 'Resto';
}

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function publicConfig() {
  return {
    platformName: platformName(),
    siteUrl: siteUrl(),
    supabaseUrl: required('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL).replace(/\/+$/, ''),
    supabasePublishableKey: required(
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ),
  };
}

/** The public address of a restaurant page, for links and QR codes. */
export function restaurantUrl(slug: string): string {
  return `${siteUrl()}/${slug}`;
}

/** Host and path shown in front of the link field, e.g. "platform.com/". */
export function restaurantUrlPrefix(): string {
  return `${siteUrl().replace(/^https?:\/\//, '')}/`;
}
