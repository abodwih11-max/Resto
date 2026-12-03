'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/display';
import { Fieldset, Input, Select } from '@/components/ui/form';
import type { Locale } from '@/lib/i18n/config';
import { formatLocale } from '@/lib/i18n/format';
import type { FormState } from '@/lib/owner/form-state';
import { DAYS, defaultShift, isOvernight, MAX_SHIFTS, type DayMode, type WeekInput } from '@/lib/validation/branch';
import { saveHoursAction } from '../branch-actions';

/** Day names in the reader's language: 2026-11-29 was a Sunday (day 0). */
function dayName(day: number, locale: Locale): string {
  return new Intl.DateTimeFormat(formatLocale(locale), { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 10, 29 + day)),
  );
}

/** The week, day by day: closed, open in up to three shifts, or around the clock. */
export function HoursForm({ restaurantId, branchId, initial }: { restaurantId: string; branchId: string; initial: WeekInput }) {
  const t = useTranslations();
  const locale = useLocale() as Locale;
  const [week, setWeek] = useState<WeekInput>(initial);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();

  const setDay = (day: number, patch: Partial<WeekInput[number]>) =>
    setWeek((w) => w.map((d, i) => (i === day ? { ...d, ...patch } : d)));
  const setShift = (day: number, index: number, patch: Partial<{ opens: string; closes: string }>) =>
    setWeek((w) => w.map((d, i) => (i === day ? { ...d, shifts: d.shifts.map((s, j) => (j === index ? { ...s, ...patch } : s)) } : d)));

  function copyToAll(day: number) {
    const source = week[day];
    if (!source) return;
    setWeek((w) => w.map(() => ({ mode: source.mode, shifts: source.shifts.map((s) => ({ ...s })) })));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveHoursAction(restaurantId, branchId, week);
      if (result) setState(result);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Fieldset legend={t('owner.hours.weekly')} description={t('owner.hours.weeklyHint')}>
        {state.error && !state.fields ? <Alert tone="error">{t(`errors.${state.error}`)}</Alert> : null}
        <ul className="divide-y divide-stone-100">
          {DAYS.map((day) => {
            const value = week[day]!;
            const dayError = state.fields?.[`day_${day}`];
            return (
              <li key={day} className="space-y-3 py-3" data-testid={`day-${day}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={`day-${day}-mode`} className="text-sm font-medium text-stone-900">
                    {dayName(day, locale)}
                  </label>
                  <div className="flex items-center gap-2">
                    <Select
                      id={`day-${day}-mode`}
                      name={`day-${day}-mode`}
                      className="w-auto"
                      value={value.mode}
                      onChange={(e) => setDay(day, { mode: e.target.value as DayMode })}
                    >
                      <option value="open">{t('owner.hours.mode.open')}</option>
                      <option value="allday">{t('owner.hours.mode.allday')}</option>
                      <option value="closed">{t('owner.hours.mode.closed')}</option>
                    </Select>
                  </div>
                </div>
                {value.mode === 'open' ? (
                  <div className="space-y-2">
                    {value.shifts.map((shift, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-1.5 text-sm text-stone-700">
                          {t('owner.hours.from')}
                          <Input
                            type="time"
                            name={`day-${day}-shift-${index}-opens`}
                            className="w-28"
                            dir="ltr"
                            value={shift.opens}
                            onChange={(e) => setShift(day, index, { opens: e.target.value })}
                          />
                        </label>
                        <label className="flex items-center gap-1.5 text-sm text-stone-700">
                          {t('owner.hours.to')}
                          <Input
                            type="time"
                            name={`day-${day}-shift-${index}-closes`}
                            className="w-28"
                            dir="ltr"
                            value={shift.closes}
                            onChange={(e) => setShift(day, index, { closes: e.target.value })}
                          />
                        </label>
                        {isOvernight(shift) ? <span className="text-xs text-stone-500">{t('owner.hours.overnight')}</span> : null}
                        {value.shifts.length > 1 ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDay(day, { shifts: value.shifts.filter((_, j) => j !== index) })}
                          >
                            {t('owner.hours.removeShift')}
                          </Button>
                        ) : null}
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      {value.shifts.length < MAX_SHIFTS ? (
                        <Button variant="ghost" size="sm" onClick={() => setDay(day, { shifts: [...value.shifts, defaultShift()] })}>
                          {t('owner.hours.addShift')}
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="sm" onClick={() => copyToAll(day)}>
                        {t('owner.hours.copyToAll')}
                      </Button>
                    </div>
                  </div>
                ) : null}
                {dayError ? (
                  <p role="alert" className="text-xs font-medium text-red-600">
                    {t(`errors.${dayError}`)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end">
          <Button type="submit" disabled={pending} aria-busy={pending || undefined}>
            {pending ? t('common.saving') : t('owner.hours.save')}
          </Button>
        </div>
      </Fieldset>
    </form>
  );
}
