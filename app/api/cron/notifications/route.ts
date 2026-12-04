import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { sendQueuedEmailsNow } from '@/lib/notifications/send-now';

// Sends the billing emails the database queued. Called once a day by Vercel Cron (vercel.json),
// which sends "Authorization: Bearer <CRON_SECRET>"; nobody else may trigger it. Billing actions
// also send right away, so this mostly carries the daily job's reminders and retries.

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  if (!authorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const report = await sendQueuedEmailsNow();
  if (!report) return NextResponse.json({ error: 'not sent' }, { status: 503 });
  return NextResponse.json(report, { headers: { 'Cache-Control': 'no-store' } });
}
