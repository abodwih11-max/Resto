import 'server-only';

import { createServiceSupabase } from '@/lib/db/server';
import { platformName, siteUrl } from '@/lib/env';
import { mailerFromEnv } from '@/lib/integrations/mailer';
import { sendQueuedEmails, type SendReport } from '@/lib/services/notifications';

/**
 * Sends the queued billing emails now with this environment's mailer. Used by the cron route and,
 * through after(), by billing actions. Returns null when no mailer is configured (the emails stay
 * queued and the admin sees them waiting).
 */
export async function sendQueuedEmailsNow(): Promise<SendReport | null> {
  const mailer = mailerFromEnv();
  if (!mailer) {
    console.warn('billing emails: no mailer configured (RESEND_API_KEY and MAIL_FROM)');
    return null;
  }
  const result = await sendQueuedEmails({ db: createServiceSupabase(), mailer, siteUrl: siteUrl(), platformName: platformName() });
  if (!result.ok) {
    console.error('billing emails: sending failed', result.error.key);
    return null;
  }
  return result.data;
}
