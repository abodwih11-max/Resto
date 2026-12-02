import 'server-only';

import { createServiceSupabase } from '@/lib/db/server';
import { hashValue } from '@/lib/security';

// Limits shared by every server instance (the counters live in the database, see
// private.hit_rate_limit). Supabase Auth has its own limits too, but it sees our server's address
// for every user, so per-person limits must be enforced here.
//
// The per-account limits stop password guessing. The per-address limits are looser on purpose:
// mobile carriers put many customers behind one shared address (carrier-grade NAT), and staff of
// one restaurant share its Wi-Fi.
const LIMITS = {
  login_ip: { limit: 60, windowSeconds: 600 },
  login_id: { limit: 10, windowSeconds: 600 },
  reset_ip: { limit: 10, windowSeconds: 600 },
  reset_id: { limit: 3, windowSeconds: 3600 },
  mfa_user: { limit: 10, windowSeconds: 600 },
} as const;

export type RateLimitBucket = keyof typeof LIMITS;

/** Counts one attempt; false when the limit for this bucket and value is exceeded. */
export async function allowAttempt(bucket: RateLimitBucket, value: string): Promise<boolean> {
  const { limit, windowSeconds } = LIMITS[bucket];
  const key = `${bucket}:${hashValue(bucket, value.trim().toLowerCase())}`;
  const { data, error } = await createServiceSupabase().rpc('consume_rate_limit', {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) {
    // Fail open: a counter outage must not lock everyone out; Supabase Auth still limits.
    console.error('rate limit check failed', error.code, error.message);
    return true;
  }
  return data === true;
}
