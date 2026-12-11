import { useId, useState } from 'react';
import { RadioTower } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';

const counts = new Intl.NumberFormat();
const axisCounts = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const shares = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const signals = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const axisSteps = 4;

export function AntennaReadsChart({ antennas }: { antennas: DashboardSnapshot['antennaDistribution'] }) {
  const titleId = useId();
  const [view, setView] = useState<'count' | 'share'>('count');
  const byShare = view === 'share';
  const rows = antennas.map((antenna) => ({ ...antenna, total: antenna.movingReads + antenna.stationaryStrayReads }));
  const totalReads = rows.reduce((sum, antenna) => sum + antenna.total, 0);
  const peak = Math.max(1, ...rows.map((antenna) => antenna.total));
  const rawStep = Math.max(1, peak / axisSteps);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 5, 10].find((value) => value * magnitude >= rawStep) ?? 10) * magnitude;
  const scale = axisSteps * step;
  const ticks = Array.from({ length: axisSteps + 1 }, (_, index) => byShare
    ? `${index * 100 / axisSteps}%`
    : axisCounts.format(index * step));

  return (
    <section className="warehouse-panel warehouse-card min-w-0 space-y-4" aria-labelledby={titleId}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-selected text-accent">
            <RadioTower className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id={titleId} className="warehouse-section-title">Reads by antenna</h2>
            <p className="text-caption text-slate-600">Latest antenna snapshot</p>
          </div>
        </div>
        {rows.length > 0 && (
          <div role="group" aria-label="Antenna chart view" className="warehouse-toggle-group inline-flex flex-wrap text-caption">
            <button type="button" className="warehouse-toggle-option" aria-pressed={!byShare} onClick={() => setView('count')}>Count</button>
            <button type="button" className="warehouse-toggle-option" aria-pressed={byShare} onClick={() => setView('share')}>Share</button>
          </div>
        )}
      </div>

      {rows.length > 0 ? (
        <figure className="@container overflow-hidden rounded-xl border border-outline bg-white">
          <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-outline bg-canvas px-4 py-3.5 text-caption sm:px-5">
            <strong className="text-ink tabular-nums">{counts.format(totalReads)} total {totalReads === 1 ? 'read' : 'reads'}</strong>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700">
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-accent" aria-hidden="true" />Moving</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-chart-review" aria-hidden="true" />Stationary</span>
            </div>
          </figcaption>

          <div className="antenna-chart-axis px-4 pt-3 sm:px-5" aria-hidden="true">
            <div className="relative h-4 text-chart text-slate-600 tabular-nums">
              {ticks.map((tick, index) => (
                <span
                  key={index}
                  className={`absolute ${index === axisSteps ? '-translate-x-full' : index > 0 ? '-translate-x-1/2' : ''}`}
                  style={{ left: `${index * 100 / axisSteps}%` }}
                >
                  {tick}
                </span>
              ))}
            </div>
          </div>
          <ul className="divide-y divide-outline">
            {rows.map(({ antennaId, label, movingReads, stationaryStrayReads, avgRssiDbm, total }) => {
              const denominator = byShare ? total || 1 : scale;
              const title = label.startsWith(`${antennaId} `) ? label.slice(antennaId.length).trimStart() : label;
              return (
                <li key={antennaId} className="antenna-chart-row grid gap-y-2 px-4 py-3.5 text-caption sm:px-5">
                  <div className="antenna-chart-heading flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="antenna-chart-name inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="rounded-md bg-selected px-1.5 py-0.5 font-semibold text-action">{antennaId}</span>
                      {title !== antennaId && <span className="wrap-anywhere text-slate-700">{title}</span>}
                    </span>
                    <span className="antenna-chart-total font-semibold text-ink tabular-nums">{counts.format(total)} {total === 1 ? 'read' : 'reads'}</span>
                  </div>
                  <div className="antenna-chart-bar flex h-2.5 overflow-hidden rounded-full bg-inset" aria-hidden="true">
                    <span className="h-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${100 * movingReads / denominator}%` }} />
                    <span className="h-full bg-chart-review transition-[width] motion-reduce:transition-none" style={{ width: `${100 * stationaryStrayReads / denominator}%` }} />
                  </div>
                  <div className="antenna-chart-details flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-slate-600 tabular-nums">
                    <span className="antenna-chart-counts inline-flex flex-wrap gap-x-3 gap-y-1">
                      <span>
                        <strong className="font-semibold text-action">{counts.format(movingReads)}</strong> moving
                        {byShare && total > 0 && <span> ({shares.format(movingReads / total)})</span>}
                      </span>
                      <span>
                        <strong className="font-semibold text-gold-ink">{counts.format(stationaryStrayReads)}</strong> stationary
                        {byShare && total > 0 && <span> ({shares.format(stationaryStrayReads / total)})</span>}
                      </span>
                    </span>
                    <span className="antenna-chart-signal">{avgRssiDbm === null ? 'No signal reading' : `Avg. signal ${signals.format(avgRssiDbm)} dBm`}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </figure>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-8 text-center text-caption text-slate-600">No antenna readings available.</p>
      )}
    </section>
  );
}
