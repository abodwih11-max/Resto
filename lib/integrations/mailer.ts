import 'server-only';

import { randomUUID } from 'node:crypto';

// Outgoing email (billing alerts). Services depend on this port; tests pass a fake. Production uses
// Resend's HTTP API; development and the end-to-end tests write emails to the server log instead.

export type OutgoingEmail = { to: string; subject: string; text: string; html: string };

export type SendResult =
  | { ok: true; id: string | null }
  /** retry: false when sending again cannot help (a refused address, a wrong sender) */
  | { ok: false; error: string; retry: boolean };

export interface Mailer {
  readonly name: string;
  send(email: OutgoingEmail): Promise<SendResult>;
}

const RESEND_URL = 'https://api.resend.com/emails';

/** Resend (https://resend.com/docs/api-reference/emails/send-email). `from`: "Resto <billing@example.com>". */
export function resendMailer(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): Mailer {
  return {
    name: 'resend',
    async send(email) {
      try {
        const response = await fetchImpl(RESEND_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
          signal: AbortSignal.timeout(15_000),
        });
        const body = (await response.json().catch(() => ({}))) as { id?: unknown; name?: unknown; message?: unknown };
        if (response.ok) return { ok: true, id: typeof body.id === 'string' ? body.id : null };
        const detail = [response.status, body.name, body.message].filter((part) => typeof part === 'string' || typeof part === 'number');
        // rate limits and server errors pass; any other refusal is about this email itself
        return { ok: false, error: detail.join(' ').slice(0, 300), retry: response.status === 429 || response.status >= 500 };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'network error', retry: true };
      }
    },
  };
}

/** Development and the end-to-end tests: the email goes to the server log, nothing leaves the machine. */
export function logMailer(write: (line: string) => void = (line) => console.info(line)): Mailer {
  return {
    name: 'log',
    async send(email) {
      write(`[email] to=${email.to} subject=${JSON.stringify(email.subject)}`);
      return { ok: true, id: `log-${randomUUID()}` };
    },
  };
}

/**
 * The mailer of this environment: MAIL_TRANSPORT=log forces the log; otherwise Resend when
 * RESEND_API_KEY and MAIL_FROM are set; otherwise the log outside production. A production server
 * without a configured provider has no mailer: the emails wait in the queue (visible to the admin).
 */
export function mailerFromEnv(env: Record<string, string | undefined> = process.env): Mailer | null {
  if (env.MAIL_TRANSPORT === 'log') return logMailer();
  if (env.RESEND_API_KEY && env.MAIL_FROM) return resendMailer(env.RESEND_API_KEY, env.MAIL_FROM);
  return env.NODE_ENV === 'production' ? null : logMailer();
}
