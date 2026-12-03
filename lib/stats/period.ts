// The period of the statistics page, from its address: a preset (?range=30) or two days
// (?from=2026-11-01&to=2026-11-30). Days are calendar days in the restaurant's time zone; the
// database checks the period again (at most a year, not in the future).

export const RANGE_PRESETS = ['today', '7', '30', '90'] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const DEFAULT_PRESET: RangePreset = '7';
export const MAX_DAYS = 366;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date (YYYY-MM-DD) in a time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** A calendar day moved by a number of days (no time zone involved). */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

function isDay(value: unknown): value is string {
  return typeof value === 'string' && DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && addDays(value, 0) === value;
}

export type StatsRange = {
  from: string;
  to: string;
  /** the preset in use, or null for two chosen days */
  preset: RangePreset | null;
  /** two days were asked for but cannot be shown (the default period is shown instead) */
  invalid: boolean;
};

export function statsRange(query: { range?: string | string[]; from?: string | string[]; to?: string | string[] }, today: string): StatsRange {
  const { from, to } = query;
  if (from !== undefined || to !== undefined) {
    if (isDay(from) && isDay(to) && from <= to && to <= today && daysBetween(from, to) <= MAX_DAYS) {
      return { from, to, preset: null, invalid: false };
    }
    return { ...presetRange(DEFAULT_PRESET, today), invalid: true };
  }
  const preset = (RANGE_PRESETS as readonly string[]).includes(query.range as string) ? (query.range as RangePreset) : DEFAULT_PRESET;
  return { ...presetRange(preset, today), invalid: false };
}

function presetRange(preset: RangePreset, today: string): { from: string; to: string; preset: RangePreset } {
  if (preset === 'today') return { from: today, to: today, preset };
  return { from: addDays(today, -(Number(preset) - 1)), to: today, preset };
}

/** A round top for a chart's scale: the value itself up to 5, then 1, 2 or 5 times a power of ten. */
export function niceMax(value: number): number {
  if (value <= 5) return Math.max(1, Math.ceil(value));
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5, 10]) if (value <= step * power) return step * power;
  return 10 * power;
}

/** A share in whole percent, or null when there is nothing to share. */
export function percent(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 100);
}
