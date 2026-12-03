import 'server-only';

import { createHmac } from 'node:crypto';
import { headers } from 'next/headers';
import { serverConfig } from '@/lib/env.server';

/**
 * Keyed hash of a personal value (an IP address, a login name) so rate limits and abuse controls
 * work without storing the value itself.
 */
export function hashValue(purpose: string, value: string): string {
  return createHmac('sha256', serverConfig().hashSecret).update(`${purpose}:${value}`).digest('hex').slice(0, 32);
}

/**
 * The visitor's IP address as reported by the hosting platform. Vercel overwrites
 * x-forwarded-for with the real client address; behind another proxy, make sure it does the same.
 */
export async function clientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || h.get('x-real-ip')?.trim() || 'unknown';
}
