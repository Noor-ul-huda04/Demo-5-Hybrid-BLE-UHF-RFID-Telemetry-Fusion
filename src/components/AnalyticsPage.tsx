import React, { useMemo, useState } from 'react';
import { CheckCircle2, Gauge, ShieldCheck, Zap } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';
import type { NavSection } from './DashboardPage.tsx';
import { ConfidenceAccuracyCard } from './ConfidenceAccuracyCard.tsx';
import { formatPercent, percentage, summarizeFusionDecisions } from '../lib/fusionMetrics.ts';

type AnalyticsRange = 'LAST_15M' | 'LAST_1H' | '7D' | 'ALL' | 'CUSTOM';

function fmtLatency(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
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
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { analytics, predictions, liveGateway, antennaDistribution } = snapshot;
  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';

  const inRange = (tsIso: string) => {
    const ms = Date.parse(tsIso);
    if (!Number.isFinite(ms)) return true;
    const now = Date.now();
    if (range === 'LAST_15M') return now - ms <= 15 * 60 * 1000;
    if (range === 'LAST_1H') return now - ms <= 60 * 60 * 1000;
    if (range === '7D') return now - ms <= 7 * 24 * 60 * 60 * 1000;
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
    [predictions, range, customFrom, customTo]
  );

  const summary = summarizeFusionDecisions(filteredPreds);
  const { total: totalPreds, accepted: verifiedCount, rejected: rejectedCount, review: uncertainCount } = summary;
  const verifiedPct = percentage(verifiedCount, totalPreds) ?? 0;
  const rejectedPct = percentage(rejectedCount, totalPreds) ?? 0;
  const uncertainPct = percentage(uncertainCount, totalPreds) ?? 0;

  const chartSeries = useMemo(() => {
    const reversed = [...filteredPreds].reverse();
    if (reversed.length > 0) {
      const bucketSize = Math.max(1, Math.ceil(reversed.length / 8));
      const out: DashboardSnapshot['timelineSeries'] = [];
      for (let i = 0; i < reversed.length; i += bucketSize) {
        const slice = reversed.slice(i, i + bucketSize);
        const lastTs = slice[slice.length - 1]?.timestamp;
        const label = lastTs
          ? new Date(lastTs).toLocaleTimeString('en-US', { hour12: false, minute: '2-digit', second: '2-digit' })
          : `W${i}`;
        out.push({
          bucketLabel: label,
          timestampIso: lastTs,
          verifiedCrossings: slice.filter((p) => p.disposition === 'ACCEPTED').length,
          rejectedStrays: slice.filter((p) => p.disposition === 'REJECTED').length,
          uncertainEvents: slice.filter((p) => p.disposition === 'REVIEW_REQUIRED').length,
          rawRfidReads: slice.reduce((s, p) => s + p.features.readCount, 0),
        });
      }
      return out;
    }
    if (isLive && liveGateway.rfidHistory.batches.length > 0) {
      const histBatches = liveGateway.rfidHistory.batches
        .filter((b) => inRange(b.receivedAt))
        .slice(0, 12)
        .reverse();
      return histBatches.map((b) => ({
        bucketLabel: new Date(b.receivedAt).toLocaleTimeString('en-US', {
          hour12: false,
          minute: '2-digit',
          second: '2-digit',
        }),
        timestampIso: b.receivedAt,
        verifiedCrossings: 0,
        rejectedStrays: 0,
        uncertainEvents: 0,
        rawRfidReads: b.recordCount,
      }));
    }
    return [];
  }, [filteredPreds, isLive, liveGateway.rfidHistory.batches, range, customFrom, customTo]);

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

  // SVG Smooth Trend Path Geometry
  const width = 460;
  const height = 200;
  const padL = 34;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxY = Math.max(
    4,
    ...chartSeries.map((s) => Math.max(s.verifiedCrossings, s.rejectedStrays, s.uncertainEvents))
  );

  const getPoints = (values: number[]) =>
    values.map((v, i) => ({
      x: values.length <= 1 ? padL + plotW / 2 : padL + (i / (values.length - 1)) * plotW,
      y: padT + plotH - (v / maxY) * plotH,
    }));

  const buildSmoothPath = (pts: Array<{ x: number; y: number }>) => {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M ${padL} ${pts[0].y} L ${padL + plotW} ${pts[0].y}`;
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const cx = (pts[i].x + pts[i + 1].x) / 2;
      d += ` C ${cx} ${pts[i].y}, ${cx} ${pts[i + 1].y}, ${pts[i + 1].x} ${pts[i + 1].y}`;
    }
    return d;
  };

  const verifiedPts = getPoints(chartSeries.map((s) => s.verifiedCrossings));
  const rejectedPts = getPoints(chartSeries.map((s) => s.rejectedStrays));
  const uncertainPts = getPoints(chartSeries.map((s) => s.uncertainEvents));

  const verifiedPath = buildSmoothPath(verifiedPts);
  const rejectedPath = buildSmoothPath(rejectedPts);
  const uncertainPath = buildSmoothPath(uncertainPts);
  const verifiedArea =
    chartSeries.length > 1
      ? `${verifiedPath} L ${padL + plotW} ${padT + plotH} L ${padL} ${padT + plotH} Z`
      : '';

  // 3-segment donut geometry
  const radius = 54;
  const circ = 2 * Math.PI * radius;
  const verifiedArc = (verifiedPct / 100) * circ;
  const rejectedArc = (rejectedPct / 100) * circ;
  const uncertainArc = (uncertainPct / 100) * circ;

  const maxLatencyScale = Math.max(
    1,
    analytics.latencyMs.p50,
    analytics.latencyMs.p95,
    analytics.latencyMs.p99,
    analytics.latencyMs.endToEndAvg
  );
  const maxAntTotal = Math.max(
    1,
    ...antennaDistribution.map((a) => a.movingReads + a.stationaryStrayReads)
  );

  return (
    <div className="warehouse-stack">
      {/* Top Right Timeframe Control */}
      <div className="warehouse-panel warehouse-card flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span>
            Active Scope: n = {totalPreds} · Source: {snapshot.operatingMode} ·{' '}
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
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white"
              />
              <span className="text-slate-600">to</span>
              <input
                type="datetime-local"
                aria-label="Analytics end time"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs bg-white"
              />
            </div>
          )}
          <select
            aria-label="Analytics timeframe"
            value={range}
            onChange={(e) => setRange(e.target.value as AnalyticsRange)}
            className="text-xs font-medium border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-slate-800"
          >
            <option value="LAST_15M">Last 15 Mins</option>
            <option value="LAST_1H">Last 1 Hour</option>
            <option value="7D">Last 7 Days</option>
            <option value="ALL">All Recorded</option>
            <option value="CUSTOM">Custom Range</option>
          </select>
        </div>
      </div>

      {totalPreds === 0 ? (
        <div className="warehouse-panel p-8 text-center space-y-2 text-xs text-slate-600">
          <div className="text-sm font-semibold text-slate-900">No Telemetry Data Available in Selected Scope (n = 0)</div>
          <p>
            KPIs, latency quantiles, and trend lines remain hidden until real gateway telemetry or simulation events are recorded in {snapshot.operatingMode} mode.
          </p>
        </div>
      ) : (
      <>

      {/* Row 1: Trend + 3-Class Result Donut + Key Insights */}
      <div className="warehouse-grid grid grid-cols-1 xl:grid-cols-12 items-stretch">
        {/* Card 1: Movement Trend */}
        <div className="xl:col-span-7 min-w-0 warehouse-panel warehouse-card flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="warehouse-section-title">Decision trend</h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                Accepted
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                Rejected
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-toggle-review" />
                Review required
              </span>
            </div>
          </div>

          {chartSeries.length > 0 ? (
            <div>
              <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible">
                <defs>
                  <linearGradient id="verifiedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-emerald-600)" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="var(--color-emerald-600)" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = padT + plotH * (1 - t);
                  return (
                    <g key={t}>
                      <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--color-outline)" strokeWidth="1" />
                      <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-600 text-chart tabular-nums">
                        {Math.round(maxY * t)}
                      </text>
                    </g>
                  );
                })}

                {verifiedArea && <path d={verifiedArea} fill="url(#verifiedAreaGrad)" />}
                <path d={verifiedPath} fill="none" stroke="var(--color-emerald-600)" strokeWidth="2.5" strokeLinecap="round" />
                <path d={rejectedPath} fill="none" stroke="var(--color-red-500)" strokeWidth="2" strokeLinecap="round" />
                <path d={uncertainPath} fill="none" stroke="var(--color-toggle-review)" strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" />

                {chartSeries.map((pt, i) => {
                  const x =
                    chartSeries.length === 1
                      ? padL + plotW / 2
                      : padL + (i / (chartSeries.length - 1)) * plotW;
                  const active = hoverIdx === i;
                  return (
                    <g
                      key={`${pt.bucketLabel}-${i}`}
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                      className="cursor-pointer"
                    >
                      {active && (
                        <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="var(--color-control)" strokeDasharray="2 2" />
                      )}
                      {verifiedPts[i] && (
                        <circle
                          cx={verifiedPts[i].x}
                          cy={verifiedPts[i].y}
                          r={active ? 4.5 : 3}
                          fill="var(--color-emerald-600)"
                          stroke="#ffffff"
                          strokeWidth="1.2"
                        />
                      )}
                      {rejectedPts[i] && (
                        <circle
                          cx={rejectedPts[i].x}
                          cy={rejectedPts[i].y}
                          r={active ? 4 : 2.5}
                          fill="var(--color-red-500)"
                          stroke="#ffffff"
                          strokeWidth="1"
                        />
                      )}
                      {uncertainPts[i] && (
                        <circle
                          cx={uncertainPts[i].x}
                          cy={uncertainPts[i].y}
                          r={active ? 4 : 2.5}
                          fill="var(--color-toggle-review)"
                          stroke="#ffffff"
                          strokeWidth="1"
                        />
                      )}
                      <rect x={x - 18} y={padT} width={36} height={plotH + 22} fill="transparent" />
                      <text x={x} y={height - 6} textAnchor="middle" className="fill-slate-600 text-chart tabular-nums">
                        {pt.bucketLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <div className="mt-1 text-caption text-slate-600 text-right min-h-5 tabular-nums">
                {hoverIdx !== null && chartSeries[hoverIdx] ? (
                  <>
                    {chartSeries[hoverIdx].bucketLabel} · {chartSeries[hoverIdx].verifiedCrossings} verified ·{' '}
                    {chartSeries[hoverIdx].rejectedStrays} rejected · {chartSeries[hoverIdx].uncertainEvents} uncertain ·{' '}
                    {chartSeries[hoverIdx].rawRfidReads} reads
                  </>
                ) : (
                  <span>Hover chart points for per-bucket breakdown</span>
                )}
              </div>
            </div>
          ) : (
            <div className="h-52 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No trend buckets match the selected timeframe in active mode.
            </div>
          )}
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
          <h2 className="warehouse-section-title">Performance summary</h2>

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
                <span className="w-7 h-7 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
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

      <ConfidenceAccuracyCard events={filteredPreds} isLive={isLive} />

      {/* Response times and antenna readings */}
      <div className="warehouse-grid grid grid-cols-1 xl:grid-cols-12 items-stretch">
        {/* Response times */}
        <div className="xl:col-span-6 min-w-0 warehouse-panel warehouse-card space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="warehouse-section-title">Response times</h2>
            </div>
            <div className="space-y-2 text-xs">
              {[
                { label: 'Typical decision time', value: analytics.latencyMs.p50, color: 'bg-accent' },
                { label: 'Decision time (95th percentile)', value: analytics.latencyMs.p95, color: 'bg-sky-500' },
                { label: 'Decision time (99th percentile)', value: analytics.latencyMs.p99, color: 'bg-indigo-500' },
                { label: 'Average total time', value: analytics.latencyMs.endToEndAvg, color: 'bg-emerald-600' },
              ].map((row) => (
                <div key={row.label} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700">{row.label}</span>
                    <span className="tabular-nums font-semibold text-slate-900">
                      {totalPreds > 0 ? fmtLatency(row.value) : '—'}
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full ${row.color} transition-all duration-300`}
                      style={{
                        width: totalPreds > 0 ? `${Math.max(2, (row.value / maxLatencyScale) * 100)}%` : '0%',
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
                UHF Gate Coverage · Moving vs Stationary Stray Reads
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
                      {total} reads · {ant.avgRssiDbm !== null ? `${ant.avgRssiDbm} dBm` : '—'}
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
