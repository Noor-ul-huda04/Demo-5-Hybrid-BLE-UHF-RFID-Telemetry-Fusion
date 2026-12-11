import { useState } from 'react';
import type { CSSProperties } from 'react';
import { BarChart3 } from 'lucide-react';
import type { DecisionActivity } from '../types/telemetry.ts';

const filters = [
  { id: 'all', label: 'All', tone: undefined, color: 'var(--color-action)' },
  { id: 'ACCEPTED', label: 'Accepted', tone: 'green', color: 'var(--color-toggle-on)' },
  { id: 'REJECTED', label: 'Rejected', tone: 'rejected', color: 'var(--color-toggle-rejected)' },
  { id: 'REVIEW_REQUIRED', label: 'Needs review', tone: 'warm', color: 'var(--color-toggle-review)' },
] as const;

type Filter = (typeof filters)[number];
const gridSteps = 4;
const shortTime = new Intl.DateTimeFormat(undefined, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const preciseTime = new Intl.DateTimeFormat(undefined, {
  hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dateTime = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});

export function EventActivityChart({
  activity,
  title = 'Event activity',
  subtitle = "Today's decisions",
  emptyMessage,
}: {
  activity?: DecisionActivity;
  title?: string;
  subtitle?: string;
  emptyMessage?: string;
}) {
  const [filter, setFilter] = useState<Filter>(filters[0]);
  const [inspectedIndex, setInspectedIndex] = useState<number | null>(null);
  const peak = Math.max(1, ...(activity?.buckets.map((bucket) => bucket.all) ?? []));
  const stepSize = peak <= 20 ? Math.ceil(peak / gridSteps) : Math.ceil(peak / (gridSteps * 5)) * 5;
  const scale = stepSize * gridSteps;
  const lastIndex = (activity?.buckets.length ?? 1) - 1;
  const activeIndex = Math.min(inspectedIndex ?? lastIndex, lastIndex);
  const activeBucket = activity?.buckets[activeIndex];
  const duration = (activity?.buckets[0]?.end ?? 0) - (activity?.buckets[0]?.start ?? 0);
  const intervalFormat = duration >= 60_000 ? dateTime : preciseTime;
  const tickFormat = duration >= 86_400_000 ? dateFormat : duration < 60_000 ? preciseTime : shortTime;
  const chartStyle = {
    '--event-activity-color': filter.color,
    '--event-activity-fill': filter.id === 'all' ? 'var(--color-accent)' : filter.color,
    '--event-activity-selected-fill': filter.id === 'all' ? 'var(--color-gold)' : filter.color,
    '--event-activity-selected-edge': filter.id === 'all' ? 'var(--color-gold-ink)' : undefined,
  } as CSSProperties;

  return (
    <section className="warehouse-panel warehouse-card @container flex min-w-0 flex-col gap-4" style={chartStyle} aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gold-tint text-gold-ink">
            <BarChart3 className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="warehouse-section-title">{title}</h2>
            <p className="mt-0.5 text-caption text-slate-600">{subtitle}</p>
          </div>
        </div>
      </div>
      {activity && activity.summary.total > 0 ? (
        <>
          <div className="warehouse-toggle-group grid grid-cols-2 text-caption @min-[22rem]:grid-cols-4" role="group" aria-label="Event activity filter">
            {filters.map((option) => (
              <button
                key={option.id}
                type="button"
                className="warehouse-toggle-option px-2"
                data-tone={option.tone}
                aria-pressed={option.id === filter.id}
                onClick={() => setFilter(option)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <figure className="event-activity-plot rounded-2xl border border-outline px-3 pt-8 sm:px-4">
            <div className="relative isolate h-44">
              <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                {Array.from({ length: gridSteps + 1 }, (_, step) => (
                  <div key={step} className="absolute inset-x-0 flex items-center gap-2" style={{ bottom: `${step / gridSteps * 100}%`, translate: '0 50%' }}>
                    <span className="w-11 shrink-0 text-right text-caption text-slate-700 tabular-nums">{step * stepSize}</span>
                    <span className={`flex-1 border-t border-outline ${step === 0 ? '' : 'border-dashed'}`} />
                  </div>
                ))}
              </div>
              <ul className="relative ml-13 flex h-full items-stretch gap-1 px-1 @min-[22rem]:gap-2" aria-label={`${filter.label} events by time`}>
                {activity.buckets.map((bucket, index) => {
                  const count = bucket[filter.id];
                  const start = intervalFormat.format(bucket.start);
                  const end = intervalFormat.format(bucket.end);
                  const interval = start === end ? start : `${start} – ${end}`;
                  return (
                    <li key={index} className="relative min-w-0 flex-1">
                      <button
                        type="button"
                        className="event-activity-column relative flex h-full w-full items-end justify-center rounded-md pb-px"
                        aria-label={`${interval}, ${count} ${count === 1 ? 'event' : 'events'}`}
                        aria-pressed={index === activeIndex}
                        onPointerEnter={(event) => {
                          if (event.pointerType === 'mouse') setInspectedIndex(index);
                        }}
                        onFocus={() => setInspectedIndex(index)}
                        onClick={() => setInspectedIndex(index)}
                      >
                        <span aria-hidden="true" className="event-activity-bar relative block w-full max-w-10 @min-[38rem]:max-w-20" style={{ height: `${count / scale * 100}%` }}>
                          <span className="event-activity-value absolute bottom-full left-1/2 mb-1.5 -translate-x-1/2 rounded-md px-0.5 py-0.5 text-chart font-semibold leading-none tabular-nums @min-[22rem]:px-1">
                            {count}
                          </span>
                        </span>
                      </button>
                      <span
                        aria-hidden="true"
                        data-major={index === 0 || index === lastIndex || (lastIndex >= 4 && index === Math.floor(lastIndex / 2)) || undefined}
                        className="event-activity-tick absolute top-full left-1/2 mt-2.5 -translate-x-1/2 whitespace-nowrap text-chart text-slate-700 tabular-nums"
                      >
                        {tickFormat.format(bucket.start)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            {activeBucket && (
              <figcaption className="mt-8 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-outline py-3 text-caption">
                <span className="inline-flex min-w-0 items-center gap-2 text-slate-700 tabular-nums">
                  <span className="event-activity-dot size-2 shrink-0 rounded-full" aria-hidden="true" />
                  {intervalFormat.formatRange(activeBucket.start, activeBucket.end)}
                </span>
                <span className="event-activity-ink font-semibold tabular-nums">
                  {activeBucket[filter.id]} {activeBucket[filter.id] === 1 ? 'event' : 'events'}
                </span>
              </figcaption>
            )}
          </figure>
        </>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-8 text-center text-xs text-slate-600">
          {emptyMessage ?? (activity ? 'No decisions recorded today.' : 'Decision activity is unavailable.')}
        </p>
      )}
    </section>
  );
}
