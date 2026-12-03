import type { ReactNode } from 'react';
import { niceMax } from '@/lib/stats/period';
import { cn } from '@/lib/utils';

// The statistics page's figures, drawn on the server with plain HTML (no chart library): stat
// tiles, ranked bars (a name, a bar and a figure per row) and a single-series column chart whose
// columns show their day and value on hover and keyboard focus. One hue (the brand's); text stays
// in the text colors; every number is also in a table or written out.

export function StatTile({ label, value, note, testId }: { label: string; value: string; note?: string; testId?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-stone-200 bg-white px-4 py-3" data-testid={testId}>
      <p className="text-xs font-medium text-stone-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-stone-900" data-testid={testId ? `${testId}-value` : undefined}>
        {value}
      </p>
      {note ? <p className="mt-0.5 text-xs text-stone-500">{note}</p> : null}
    </div>
  );
}

export type BarRow = { key: string; label: ReactNode; value: number; shown: string; note?: string };

/** Ranked bars on one baseline: the name, then the bar and its figure (the bar under the name on phones). */
export function BarList({ rows, testId }: { rows: BarRow[]; testId?: string }) {
  const top = Math.max(...rows.map((r) => r.value), 0);
  return (
    <ul className="space-y-3" data-testid={testId}>
      {rows.map((row) => (
        <li key={row.key} className="grid gap-1 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:items-center sm:gap-3" data-row={row.key}>
          <span className="min-w-0 truncate text-sm text-stone-700">{row.label}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-stone-100" aria-hidden>
              <span
                className="block h-full rounded-full bg-brand-600"
                style={{ width: top > 0 ? `${Math.max((row.value / top) * 100, row.value > 0 ? 2 : 0)}%` : '0%' }}
              />
            </span>
            <span className="shrink-0 text-sm font-semibold text-stone-900 tabular-nums" data-testid="bar-value">
              {row.shown}
            </span>
            {row.note ? <span className="w-10 shrink-0 text-xs text-stone-500 tabular-nums">{row.note}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export type Column = { key: string; label: string; value: number; shown: string; tip: string };

/** Columns over days (one series). The first and last day label the axis; the top line its scale. */
export function ColumnChart({ columns, label, testId }: { columns: Column[]; label: string; testId?: string }) {
  const top = niceMax(Math.max(...columns.map((c) => c.value), 0));
  const half = columns.length / 2;
  return (
    <figure className="space-y-1" data-testid={testId}>
      <div className="relative">
        <span className="absolute -top-2 start-0 bg-white pe-1 text-xs text-stone-500 tabular-nums">{top}</span>
        <div className="flex h-36 items-end gap-0.5 border-t border-b border-stone-200 pt-3" role="list" aria-label={label}>
          {columns.map((column, i) => (
            <div
              key={column.key}
              role="listitem"
              tabIndex={0}
              aria-label={column.tip}
              className="group relative flex h-full min-w-0 flex-1 items-end justify-center outline-none"
            >
              <span
                className="block w-full max-w-6 rounded-t bg-brand-600 transition-colors group-hover:bg-brand-500 group-focus-visible:bg-brand-500"
                style={{ height: column.value > 0 ? `max(${(column.value / top) * 100}%, 2px)` : '0' }}
              />
              <span
                className={cn(
                  'pointer-events-none absolute top-0 z-10 hidden whitespace-nowrap rounded-md bg-stone-900 px-2 py-1 text-xs text-white shadow group-hover:block group-focus-visible:block',
                  i < half ? 'start-0' : 'end-0',
                )}
              >
                <strong className="font-semibold">{column.shown}</strong> · {column.label}
              </span>
            </div>
          ))}
        </div>
      </div>
      {columns.length > 1 ? (
        <figcaption className="flex justify-between gap-2 text-xs text-stone-500">
          <span>{columns[0]?.label}</span>
          <span>{columns[columns.length - 1]?.label}</span>
        </figcaption>
      ) : null}
    </figure>
  );
}
