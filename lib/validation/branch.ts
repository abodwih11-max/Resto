// Branch forms: the weekly hours editor, closures and zones. The database checks every rule
// (overlaps across midnight, past periods, prices); these helpers shape the input.
import { z } from 'zod';
import type { OpeningShift } from '@/lib/db/types';

export const DAYS = [0, 1, 2, 3, 4, 5, 6] as const; // 0 = Sunday, as the database stores it
export const MAX_SHIFTS = 3;

export type DayMode = 'closed' | 'open' | 'allday';
export type ShiftInput = { opens: string; closes: string };
export type DayInput = { mode: DayMode; shifts: ShiftInput[] };
/** Seven days, Sunday first. */
export type WeekInput = DayInput[];

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const weekSchema = z
  .array(
    z.object({
      mode: z.enum(['closed', 'open', 'allday']),
      shifts: z.array(z.object({ opens: z.string().max(5), closes: z.string().max(5) })).max(MAX_SHIFTS),
    }),
  )
  .length(7);

export function defaultShift(): ShiftInput {
  return { opens: '10:00', closes: '23:00' };
}

/** The stored shifts as the editor shows them; a day from 00:00 to 24:00 is "around the clock". */
export function weekFromShifts(shifts: OpeningShift[]): WeekInput {
  return DAYS.map((day) => {
    const list = shifts.filter((s) => s.day === day).sort((a, b) => a.opens.localeCompare(b.opens));
    if (list.length === 0) return { mode: 'closed', shifts: [defaultShift()] };
    if (list.length === 1 && list[0]?.opens === '00:00' && list[0]?.closes === '24:00') {
      return { mode: 'allday', shifts: [defaultShift()] };
    }
    return { mode: 'open', shifts: list.map((s) => ({ opens: s.opens, closes: s.closes })) };
  });
}

/** The payload of branch_set_hours. Times the browser could not read are sent as typed. */
export function toHoursPayload(week: WeekInput): { day: number; opens: string; closes: string }[] {
  return week.flatMap((day, index) => {
    if (day.mode === 'closed') return [];
    if (day.mode === 'allday') return [{ day: index, opens: '00:00', closes: '24:00' }];
    return day.shifts.map((s) => ({ day: index, opens: s.opens.trim(), closes: s.closes.trim() }));
  });
}

export function isTime(value: string): boolean {
  return time.safeParse(value).success;
}

/** A shift ending at or before its start runs past midnight (18:00 to 02:00). */
export function isOvernight(shift: ShiftInput): boolean {
  return isTime(shift.opens) && isTime(shift.closes) && shift.closes < shift.opens;
}

/** Durations offered by the "pause orders" and "close for a while" buttons, in minutes. */
export const PAUSE_OPTIONS = [15, 30, 60, 120] as const;
export const CLOSE_OPTIONS = [60, 180, 24 * 60] as const;

/** 'YYYY-MM-DDTHH:MM' for <input type="datetime-local">, in the given time zone. */
export function localDateTimeInput(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
