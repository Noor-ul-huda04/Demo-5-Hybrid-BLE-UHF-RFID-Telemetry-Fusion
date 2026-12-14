import type { DecisionActivity } from '../types/telemetry.ts';

const count = new Intl.NumberFormat();
const interval = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const tick = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

export function InventoryCrossingTimeline({ activity }: { activity?: DecisionActivity }) {
  if (!activity?.summary.accepted) {
    return <p className="rounded-xl border border-dashed border-outline px-4 py-7 text-center text-caption text-slate-600">No recent accepted crossings for matching totes.</p>;
  }

  const { buckets, summary } = activity;
  const peak = Math.max(...buckets.map((bucket) => bucket.ACCEPTED));

  return (
    <figure className="overflow-hidden rounded-2xl border border-outline bg-white">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-outline bg-canvas px-4 py-3 sm:px-5">
        <strong className="text-sm text-ink tabular-nums">
          {count.format(summary.accepted)} accepted {summary.accepted === 1 ? 'crossing' : 'crossings'}
        </strong>
        <span className="text-caption text-slate-600 tabular-nums">
          {interval.formatRange(buckets[0].start, buckets[buckets.length - 1].end)}
        </span>
      </figcaption>
      <ul className="flex gap-1 px-4 pt-6 pb-3 sm:gap-3 sm:px-5" aria-label="Accepted crossings by time">
        {buckets.map((bucket, index) => (
          <li key={bucket.start} className="relative min-w-0 flex-1 text-center" aria-label={`${interval.formatRange(bucket.start, bucket.end)}, ${count.format(bucket.ACCEPTED)} accepted`}>
            <div className="flex h-28 items-end justify-center border-b border-outline sm:h-36" aria-hidden="true">
              <span className="relative w-full max-w-14 rounded-t-md bg-chart-accepted transition-[height] motion-reduce:transition-none" style={{ height: `${100 * bucket.ACCEPTED / peak}%` }}>
                <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-chart font-semibold text-ink tabular-nums">{count.format(bucket.ACCEPTED)}</span>
              </span>
            </div>
            <span
              aria-hidden="true"
              className={`mt-2 whitespace-nowrap text-chart text-slate-600 tabular-nums ${index === 0 || index === buckets.length - 1 ? 'block' : 'hidden sm:block'}`}
            >
              {tick.format(bucket.start)}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
