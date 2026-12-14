import type { InventoryChangeBucket } from '../types/telemetry.ts';

const counts = new Intl.NumberFormat();
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateTime = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function InventoryChangesChart({
  buckets,
  matchingToteIds,
}: {
  buckets: readonly InventoryChangeBucket[];
  matchingToteIds: ReadonlySet<string>;
}) {
  const activity = buckets.map(({ start, end, totes }) => {
    let added = 0;
    let moved = 0;
    for (const tote of totes) {
      if (!matchingToteIds.has(tote.toteId)) continue;
      added += tote.added;
      moved += tote.moved;
    }
    return { start, end, added, moved, total: added + moved };
  });
  const peak = Math.max(0, ...activity.map(({ total }) => total));
  if (peak === 0) {
    return (
      <p className="rounded-xl border border-dashed border-outline px-4 py-7 text-center text-caption text-slate-600">
        No recent additions or location changes for matching totes.
      </p>
    );
  }

  const totalAdded = activity.reduce((sum, { added }) => sum + added, 0);
  const totalMoved = activity.reduce((sum, { moved }) => sum + moved, 0);

  return (
    <figure className="overflow-hidden rounded-2xl border border-outline bg-white">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-outline bg-canvas px-4 py-3 sm:px-5">
        <div className="flex flex-wrap gap-4 text-caption text-ink tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-accent" aria-hidden="true" />
            <strong>{counts.format(totalAdded)}</strong> added
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-chart-accepted" aria-hidden="true" />
            <strong>{counts.format(totalMoved)}</strong> moved
          </span>
        </div>
        <span className="text-caption text-slate-600 tabular-nums">
          {dateTime.formatRange(activity[0].start, activity[activity.length - 1].end)}
        </span>
      </figcaption>
      <ul className="flex gap-2 px-4 pt-6 pb-3 sm:gap-4 sm:px-5" aria-label="Recorded inventory changes by time">
        {activity.map(({ start, end, added, moved, total }) => (
          <li key={start} className="min-w-0 flex-1 text-center" aria-label={`${dateTime.formatRange(start, end)}, ${counts.format(added)} added, ${counts.format(moved)} moved`}>
            <div className="flex h-24 items-end justify-center border-b border-outline sm:h-32" aria-hidden="true">
              <span className="relative w-full max-w-16 transition-[height] motion-reduce:transition-none" style={{ height: `${100 * total / peak}%` }}>
                <span className="absolute inset-0 flex flex-col-reverse overflow-hidden rounded-t-md">
                  <span className="bg-accent" style={{ flexGrow: added }} />
                  <span className="bg-chart-accepted" style={{ flexGrow: moved }} />
                </span>
                <span className="absolute bottom-full left-1/2 mb-1 -translate-x-1/2 text-chart font-semibold text-ink tabular-nums">
                  {counts.format(total)}
                </span>
              </span>
            </div>
            <span aria-hidden="true" className="mt-2 block whitespace-nowrap text-chart text-slate-600 tabular-nums">{time.format(start)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
