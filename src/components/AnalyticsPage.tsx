import React, { useMemo, useState } from 'react';
import { CheckCircle2, Gauge, ShieldCheck, Zap } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';
import type { NavSection } from './DashboardPage.tsx';
import { ConfidenceAccuracyCard } from './ConfidenceAccuracyCard.tsx';
import { EventActivityChart } from './EventActivityChart.tsx';
import { buildRecentDecisionActivity, formatPercent, percentage, summarizeFusionDecisions } from '../lib/fusionMetrics.ts';

type AnalyticsRange = 'LAST_15M' | 'LAST_1H' | '7D' | 'ALL' | 'CUSTOM';

function fmtLatency(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return 'N/A';
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  return `${Math.round(ms)} ms`;
}

export const AnalyticsPage: React.FC<{
  snapshot: DashboardSnapshot;
  onNavigate?: (section: NavSection) => void;
}> = ({ snapshot, onNavigate }) => {
  const [range, setRange] = useState<AnalyticsRange>('7D');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const { predictions, antennaDistribution } = snapshot;
  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const snapshotTime = Date.parse(snapshot.generatedAt);

  const inRange = (tsIso: string) => {
    const ms = Date.parse(tsIso);
    if (!Number.isFinite(ms)) return false;
    if (range === 'LAST_15M') return ms <= snapshotTime && snapshotTime - ms <= 15 * 60 * 1000;
    if (range === 'LAST_1H') return ms <= snapshotTime && snapshotTime - ms <= 60 * 60 * 1000;
    if (range === '7D') return ms <= snapshotTime && snapshotTime - ms <= 7 * 24 * 60 * 60 * 1000;
    if (range === 'CUSTOM') {
      const fMs = customFrom ? Date.parse(customFrom) : NaN;
      const tMs = customTo ? Date.parse(customTo) : NaN;
      if (Number.isFinite(fMs) && ms < fMs) return false;
      if (Number.isFinite(tMs) && ms > tMs) return false;
    }
    return true;
  };

  const filteredPreds = useMemo(
    () => predictions.filter((p) => inRange(p.timestamp)),
    [predictions, snapshotTime, range, customFrom, customTo]
  );

  const summary = summarizeFusionDecisions(filteredPreds);
  const { total: totalPreds, accepted: verifiedCount, rejected: rejectedCount, review: uncertainCount } = summary;
  const verifiedPct = percentage(verifiedCount, totalPreds) ?? 0;
  const rejectedPct = percentage(rejectedCount, totalPreds) ?? 0;
  const uncertainPct = percentage(uncertainCount, totalPreds) ?? 0;

  const activity = useMemo(() => buildRecentDecisionActivity(filteredPreds), [filteredPreds]);

  const labeled = filteredPreds.filter((p) => p.groundTruthLabel !== 'UNKNOWN' && p.predictionBasis === 'TRAINED_GBDT');
  const labeledCrossings = labeled.filter((p) => p.groundTruthLabel === 'CROSSING');
  const labeledAccepted = labeled.filter((p) => p.disposition === 'ACCEPTED');
  const correctCrossings = labeledAccepted.filter((p) => p.groundTruthLabel === 'CROSSING').length;
  const rawFalseAccepts = labeled.filter((p) => p.groundTruthLabel === 'STATIONARY' && p.rawRfidBaselineDecision === 'CROSSING').length;
  const modelFalseAccepts = labeledAccepted.length - correctCrossings;
  const precisionPct = percentage(correctCrossings, labeledAccepted.length);
  const recallPct = percentage(correctCrossings, labeledCrossings.length);
  const falseReadReduction = percentage(rawFalseAccepts - modelFalseAccepts, rawFalseAccepts);
  const avgProcMs = summary.meanLatencyMs;

  // 3-segment donut geometry
  const radius = 54;
  const circ = 2 * Math.PI * radius;
  const verifiedArc = (verifiedPct / 100) * circ;
  const rejectedArc = (rejectedPct / 100) * circ;
  const uncertainArc = (uncertainPct / 100) * circ;

  const inferenceTimes = filteredPreds.map((event) => event.inferenceLatencyMs).filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (q: number) => inferenceTimes[Math.min(inferenceTimes.length - 1, Math.floor(inferenceTimes.length * q))] ?? null;
  const latencyRows = [
    { label: 'Typical decision time', value: percentile(0.5), color: 'bg-accent' },
    { label: 'Decision time (95th percentile)', value: percentile(0.95), color: 'bg-accent-light ring-1 ring-inset ring-accent/60' },
    { label: 'Decision time (99th percentile)', value: percentile(0.99), color: 'bg-gold ring-1 ring-inset ring-gold-ink/65' },
    { label: 'Average total time', value: avgProcMs, color: 'bg-action' },
  ];
  const maxLatencyScale = Math.max(...latencyRows.map(({ value }) => value ?? 0)) || 1;
  const maxAntTotal = Math.max(
    1,
    ...antennaDistribution.map((a) => a.movingReads + a.stationaryStrayReads)
  );

  return (
    <div className="warehouse-stack">
      <div className="warehouse-toolbar justify-between">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="warehouse-metric-label tabular-nums">
            {totalPreds.toLocaleString()} {totalPreds === 1 ? 'decision' : 'decisions'}
          </span>
          <span className="text-caption text-slate-600 tabular-nums">
            {isLive ? 'Live readings' : 'Demo readings'} · Recent events · Updated{' '}
            {new Date(snapshot.generatedAt).toLocaleTimeString('en-US', { hour12: false })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {range === 'CUSTOM' && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <input
                type="datetime-local"
                aria-label="Analytics start time"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="warehouse-field"
              />
              <span className="text-slate-600">to</span>
              <input
                type="datetime-local"
                aria-label="Analytics end time"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="warehouse-field"
              />
            </div>
          )}
          <select
            aria-label="Analytics timeframe"
            value={range}
            onChange={(e) => setRange(e.target.value as AnalyticsRange)}
            className="warehouse-field"
          >
            <option value="LAST_15M">Last 15 minutes</option>
            <option value="LAST_1H">Last hour</option>
            <option value="7D">Last 7 days</option>
            <option value="ALL">All recent events</option>
            <option value="CUSTOM">Custom range</option>
          </select>
        </div>
      </div>

      {totalPreds === 0 ? (
        <section className="warehouse-panel px-5 py-10 text-center sm:py-14">
          <h2 className="warehouse-subsection-title">No decisions in this time range</h2>
          <p className="mt-2 text-xs text-slate-600">Choose a different time range or check back after new readings arrive.</p>
        </section>
      ) : (
      <>

      {/* Row 1: Trend + 3-Class Result Donut + Key Insights */}
      <div className="warehouse-grid grid grid-cols-1 xl:grid-cols-12 items-stretch">
        <div className="xl:col-span-7 min-w-0 flex flex-col">
          <EventActivityChart activity={activity} title="Decision trend" subtitle="Recent decisions grouped by time" emptyMessage="No activity in this time range." />
        </div>

        {/* Card 2: 3-Class Event Result Donut */}
        <div className="xl:col-span-5 min-w-0 warehouse-panel warehouse-card flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <h2 className="warehouse-section-title">Decision distribution</h2>
            <span className="text-caption text-slate-500 tabular-nums">{totalPreds} total</span>
          </div>

          <div className="flex flex-col items-center justify-center my-4">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--color-outline)" strokeWidth="14" />
                {totalPreds > 0 && verifiedArc > 0 && (
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke="var(--color-emerald-600)"
                    strokeWidth="14"
                    strokeDasharray={`${verifiedArc} ${circ}`}
                    strokeDashoffset={0}
                    strokeLinecap="butt"
                  />
                )}
                {totalPreds > 0 && rejectedArc > 0 && (
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke="var(--color-red-500)"
                    strokeWidth="14"
                    strokeDasharray={`${rejectedArc} ${circ}`}
                    strokeDashoffset={-verifiedArc}
                    strokeLinecap="butt"
                  />
                )}
                {totalPreds > 0 && uncertainArc > 0 && (
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke="var(--color-toggle-review)"
                    strokeWidth="14"
                    strokeDasharray={`${uncertainArc} ${circ}`}
                    strokeDashoffset={-(verifiedArc + rejectedArc)}
                    strokeLinecap="butt"
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <div className="warehouse-metric">
                  {formatPercent(totalPreds > 0 ? verifiedPct : null)}
                </div>
                <div className="text-xs font-medium text-slate-600">Accepted</div>
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                Accepted ({verifiedCount})
              </span>
              <span className="font-bold text-slate-900 tabular-nums">
                {formatPercent(totalPreds > 0 ? verifiedPct : null)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                Rejected ({rejectedCount})
              </span>
              <span className="font-bold text-slate-900 tabular-nums">
                {formatPercent(totalPreds > 0 ? rejectedPct : null)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-toggle-review" />
                Review required ({uncertainCount})
              </span>
              <span className="font-bold text-slate-900 tabular-nums">
                {formatPercent(totalPreds > 0 ? uncertainPct : null)}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Key Insights */}
        <div className="xl:col-span-12 warehouse-panel warehouse-card space-y-4">
          <div>
            <h2 className="warehouse-section-title">Performance summary</h2>
            {labeled.length > 0 && (
              <p className="mt-1 text-caption text-slate-600">
                {labeled.length.toLocaleString()} {isLive ? 'labeled live' : 'simulator-labeled'} decisions
              </p>
            )}
          </div>

          <div className="warehouse-grid grid sm:grid-cols-2 xl:grid-cols-4 text-xs">
            <div className="flex flex-col items-start gap-2 rounded-xl bg-inset px-4 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                {labeled.length > 0 ? 'Crossing precision' : 'Average confidence'}
              </span>
              <span className="text-base font-semibold text-ink tabular-nums">
                {formatPercent(labeled.length > 0 ? precisionPct : summary.meanModelConfidencePct)}
              </span>
            </div>

            <div className="flex flex-col items-start gap-2 rounded-xl bg-inset px-4 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-gold-tint text-gold-ink flex items-center justify-center">
                  <Zap className="w-4 h-4" />
                </span>
                Average response time
              </span>
              <span className="text-base font-semibold text-ink tabular-nums">
                {fmtLatency(avgProcMs)}
              </span>
            </div>

            <div className="flex flex-col items-start gap-2 rounded-xl bg-inset px-4 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-accent-tint text-accent flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                {labeled.length > 0 ? 'Fewer false crossings' : 'Average sensor reliability'}
              </span>
              <span className="text-base font-semibold text-ink tabular-nums">
                {formatPercent(labeled.length > 0 ? falseReadReduction : summary.meanReliabilityPct)}
              </span>
            </div>

            <div className="flex flex-col items-start gap-2 rounded-xl bg-inset px-4 py-3.5">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center">
                  <Gauge className="w-4 h-4" />
                </span>
                {labeled.length > 0 ? 'Crossing recall' : 'Review required'}
              </span>
              <span className="text-base font-semibold text-ink tabular-nums">
                {labeled.length > 0 ? formatPercent(recallPct) : uncertainCount + ' / ' + totalPreds}
              </span>
            </div>
          </div>
        </div>
      </div>

      <ConfidenceAccuracyCard events={filteredPreds} exceptions={snapshot.exceptions} isLive={isLive} />

      {/* Response times and antenna readings */}
      <div className="warehouse-grid grid grid-cols-1 xl:grid-cols-12 items-stretch">
        {/* Response times */}
        <div className="xl:col-span-6 min-w-0 warehouse-panel warehouse-card space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="warehouse-section-title">Response times</h2>
            </div>
            <div className="space-y-2 text-xs">
              {latencyRows.map((row) => (
                <div key={row.label} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700">{row.label}</span>
                    <span className="tabular-nums font-semibold text-slate-900">
                      {fmtLatency(row.value)}
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full ${row.color} transition-all duration-300`}
                      style={{
                        width: row.value !== null && Number.isFinite(row.value) ? `${Math.max(0, (row.value / maxLatencyScale) * 100)}%` : '0%',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

        </div>

        {/* Antenna Activity & RSSI Visuals */}
        <div className="xl:col-span-6 min-w-0 warehouse-panel warehouse-card flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="warehouse-section-title">Reads by antenna</h2>
              <p className="text-caption text-slate-500 mt-0.5">
                Latest antenna snapshot · Moving and stationary reads
              </p>
            </div>
            <div className="flex items-center gap-3 text-caption text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-accent" />
                Moving
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-red-400" />
                Stray
              </span>
            </div>
          </div>

          <div className="space-y-4 flex-1 flex flex-col justify-center">
            {antennaDistribution.map((ant) => {
              const total = ant.movingReads + ant.stationaryStrayReads;
              const movingW = (ant.movingReads / maxAntTotal) * 100;
              const strayW = (ant.stationaryStrayReads / maxAntTotal) * 100;
              return (
                <div key={ant.antennaId} className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800">
                      <span className="font-semibold text-accent">{ant.antennaId}</span> · {ant.label}
                    </span>
                    <span className="tabular-nums text-caption text-slate-700">
                      {total} reads · {ant.avgRssiDbm !== null ? `${ant.avgRssiDbm} dBm` : 'N/A'}
                    </span>
                  </div>
                  <div className="h-3 w-full rounded bg-slate-100 overflow-hidden flex">
                    {ant.movingReads > 0 && (
                      <div
                        className="h-full bg-accent transition-all duration-300"
                        style={{ width: `${movingW}%` }}
                      />
                    )}
                    {ant.stationaryStrayReads > 0 && (
                      <div
                        className="h-full bg-red-400 transition-all duration-300"
                        style={{ width: `${strayW}%` }}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between text-caption tabular-nums text-slate-500">
                    <span>Moving: {ant.movingReads}</span>
                    <span>Stationary: {ant.stationaryStrayReads}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      </>
      )}
    </div>
  );
};
