import { useId } from 'react';
import { ArrowUpRight, ChartPie } from 'lucide-react';
import { formatPercent, percentage } from '../lib/fusionMetrics.ts';
import type { DecisionActivity } from '../types/telemetry.ts';

const counts = new Intl.NumberFormat();

export function DecisionBreakdownCard({
  summary,
  period,
  onViewAnalytics,
}: {
  summary: DecisionActivity['summary'];
  period: string;
  onViewAnalytics: () => void;
}) {
  const titleId = useId();
  const { total, accepted, rejected, review, meanModelConfidencePct } = summary;
  const outcomes = [
    { label: 'Crossing accepted', count: accepted, color: 'var(--color-chart-accepted)' },
    { label: 'Read rejected', count: rejected, color: 'var(--color-chart-rejected)' },
    { label: 'Review required', count: review, color: 'var(--color-chart-review)' },
  ];
  let end = 0;
  const segments = outcomes.filter(({ count }) => count > 0).map(({ count, color }) => {
    const start = end;
    end += count;
    return `${color} ${start / total * 100}% ${end / total * 100}%`;
  });
  const ring = segments.length > 1
    ? `conic-gradient(${segments.join(', ')})`
    : outcomes.find(({ count }) => count > 0)?.color;

  return (
    <section className="warehouse-panel warehouse-card @container flex min-w-0 flex-col gap-4" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-selected text-accent">
            <ChartPie className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="warehouse-section-title" id={titleId}>Decision breakdown</h2>
            <p className="text-caption text-slate-600 tabular-nums">
              {period}{meanModelConfidencePct !== null && ` · Avg. confidence ${formatPercent(meanModelConfidencePct)}`}
            </p>
          </div>
        </div>
        <button type="button" onClick={onViewAnalytics} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-action hover:bg-selected">
          View analytics <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      {total > 0 ? (
        <div className="grid flex-1 items-center gap-4 rounded-xl border border-outline bg-canvas p-4 @min-[23rem]:grid-cols-[9rem_minmax(0,1fr)] @min-[23rem]:gap-5">
          <div className="relative mx-auto grid size-32 place-items-center rounded-full bg-inset @min-[23rem]:size-36" style={{ background: ring }}>
            <div className="absolute inset-2.5 flex flex-col items-center justify-center rounded-full bg-white px-1 text-center">
              <span className="max-w-full text-xl leading-tight font-bold tracking-tight break-all text-ink tabular-nums">{counts.format(total)}</span>
              <span className="text-caption text-slate-600">{total === 1 ? 'decision' : 'decisions'}</span>
            </div>
          </div>
          <ul className="min-w-0 divide-y divide-outline" aria-label="Decision outcomes">
            {outcomes.map(({ label, count, color }) => (
              <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-2.5 text-caption" key={label}>
                <span className="inline-flex min-w-0 items-start gap-2 font-medium text-ink">
                  <span className="mt-1 size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} aria-hidden="true" />
                  <span>{label}</span>
                </span>
                <span className="text-right tabular-nums">
                  <strong className="block font-semibold text-ink">{counts.format(count)}</strong>
                  <span className="text-slate-600">{formatPercent(percentage(count, total))}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-8 text-center text-caption text-slate-600">No decisions yet.</p>
      )}
    </section>
  );
}
