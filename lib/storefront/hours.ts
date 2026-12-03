// Opening hours on the restaurant page. Pure functions, safe in the browser: the page is cached for
// a few minutes, so the visitor's browser re-checks "open now" itself with the same rule as the
// database (private.is_branch_open), in the branch's own time zone.
import type { StorefrontShift } from '@/lib/db/types';
import { formatLocale } from '@/lib/i18n/format';
import type { Locale } from '@/lib/i18n/config';

export type BranchTiming = {
  timezone: string;
  hours: StorefrontShift[];
  temp_closed_until: string | null;
  closures: { starts_at: string; ends_at: string }[];
};

/** "09:30:00" -> 570, "24:00:00" -> 1440. */
export function minutesOf(time: string): number {
  const [h = '0', m = '0'] = time.split(':');
  return Number.parseInt(h, 10) * 60 + Number.parseInt(m, 10);
}

/** "09:30:00" -> "09:30" ("24:00" stays "24:00"). */
export function shortTime(time: string): string {
  return time.slice(0, 5);
}

type LocalClock = { year: number; month: number; day: number; dow: number; minutes: number };

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const clockFormats = new Map<string, Intl.DateTimeFormat>();

function clockFormat(timeZone: string): Intl.DateTimeFormat {
  let format = clockFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
    });
    clockFormats.set(timeZone, format);
  }
  return format;
}

/** Wall-clock reading of a moment in a time zone. */
export function localClock(at: Date, timeZone: string): LocalClock {
  const parts = Object.fromEntries(clockFormat(timeZone).formatToParts(at).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour) % 24;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    dow: WEEKDAYS[parts.weekday ?? 'Sun'] ?? 0,
    minutes: hour * 60 + Number(parts.minute),
  };
}

/** The moment a wall-clock time happens in a time zone (DST-aware). */
export function zonedMoment(year: number, month: number, day: number, minutes: number, timeZone: string): Date {
  const asUtc = Date.UTC(year, month - 1, day, 0, minutes);
  const offsetAt = (instant: number) => {
    const c = localClock(new Date(instant), timeZone);
    return Date.UTC(c.year, c.month - 1, c.day, 0, c.minutes) - instant;
  };
  let instant = asUtc - offsetAt(asUtc);
  const corrected = asUtc - offsetAt(instant);
  if (corrected !== instant) instant = corrected;
  return new Date(Math.floor(instant / 60_000) * 60_000);
}

/** Same rule as private.is_branch_open: a shift of the branch's time zone, no closure. */
export function isOpenAt(timing: BranchTiming, at: Date): boolean {
  const t = at.getTime();
  if (timing.temp_closed_until && Date.parse(timing.temp_closed_until) > t) return false;
  if (timing.closures.some((c) => t >= Date.parse(c.starts_at) && t < Date.parse(c.ends_at))) return false;
  const local = localClock(at, timing.timezone);
  return timing.hours.some((shift) => {
    const opens = minutesOf(shift.opens);
    const closes = minutesOf(shift.closes);
    if (closes > opens) return shift.day === local.dow && local.minutes >= opens && local.minutes < closes;
    return (shift.day === local.dow && local.minutes >= opens)
      || (shift.day === (local.dow + 6) % 7 && local.minutes < closes);
  });
}

/** When a closed branch opens next (within 8 days), or null when it is open or never opens. */
export function nextOpening(timing: BranchTiming, now: Date): Date | null {
  if (isOpenAt(timing, now)) return null;
  const today = localClock(now, timing.timezone);
  const candidates: number[] = [];
  for (let offset = 0; offset <= 8; offset += 1) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const dow = date.getUTCDay();
    for (const shift of timing.hours) {
      if (shift.day !== dow) continue;
      candidates.push(zonedMoment(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), minutesOf(shift.opens), timing.timezone).getTime());
    }
  }
  if (timing.temp_closed_until) candidates.push(Date.parse(timing.temp_closed_until));
  for (const closure of timing.closures) candidates.push(Date.parse(closure.ends_at));

  const found = candidates
    .filter((t) => Number.isFinite(t) && t > now.getTime())
    .sort((a, b) => a - b)
    .find((t) => isOpenAt(timing, new Date(t)));
  return found === undefined ? null : new Date(found);
}

export type MomentParts = { when: 'today' | 'tomorrow' | 'later'; time: string; day: string };

/** "today 17:00", "tomorrow 09:00" or "Monday 14 December 09:00", in the branch's time zone. */
export function describeMoment(at: Date, now: Date, timeZone: string, locale: Locale): MomentParts {
  const a = localClock(at, timeZone);
  const n = localClock(now, timeZone);
  const days = Math.round((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(n.year, n.month - 1, n.day)) / 86_400_000);
  const time = new Intl.DateTimeFormat(formatLocale(locale), { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  const day = new Intl.DateTimeFormat(formatLocale(locale), { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at);
  return { when: days <= 0 ? 'today' : days === 1 ? 'tomorrow' : 'later', time, day };
}

/** The shifts of each weekday, Sunday first as in the dashboard, for the opening-hours table. */
export function weekTable(hours: StorefrontShift[]): { day: number; shifts: { opens: string; closes: string }[] }[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    shifts: hours
      .filter((h) => h.day === day)
      .sort((a, b) => minutesOf(a.opens) - minutesOf(b.opens))
      .map((h) => ({ opens: shortTime(h.opens), closes: shortTime(h.closes) })),
  }));
}

/** Weekday name (day 0 = Sunday) in the visitor's language. */
export function weekdayName(day: number, locale: Locale): string {
  // 2024-01-07 was a Sunday
  return new Intl.DateTimeFormat(formatLocale(locale), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + day)));
}
