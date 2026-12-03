import 'server-only';

import { z } from 'zod';
import { locales } from '@/lib/i18n/config';
import { MAX_EVENTS_PER_BATCH, SOURCE_PATTERN, VISIT_PATTERN, VISITOR_EVENTS, type EventBatch } from '@/lib/storefront/events';
import type { RpcClient } from './rpc';

// Visitor events from restaurant pages (POST /api/v1/events). The server turns the browser's visit
// id into a keyed hash tied to the restaurant and the day, and the visitor's address into a keyed
// hash used only for the attempt limit; record_storefront_events (service role, CLAUDE.md rule 7)
// stores the events and drops anything that does not fit.

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

const schema = z.object({
  restaurant_id: id,
  branch_id: id.nullish(),
  visit: z.string().regex(VISIT_PATTERN),
  events: z
    .array(
      z.object({
        event: z.enum(VISITOR_EVENTS),
        product_id: id.nullish(),
        source: z.string().regex(SOURCE_PATTERN).nullish(),
        locale: z.enum(locales).nullish(),
      }),
    )
    .min(1)
    .max(MAX_EVENTS_PER_BATCH),
});

export function parseEventBatch(body: unknown): EventBatch | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) return null;
  const { restaurant_id, branch_id, visit, events } = parsed.data;
  return {
    restaurant_id: restaurant_id.toLowerCase(),
    branch_id: branch_id?.toLowerCase() ?? null,
    visit,
    events: events.map((e) => ({
      event: e.event,
      product_id: e.product_id?.toLowerCase() ?? null,
      source: e.event === 'menu_view' ? (e.source ?? null) : null,
      locale: e.locale ?? null,
    })),
  };
}

export type RecordEventsDeps = {
  /** service-role client: record_storefront_events is granted to service_role only */
  db: RpcClient;
  /** keyed hash (lib/security.ts) */
  hash: (purpose: string, value: string) => string;
};

export async function recordVisitorEvents(
  deps: RecordEventsDeps,
  batch: EventBatch,
  ip: string,
  now = new Date(),
): Promise<'recorded' | 'limited' | 'failed'> {
  const day = now.toISOString().slice(0, 10);
  const { data, error } = await deps.db.rpc('record_storefront_events', {
    p: {
      restaurant_id: batch.restaurant_id,
      branch_id: batch.branch_id,
      session_hash: deps.hash('visit', `${batch.restaurant_id}:${day}:${batch.visit}`),
      limit_key: deps.hash('events_ip', ip),
      events: batch.events,
    },
  });
  if (error) {
    console.error('record_storefront_events failed', error.code, error.message);
    return 'failed';
  }
  return Number(data) === -1 ? 'limited' : 'recorded';
}
