import { useState } from 'react';
import { ArrowUpRight, BarChart3, ChartNoAxesCombined, History, MapPin, PackageCheck } from 'lucide-react';
import type { FusionPrediction, InventoryChangeBucket, ToteRecord } from '../types/telemetry.ts';
import { buildRecentDecisionActivity } from '../lib/fusionMetrics.ts';
import { InventoryChangesChart } from './InventoryChangesChart.tsx';
import { InventoryCrossingTimeline } from './InventoryCrossingTimeline.tsx';

const presentationLimit = 6;
const locationColors = ['var(--color-accent)', 'var(--color-chart-accepted)', 'var(--color-accent-light)', 'var(--color-chart-review)'];
const crossingColor = 'var(--color-chart-accepted)';
const numberFormat = new Intl.NumberFormat();
const percentFormat = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

export function InventoryActivityChart({
  totes,
  predictions,
  inventoryChanges = [],
  locationLabel,
  toteLabel,
  onInspectTote,
}: {
  totes: readonly ToteRecord[];
  predictions: readonly FusionPrediction[];
  inventoryChanges?: readonly InventoryChangeBucket[];
  locationLabel: (tote: ToteRecord) => string;
  toteLabel: (tote: ToteRecord) => string;
  onInspectTote: (tote: ToteRecord) => void;
}) {
  const [view, setView] = useState<'location' | 'crossings' | 'timeline' | 'stock'>('location');
  const totalsByLocation = new Map<string, number>();
  for (const tote of totes) {
    const location = locationLabel(tote);
    totalsByLocation.set(location, (totalsByLocation.get(location) ?? 0) + 1);
  }
  const toteById = new Map(totes.map((tote) => [tote.toteId, tote]));
  const packageOwner = new Map(totes.flatMap((tote) => (tote.packages ?? [])
    .map(({ epc }) => [epc.toUpperCase(), tote.toteId] as const)));
  const matchingEvents: FusionPrediction[] = [];
  const crossingsByTote = new Map<string, number>();
  for (const event of predictions) {
    const toteId = toteById.has(event.toteId) ? event.toteId : packageOwner.get(event.epc.toUpperCase());
    if (!toteId) continue;
    matchingEvents.push(event);
    if (event.disposition === 'ACCEPTED') crossingsByTote.set(toteId, (crossingsByTote.get(toteId) ?? 0) + 1);
  }
  const isLocation = view === 'location';
  const sortedEntries = [...(isLocation ? totalsByLocation : crossingsByTote)]
    .sort(([first, a], [second, b]) => b - a || first.localeCompare(second));
  const entries = isLocation ? sortedEntries : sortedEntries.slice(0, presentationLimit);
  const total = isLocation ? totes.length : [...crossingsByTote.values()].reduce((sum, value) => sum + value, 0);
  const displayedCount = entries.reduce((sum, [, count]) => sum + count, 0);
  const remainingCount = total - displayedCount;
  const locations = [...totalsByLocation.keys()].sort();
  const locationColor = (label: string) => locationColors[locations.indexOf(label) % locationColors.length] ?? locationColors[0];
  let ringOffset = 0;
  const locationSegments = isLocation ? entries.map(([label, count]) => {
    const start = ringOffset;
    ringOffset += count;
    return `${locationColor(label)} ${100 * start / total}% ${100 * ringOffset / total}%`;
  }) : [];
  const ringBackground = locationSegments.length === 1
    ? locationColor(entries[0][0])
    : `conic-gradient(${locationSegments.join(', ')})`;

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
              {isLocation ? 'Current locations of matching totes' : view === 'stock' ? 'Recorded additions and location changes' : 'Recent accepted crossings for matching totes'}
            </p>
          </div>
        </div>
        <div role="group" aria-label="Inventory chart view" className="warehouse-toggle-group inline-flex flex-wrap text-caption">
          <button className="warehouse-toggle-option inline-flex items-center gap-1.5" type="button" aria-pressed={isLocation} onClick={() => setView('location')}>
            <MapPin className="size-3.5" aria-hidden="true" /> By location
          </button>
          <button className="warehouse-toggle-option inline-flex items-center gap-1.5" type="button" aria-pressed={view === 'stock'} onClick={() => setView('stock')}>
            <History className="size-3.5" aria-hidden="true" /> Stock changes
          </button>
          <button className="warehouse-toggle-option inline-flex items-center gap-1.5" type="button" data-tone="green" aria-pressed={view === 'crossings'} onClick={() => setView('crossings')}>
            <PackageCheck className="size-3.5" aria-hidden="true" /> Crossings by tote
          </button>
          <button className="warehouse-toggle-option inline-flex items-center gap-1.5" type="button" data-tone="green" aria-pressed={view === 'timeline'} onClick={() => setView('timeline')}>
            <ChartNoAxesCombined className="size-3.5" aria-hidden="true" /> Crossing timeline
          </button>
        </div>
      </div>
      {view === 'stock' ? (
        <InventoryChangesChart buckets={inventoryChanges} matchingToteIds={new Set(toteById.keys())} />
      ) : view === 'timeline' ? (
        <InventoryCrossingTimeline activity={buildRecentDecisionActivity(matchingEvents)} />
      ) : entries.length ? (
        <figure className="grid overflow-hidden rounded-2xl border border-outline bg-white md:grid-cols-[minmax(11rem,0.55fr)_minmax(0,1.65fr)]">
          <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-outline bg-linear-to-br from-selected/75 to-canvas px-5 py-4 md:flex-col md:justify-center md:border-r md:border-b-0 md:text-center">
            <div
              className={`relative grid size-20 shrink-0 place-items-center rounded-full ${isLocation ? '' : 'border border-outline bg-white'}`}
              style={isLocation ? { background: ringBackground } : undefined}
            >
              {isLocation && <span className="absolute inset-2 rounded-full bg-white" aria-hidden="true" />}
              <span className="relative text-xl font-bold text-ink tabular-nums">{numberFormat.format(total)}</span>
            </div>
            <div>
              <p className="text-xs font-semibold text-ink">{isLocation ? 'Matching totes' : 'Recent accepted crossings'}</p>
              <p className="mt-1 text-caption text-slate-600">
                {isLocation
                  ? `${totalsByLocation.size} ${totalsByLocation.size === 1 ? 'location' : 'locations'}`
                  : `${crossingsByTote.size} ${crossingsByTote.size === 1 ? 'tote' : 'totes'} with crossings`}
              </p>
            </div>
          </figcaption>
          <div className="min-w-0 px-4 py-4 sm:px-5">
            <div className="mb-1 flex justify-between border-b border-outline px-2 pb-2 text-caption font-semibold text-slate-600">
              <span>{isLocation ? 'Location' : 'Tote'}</span>
              <span className="inline-flex items-center gap-3">
                <span>{isLocation ? 'Totes' : 'Crossings'}</span>
                <span className="w-12 text-right">Share</span>
              </span>
            </div>
            <ul className="divide-y divide-outline">
              {entries.map(([label, count]) => {
                const tote = isLocation ? undefined : toteById.get(label);
                const rowLabel = tote ? toteLabel(tote) : label;
                const color = isLocation ? locationColor(label) : crossingColor;
                const share = count / total;
                const row = (
                  <>
                    <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 font-semibold text-ink">
                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                      <span className="min-w-0 wrap-anywhere">{rowLabel}</span>
                      {tote && <ArrowUpRight className="hidden size-3 shrink-0 text-slate-500 sm:block" aria-hidden="true" />}
                    </span>
                    <span className="row-start-2 col-span-2 flex h-2.5 overflow-hidden rounded-full bg-inset sm:row-start-1 sm:col-span-1 sm:col-start-2" aria-hidden="true">
                      <span
                        className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                        style={{ width: `${100 * share}%`, backgroundColor: color }}
                      />
                    </span>
                    <span className="col-start-2 row-start-1 inline-flex items-center gap-3 whitespace-nowrap text-right tabular-nums sm:col-start-3">
                      <span className="font-semibold text-ink">{numberFormat.format(count)}</span>
                      <span className="w-12 text-slate-600">{percentFormat.format(share)}</span>
                    </span>
                  </>
                );
                const rowClass = 'grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-2.5 text-left text-xs sm:grid-cols-[minmax(5rem,1fr)_minmax(2rem,1.5fr)_auto]';
                return (
                  <li key={label}>
                    {tote ? (
                      <button type="button" className={`${rowClass} hover:bg-canvas focus-visible:bg-canvas`} onClick={() => onInspectTote(tote)} aria-label={`Inspect ${rowLabel}, ${numberFormat.format(count)} accepted crossings, ${percentFormat.format(share)} of total`}>
                        {row}
                      </button>
                    ) : (
                      <div className={rowClass}>{row}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {remainingCount > 0 && (
              <div className="flex items-center justify-between border-t border-outline px-2 py-2.5 text-caption text-slate-600">
                <span>Other totes</span>
                <span className="inline-flex items-center gap-3 text-right tabular-nums">
                  <strong className="text-ink">{numberFormat.format(remainingCount)}</strong>
                  <span className="w-12">{percentFormat.format(remainingCount / total)}</span>
                </span>
              </div>
            )}
          </div>
        </figure>
      ) : (
        <p className="rounded-xl border border-dashed border-outline px-4 py-7 text-center text-xs text-slate-600">
          {isLocation ? 'No totes match this search.' : 'No recent accepted crossings for matching totes.'}
        </p>
      )}
    </section>
  );
}
