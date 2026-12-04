import { ok, type Result } from '@/lib/errors';
import type { QueuedEmail } from '@/lib/db/types';
import type { Mailer, SendResult } from '@/lib/integrations/mailer';
import { renderBillingEmail } from '@/lib/notifications/render';
import { callRpc, type RpcClient } from './rpc';

// The billing email sender. The database queues emails (notification_logs) when something happens
// to a subscription; this takes the due ones in batches, writes each in its recipient's language,
// sends it and reports the outcome. Runs with the service role (CLAUDE.md rule 7: the cron route,
// and right after a billing action so the owner does not wait for the next run).

export type SendReport = { claimed: number; sent: number; retrying: number; failed: number };

const MAX_ATTEMPTS = 5;

export async function sendQueuedEmails(
  deps: { db: RpcClient; mailer: Mailer; siteUrl: string; platformName: string },
  { batch = 20, rounds = 5 }: { batch?: number; rounds?: number } = {},
): Promise<Result<SendReport>> {
  const report: SendReport = { claimed: 0, sent: 0, retrying: 0, failed: 0 };
  for (let round = 0; round < rounds; round += 1) {
    const claimed = await callRpc<QueuedEmail[] | null>(deps.db, 'notifications_claim', { p_limit: batch });
    if (!claimed.ok) return report.claimed > 0 ? ok(report) : claimed;
    const emails = claimed.data ?? [];
    report.claimed += emails.length;

    for (const email of emails) {
      const rendered = renderBillingEmail(email, deps);
      let outcome: SendResult;
      try {
        outcome = rendered
          ? await deps.mailer.send({ to: email.recipient, ...rendered })
          : { ok: false, error: `unknown template ${email.template}`, retry: false };
      } catch (error) {
        outcome = { ok: false, error: error instanceof Error ? error.message : 'send failed', retry: true };
      }
      const finished = await callRpc<null>(deps.db, 'notifications_finish', {
        p_id: email.id,
        p_ok: outcome.ok,
        p_provider_id: outcome.ok ? outcome.id : null,
        p_error: outcome.ok ? null : outcome.error,
        p_final: !outcome.ok && !outcome.retry,
      });
      if (!finished.ok) console.error('notifications_finish failed', email.id, finished.error.key);
      if (outcome.ok) report.sent += 1;
      else if (outcome.retry && email.attempts < MAX_ATTEMPTS) report.retrying += 1;
      else report.failed += 1;
    }
    if (emails.length < batch) break;
  }
  return ok(report);
}
