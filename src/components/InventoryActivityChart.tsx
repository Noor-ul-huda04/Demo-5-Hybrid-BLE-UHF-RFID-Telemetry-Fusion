import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import type { FusionPrediction, ToteRecord } from '../types/telemetry.ts';

const presentationLimit = 6;

export function InventoryActivityChart({
  totes,
  predictions,
  locationLabels,
  onInspectTote,
}: {
  totes: readonly ToteRecord[];
  predictions: readonly FusionPrediction[];
  locationLabels: Record<ToteRecord['currentLocation'], string>;
  onInspectTote: (tote: ToteRecord) => void;
}) {
  const [view, setView] = useState<'location' | 'crossings'>('location');
  const totalsByLocation = new Map<string, number>();
  for (const tote of totes) {
    const location = locationLabels[tote.currentLocation];
    totalsByLocation.set(location, (totalsByLocation.get(location) ?? 0) + 1);
  }
  const toteById = new Map(totes.map((tote) => [tote.toteId, tote]));
  const crossingsByTote = new Map<string, number>();
  for (const event of predictions) {
    if (event.disposition !== 'ACCEPTED' || !toteById.has(event.toteId)) continue;
    crossingsByTote.set(event.toteId, (crossingsByTote.get(event.toteId) ?? 0) + 1);
  }
  const entries = [...(view === 'location' ? totalsByLocation : crossingsByTote)]
    .sort(([first, a], [second, b]) => b - a || first.localeCompare(second))
    .slice(0, presentationLimit);
  const isLocation = view === 'location';
  const total = isLocation ? totes.length : [...crossingsByTote.values()].reduce((sum, value) => sum + value, 0);
  const unit = isLocation ? 'totes' : 'crossings';

  return (
    <section className="warehouse-panel warehouse-card space-y-4" aria-labelledby="inventory-activity-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gold-tint text-gold-ink">
            <BarChart3 className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h2 id="inventory-activity-title" className="warehouse-section-title">Inventory activity</h2>
            <p className="text-caption text-slate-600">
              {isLocation ? 'Current locations of matching totes' : 'Recent accepted crossings for matching totes'}
            </p>
          </div>
        </div>
        <div role="group" aria-label="Inventory chart view" className="warehouse-toggle-group inline-flex flex-wrap text-caption">
          <button className="warehouse-toggle-option" type="button" aria-pressed={isLocation} onClick={() => setView('location')}>By location</button>
          <button className="warehouse-toggle-option" type="button" aria-pressed={!isLocation} onClick={() => setView('crossings')}>Recent crossings</button>
        </div>
      </div>
      {entries.length ? (
        <figure className="rounded-xl border border-outline bg-inset/60 p-3 sm:p-4">
          <figcaption className="mb-3 text-caption font-semibold text-slate-600 tabular-nums">
            {total.toLocaleString()} {total === 1 ? (isLocation ? 'tote' : 'crossing') : unit}
            {crossingsByTote.size > presentationLimit && !isLocation ? ` · Top ${presentationLimit} totes shown` : ''}
          </figcaption>
          <ul className="space-y-2">
            {entries.map(([label, count]) => {
              const tote = isLocation ? undefined : toteById.get(label);
              const row = (
                <>
                  <span className="min-w-0 wrap-anywhere font-medium text-ink">{label}</span>
                  <span className="flex h-2.5 overflow-hidden rounded-full bg-selected" aria-hidden="true">
                    <span
                      className={`h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none ${isLocation ? 'bg-accent' : 'bg-gold-ink'}`}
                      style={{ width: `${100 * count / total}%` }}
                    />
                  </span>
                  <span className="text-right font-semibold tabular-nums text-ink">{count.toLocaleString()}</span>
                </>
              );
              const rowClass = 'grid w-full grid-cols-[minmax(5rem,1fr)_minmax(2rem,2fr)_auto] items-center gap-3 rounded-lg px-2 py-1 text-left text-xs';
              return (
                <li key={label}>
                  {tote ? (
                    <button type="button" className={`${rowClass} hover:bg-white`} onClick={() => onInspectTote(tote)} aria-label={`Inspect ${label}, ${count} accepted crossings`}>
                      {row}
                    </button>
                  ) : (
                    <div className={rowClass}>{row}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </figure>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-7 text-center text-xs text-slate-600">
          {isLocation ? 'No totes match this search.' : 'No recent accepted crossings for matching totes.'}
        </p>
      )}
    </section>
  );
}
