import 'server-only';

// Secrets. These never reach the browser: the 'server-only' import makes the build fail if a
// client component imports this file.

const DEV_HASH_SECRET = 'development-only-hash-secret';

export function serverConfig() {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!secretKey) {
    throw new Error('Missing environment variable SUPABASE_SECRET_KEY (server only).');
  }
  const hashSecret = process.env.IP_HASH_SECRET || '';
  if (!hashSecret && process.env.NODE_ENV === 'production' && process.env.RESTO_ALLOW_DEV_SECRETS !== '1') {
    throw new Error('Missing environment variable IP_HASH_SECRET (server only).');
  }
  return {
    supabaseSecretKey: secretKey,
    hashSecret: hashSecret || DEV_HASH_SECRET,
  };
}
