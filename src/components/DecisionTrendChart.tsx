import { useId, useState, type CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, TrendingUp } from 'lucide-react';
import type { DecisionActivity } from '../types/telemetry.ts';
import { formatPercent, percentage } from '../lib/fusionMetrics.ts';

const filters = [
  { key: 'all', summaryKey: 'total', label: 'All decisions', color: 'var(--color-accent)' },
  { key: 'ACCEPTED', summaryKey: 'accepted', label: 'Accepted', color: 'var(--color-chart-accepted)' },
  { key: 'REJECTED', summaryKey: 'rejected', label: 'Rejected', color: 'var(--color-chart-rejected)' },
  { key: 'REVIEW_REQUIRED', summaryKey: 'review', label: 'Needs review', color: 'var(--color-chart-review)' },
] as const;

const gridSteps = 4;
const emptyBuckets: DecisionActivity['buckets'] = [];
const counts = new Intl.NumberFormat();
const axisCounts = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const preciseTime = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const preciseInterval = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const interval = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function DecisionTrendChart({ activity }: { activity?: DecisionActivity }) {
  const [filter, setFilter] = useState<(typeof filters)[number]>(filters[0]);
  const [inspectedIndex, setInspectedIndex] = useState<number | null>(null);
  const fillId = useId();
  const buckets = activity?.buckets ?? emptyBuckets;
  const lastIndex = buckets.length - 1;
  const activeIndex = Math.min(inspectedIndex ?? lastIndex, lastIndex);
  const activeBucket = buckets[activeIndex];
  const peak = Math.max(1, ...buckets.map((bucket) => bucket[filter.key]));
  const rawStep = Math.max(1, peak / gridSteps);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 5, 10].find((value) => value * magnitude >= rawStep) ?? 10) * magnitude;
  const scale = step * gridSteps;
  const coordinates = buckets.map((bucket, index) => ({
    x: (index + 0.5) / buckets.length * 100,
    y: 100 - bucket[filter.key] / scale * 100,
  }));
  const points = coordinates.map(({ x, y }) => `${x},${y}`).join(' ');
  const firstPoint = coordinates[0];
  const lastPoint = coordinates[lastIndex];
  const activePoint = coordinates[activeIndex];
  const bucketDuration = (buckets[0]?.end ?? 0) - (buckets[0]?.start ?? 0);
  const spansDays = buckets.length > 1
    && new Date(buckets[0].start).toDateString() !== new Date(buckets[lastIndex].start).toDateString();
  const tickFormat = spansDays ? day : bucketDuration < 60_000 ? preciseTime : time;
  const intervalFormat = bucketDuration < 60_000 ? preciseInterval : interval;

  return (
    <section
      className="warehouse-panel warehouse-card flex min-w-0 flex-1 flex-col gap-4"
      aria-labelledby="decision-trend-title"
      style={{ '--decision-trend-color': filter.color } as CSSProperties}
    >
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-selected text-action">
          <TrendingUp className="size-5" aria-hidden="true" />
        </span>
        <h2 id="decision-trend-title" className="warehouse-section-title">Decision trend</h2>
      </div>
      <div className="decision-trend-filters grid gap-2" role="group" aria-label="Decision trend filter">
        {filters.map((option) => (
          <button
            key={option.key}
            type="button"
            className="decision-trend-filter flex min-w-0 flex-col gap-1 rounded-xl border px-2.5 py-2 text-left text-caption sm:px-3"
            style={{ '--decision-trend-color': option.color } as CSSProperties}
            aria-pressed={filter.key === option.key}
            onClick={() => setFilter(option)}
          >
            <span className="inline-flex items-center gap-1.5 leading-tight">
              <span className="decision-trend-swatch size-2 shrink-0 rounded-full" aria-hidden="true" />
              {option.label}
            </span>
            <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <strong className="text-base leading-tight tabular-nums text-ink">{counts.format(activity?.summary[option.summaryKey] ?? 0)}</strong>
              {option.key !== 'all' && activity && activity.summary.total > 0 && (
                <span className="text-caption font-medium text-slate-700 tabular-nums">
                  {formatPercent(percentage(activity.summary[option.summaryKey], activity.summary.total))}
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
      {activeBucket && activePoint && firstPoint && lastPoint ? (
        <figure className="decision-trend-plot min-w-0 rounded-2xl border border-outline px-3 pt-9 sm:px-4">
          <div className="relative h-44 sm:h-52 2xl:h-56">
            {Array.from({ length: gridSteps + 1 }, (_, index) => (
              <div
                key={index}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 flex -translate-y-1/2 items-center gap-2"
                style={{ top: `${index / gridSteps * 100}%` }}
              >
                <span className="w-8 shrink-0 text-right text-chart tabular-nums text-slate-600">{axisCounts.format((gridSteps - index) * step)}</span>
                <span className={`flex-1 border-t border-outline ${index === gridSteps ? '' : 'border-dashed'}`} />
              </div>
            ))}
            <div className="absolute inset-y-0 right-0 left-10">
              <svg className="pointer-events-none absolute size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                {coordinates.length > 1 && (
                  <>
                    <defs>
                      <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                        <stop stopColor="currentColor" stopOpacity={0.19} />
                        <stop offset="100%" stopColor="currentColor" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <polygon points={`${firstPoint.x},100 ${points} ${lastPoint.x},100`} fill={`url(#${fillId})`} />
                    <polyline points={points} fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                  </>
                )}
              </svg>
              <div aria-hidden="true" className="decision-trend-guide pointer-events-none absolute inset-y-0 border-l border-dashed" style={{ left: `${activePoint.x}%` }} />
              <ul className="relative flex h-full" aria-label={`${filter.label} by time`}>
                {buckets.map((bucket, index) => (
                  <li className="relative min-w-0 flex-1" key={bucket.start}>
                    <button
                      type="button"
                      className="relative block size-full rounded-md"
                      aria-label={`${intervalFormat.formatRange(bucket.start, bucket.end)}, ${counts.format(bucket[filter.key])} decisions`}
                      aria-pressed={index === activeIndex}
                      onFocus={() => setInspectedIndex(index)}
                      onPointerEnter={(event) => {
                        if (event.pointerType === 'mouse') setInspectedIndex(index);
                      }}
                      onClick={() => setInspectedIndex(index)}
                    >
                      <span aria-hidden="true" className="decision-trend-marker absolute left-1/2 size-2 -translate-1/2 rounded-full border-2 bg-white" style={{ top: `${coordinates[index].y}%` }} />
                      <span
                        aria-hidden="true"
                        className="decision-trend-value pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md px-0.5 py-0.5 text-chart leading-none font-semibold tabular-nums sm:px-1.5"
                        style={{ top: `calc(${coordinates[index].y}% - 0.45rem)` }}
                      >
                        {counts.format(bucket[filter.key])}
                      </span>
                    </button>
                    {(index === 0 || index === lastIndex || (!spansDays && lastIndex >= 4 && index === Math.floor(lastIndex / 2))) && (
                      <span
                        aria-hidden="true"
                        className="absolute top-full left-1/2 mt-2 -translate-x-1/2 whitespace-nowrap text-chart text-slate-600 tabular-nums"
                      >
                        {tickFormat.format(bucket.start)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <figcaption className="mt-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-outline py-3 text-caption">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
              <strong className="text-ink">
                {counts.format(activeBucket[filter.key])} {activeBucket[filter.key] === 1 ? 'decision' : 'decisions'}
              </strong>
              <span className="text-slate-600">{intervalFormat.formatRange(activeBucket.start, activeBucket.end)}</span>
            </div>
            {lastIndex > 0 && (
              <div className="inline-flex gap-1" role="group" aria-label="Inspect time interval">
                <button type="button" className="decision-trend-navigation grid size-8 place-items-center rounded-lg border border-outline" aria-label="Previous interval" disabled={activeIndex === 0} onClick={() => setInspectedIndex(activeIndex - 1)}>
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </button>
                <button type="button" className="decision-trend-navigation grid size-8 place-items-center rounded-lg border border-outline" aria-label="Next interval" disabled={activeIndex === lastIndex} onClick={() => setInspectedIndex(activeIndex + 1)}>
                  <ChevronRight className="size-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </figcaption>
        </figure>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-8 text-center text-caption text-slate-600">No activity in this time range.</p>
      )}
    </section>
  );
}
