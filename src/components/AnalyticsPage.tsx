import React, { useMemo, useState } from 'react';
import { Activity, CheckCircle2, Gauge, ShieldCheck, Zap } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';
import type { NavSection } from './DashboardPage.tsx';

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

  const totalPreds = filteredPreds.length;
  const verifiedCount = filteredPreds.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length;
  const rejectedCount = filteredPreds.filter((p) => p.predictedClass === 'STATIONARY_STRAY').length;
  const uncertainCount = filteredPreds.filter((p) => p.predictedClass === 'UNCERTAIN').length;

  const verifiedPct = totalPreds > 0 ? Number(((verifiedCount / totalPreds) * 100).toFixed(1)) : 0;
  const rejectedPct = totalPreds > 0 ? Number(((rejectedCount / totalPreds) * 100).toFixed(1)) : 0;
  const uncertainPct = totalPreds > 0 ? Number(Math.max(0, 100 - verifiedPct - rejectedPct).toFixed(1)) : 0;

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
          verifiedCrossings: slice.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length,
          rejectedStrays: slice.filter((p) => p.predictedClass === 'STATIONARY_STRAY').length,
          uncertainEvents: slice.filter((p) => p.predictedClass === 'UNCERTAIN').length,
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

  const rawRfidCmp = analytics.methodComparison.find((m) => m.method === 'RAW_RFID');
  const aiCmp = analytics.methodComparison.find((m) => m.method === 'AI_GBDT_FUSION');
  const falseReadReduction =
    rawRfidCmp && aiCmp && rawRfidCmp.falsePositives > 0
      ? Math.max(0, Math.min(100, ((rawRfidCmp.falsePositives - aiCmp.falsePositives) / rawRfidCmp.falsePositives) * 100))
      : analytics.crossingPrecision * 100;

  const meanConfPct =
    totalPreds > 0
      ? ((filteredPreds.reduce((s, p) => s + p.calibratedConfidence, 0) / totalPreds) * 100).toFixed(1)
      : '—';
  const meanRelPct =
    totalPreds > 0
      ? ((filteredPreds.reduce((s, p) => s + p.reliability.overallScore, 0) / totalPreds) * 100).toFixed(1)
      : '—';

  const avgProcMs =
    totalPreds > 0
      ? filteredPreds.reduce((s, p) => s + p.endToEndLatencyMs, 0) / totalPreds
      : null;

  // Dynamic confidence histogram for unlabeled live or general distribution inspection
  const confidenceHist = useMemo(() => {
    const buckets = [
      { label: '< 60%', min: 0, max: 0.6 },
      { label: '60–75%', min: 0.6, max: 0.75 },
      { label: '75–90%', min: 0.75, max: 0.9 },
      { label: '90–100%', min: 0.9, max: 1.01 },
    ];
    return buckets.map((b) => {
      const items = filteredPreds.filter((p) => p.calibratedConfidence >= b.min && p.calibratedConfidence < b.max);
      return {
        label: b.label,
        count: items.length,
        sharePct: totalPreds > 0 ? (items.length / totalPreds) * 100 : 0,
      };
    });
  }, [filteredPreds, totalPreds]);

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
    <div className="space-y-5">
      {/* Top Right Timeframe Control */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600">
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
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono bg-white"
              />
              <span className="text-slate-400">to</span>
              <input
                type="datetime-local"
                aria-label="Analytics end time"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="border border-slate-300 rounded-lg px-2 py-1 text-xs font-mono bg-white"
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
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2 text-xs text-slate-600">
          <div className="text-sm font-semibold text-slate-900">No Telemetry Data Available in Selected Scope (n = 0)</div>
          <p>
            KPIs, latency quantiles, and trend lines remain hidden until real gateway telemetry or simulation events are recorded in {snapshot.operatingMode} mode.
          </p>
        </div>
      ) : (
      <>

      {/* Row 1: Trend + 3-Class Result Donut + Key Insights */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Card 1: Movement Trend */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Movement Trend</h2>
            <div className="flex items-center gap-3 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1D6FE8]" />
                Verified
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500" />
                Rejected
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                Uncertain
              </span>
            </div>
          </div>

          {chartSeries.length > 0 ? (
            <div>
              <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-52 overflow-visible">
                <defs>
                  <linearGradient id="verifiedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1D6FE8" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#1D6FE8" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = padT + plotH * (1 - t);
                  return (
                    <g key={t}>
                      <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                      <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                        {Math.round(maxY * t)}
                      </text>
                    </g>
                  );
                })}

                {verifiedArea && <path d={verifiedArea} fill="url(#verifiedAreaGrad)" />}
                <path d={verifiedPath} fill="none" stroke="#1D6FE8" strokeWidth="2.5" strokeLinecap="round" />
                <path d={rejectedPath} fill="none" stroke="#ef4444" strokeWidth="2" strokeLinecap="round" />
                <path d={uncertainPath} fill="none" stroke="#d97706" strokeWidth="2" strokeDasharray="4 3" strokeLinecap="round" />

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
                        <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="#94a3b8" strokeDasharray="2 2" />
                      )}
                      {verifiedPts[i] && (
                        <circle
                          cx={verifiedPts[i].x}
                          cy={verifiedPts[i].y}
                          r={active ? 4.5 : 3}
                          fill="#1D6FE8"
                          stroke="#ffffff"
                          strokeWidth="1.2"
                        />
                      )}
                      {rejectedPts[i] && (
                        <circle
                          cx={rejectedPts[i].x}
                          cy={rejectedPts[i].y}
                          r={active ? 4 : 2.5}
                          fill="#ef4444"
                          stroke="#ffffff"
                          strokeWidth="1"
                        />
                      )}
                      {uncertainPts[i] && (
                        <circle
                          cx={uncertainPts[i].x}
                          cy={uncertainPts[i].y}
                          r={active ? 4 : 2.5}
                          fill="#d97706"
                          stroke="#ffffff"
                          strokeWidth="1"
                        />
                      )}
                      <rect x={x - 18} y={padT} width={36} height={plotH + 22} fill="transparent" />
                      <text x={x} y={height - 6} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
                        {pt.bucketLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
              <div className="mt-1 text-[11px] font-mono text-slate-600 text-right h-4">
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
        <div className="xl:col-span-3 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Event Result</h2>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">{totalPreds} total</span>
          </div>

          <div className="flex flex-col items-center justify-center my-4">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                <circle cx="70" cy="70" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="14" />
                {totalPreds > 0 && verifiedArc > 0 && (
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke="#16a34a"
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
                    stroke="#ef4444"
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
                    stroke="#d97706"
                    strokeWidth="14"
                    strokeDasharray={`${uncertainArc} ${circ}`}
                    strokeDashoffset={-(verifiedArc + rejectedArc)}
                    strokeLinecap="butt"
                  />
                )}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {totalPreds > 0 ? `${verifiedPct}%` : '—'}
                </div>
                <div className="text-xs font-medium text-slate-600">Verified</div>
              </div>
            </div>
          </div>

          <div className="space-y-2 text-xs pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                Verified ({verifiedCount})
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {totalPreds > 0 ? `${verifiedPct}%` : '0%'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
                Rejected ({rejectedCount})
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {totalPreds > 0 ? `${rejectedPct}%` : '0%'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                Uncertain ({uncertainCount})
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {totalPreds > 0 ? `${uncertainPct}%` : '0%'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Key Insights */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Key Insights</h2>

          <div className="divide-y divide-slate-100 text-xs flex-1 flex flex-col justify-around">
            <div className="py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="w-4 h-4" />
                </span>
                {analytics.sampleCount > 0 ? 'Portal Accuracy' : 'Mean AI Confidence'}
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {analytics.sampleCount > 0
                  ? `${(analytics.crossingPrecision * 100).toFixed(1)}%`
                  : meanConfPct === '—'
                    ? '—'
                    : `${meanConfPct}%`}
              </span>
            </div>

            <div className="py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                  <Zap className="w-4 h-4" />
                </span>
                Avg. Processing Time
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {fmtLatency(avgProcMs)}
              </span>
            </div>

            <div className="py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-blue-50 text-[#1D6FE8] flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                {analytics.sampleCount > 0 ? 'False Read Reduction' : 'Sensor Reliability'}
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {analytics.sampleCount > 0
                  ? `${falseReadReduction.toFixed(1)}%`
                  : meanRelPct === '—'
                    ? '—'
                    : `${meanRelPct}%`}
              </span>
            </div>

            <div className="py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center">
                  <Gauge className="w-4 h-4" />
                </span>
                {analytics.sampleCount > 0 ? 'Movement Detection' : 'Uncertain / Review'}
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {analytics.sampleCount > 0
                  ? `${(analytics.crossingRecall * 100).toFixed(0)}%`
                  : `${uncertainCount} / ${totalPreds}`}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Latency & Confidence Visuals + Antenna Read Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Latency & Confidence Distribution */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Processing Latency Breakdown</h2>
              <span className="text-[11px] font-mono text-slate-500">Measured AI &amp; End-to-End</span>
            </div>
            <div className="space-y-2 text-xs">
              {[
                { label: 'AI Fusion p50 (Median)', value: analytics.latencyMs.p50, color: 'bg-[#1D6FE8]' },
                { label: 'AI Fusion p95', value: analytics.latencyMs.p95, color: 'bg-sky-500' },
                { label: 'AI Fusion p99', value: analytics.latencyMs.p99, color: 'bg-indigo-500' },
                { label: 'End-to-End Avg (Incl. Gateway)', value: analytics.latencyMs.endToEndAvg, color: 'bg-emerald-600' },
              ].map((row) => (
                <div key={row.label} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-700">{row.label}</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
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

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {analytics.sampleCount > 0 ? 'Confidence Calibration Bins' : 'Calibrated Confidence Distribution'}
              </h3>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {analytics.sampleCount > 0
                  ? `ECE ${(analytics.expectedCalibrationError * 100).toFixed(2)}%`
                  : `${totalPreds} unlabelled events`}
              </span>
            </div>

            {analytics.sampleCount > 0 ? (
              <div className="space-y-2.5 text-xs">
                {analytics.calibrationBins.map((bin) => (
                  <div key={bin.binLabel} className="space-y-1">
                    <div className="flex items-center justify-between font-mono tabular-nums text-[11px]">
                      <span className="text-slate-700">{bin.binLabel} (n={bin.count})</span>
                      <span className="text-slate-900">
                        Pred {(bin.meanPredictedConf * 100).toFixed(0)}% · Emp {(bin.empiricalAccuracy * 100).toFixed(0)}%
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-[#1D6FE8]"
                          style={{ width: `${bin.meanPredictedConf * 100}%` }}
                        />
                      </div>
                      <div className="h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600"
                          style={{ width: `${bin.empiricalAccuracy * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-3 pt-1">
                {confidenceHist.map((b) => (
                  <div key={b.label} className="flex flex-col items-center gap-1.5">
                    <div className="w-full h-24 bg-slate-100 rounded-md flex items-end p-1 overflow-hidden">
                      <div
                        className="w-full bg-[#1D6FE8] rounded-sm transition-all duration-300"
                        style={{ height: `${b.sharePct}%` }}
                      />
                    </div>
                    <div className="text-[11px] font-mono tabular-nums font-semibold text-slate-900">
                      {b.count}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">{b.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Antenna Activity & RSSI Visuals */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Portal Antenna Read Breakdown</h2>
              <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                UHF Gate Coverage · Moving vs Stationary Stray Reads
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#1D6FE8]" />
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
                      <span className="font-mono font-semibold text-[#1D6FE8]">{ant.antennaId}</span> · {ant.label}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-700">
                      {total} reads · {ant.avgRssiDbm !== null ? `${ant.avgRssiDbm} dBm` : '—'}
                    </span>
                  </div>
                  <div className="h-3 w-full rounded bg-slate-100 overflow-hidden flex">
                    {ant.movingReads > 0 && (
                      <div
                        className="h-full bg-[#1D6FE8] transition-all duration-300"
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
                  <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
                    <span>Moving: {ant.movingReads}</span>
                    <span>Stationary Stray: {ant.stationaryStrayReads}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Method Comparison Visual Bars + Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#1D6FE8]" />
            <h2 className="text-sm font-semibold text-slate-900">AI Sensor Fusion vs Baseline Benchmarks</h2>
          </div>
          <span className="text-xs font-mono text-slate-500">
            {analytics.sampleCount > 0
              ? `${analytics.sampleCount} labeled samples · Model ${snapshot.modelVersion}`
              : `${totalPreds} live events in range · Unlabeled stream · Model ${snapshot.modelVersion}`}
          </span>
        </div>

        {analytics.sampleCount > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
            {analytics.methodComparison.map((row) => (
              <div
                key={row.method}
                className={`p-3.5 rounded-lg border space-y-2 text-xs ${
                  row.method === 'AI_GBDT_FUSION'
                    ? 'border-blue-200 bg-blue-50/40'
                    : 'border-slate-200 bg-slate-50/40'
                }`}
              >
                <div className="font-semibold text-slate-900 truncate">{row.label}</div>
                <div className="space-y-1.5 text-[11px] font-mono tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Precision</span>
                    <span className="font-semibold text-slate-900">{(row.precision * 100).toFixed(1)}%</span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-[#1D6FE8]" style={{ width: `${row.precision * 100}%` }} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Recall</span>
                    <span className="font-semibold text-slate-900">{(row.recall * 100).toFixed(1)}%</span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-emerald-600" style={{ width: `${row.recall * 100}%` }} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">F1 Score</span>
                    <span className="font-semibold text-slate-900">{(row.f1Score * 100).toFixed(1)}%</span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-slate-800" style={{ width: `${row.f1Score * 100}%` }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                <th className="py-2 pr-4">Method</th>
                <th className="py-2 pr-4 text-right">Precision</th>
                <th className="py-2 pr-4 text-right">Recall</th>
                <th className="py-2 pr-4 text-right">F1 Score</th>
                <th className="py-2 text-right">False Positives</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {analytics.methodComparison.map((row) => (
                <tr key={row.method} className={row.method === 'AI_GBDT_FUSION' ? 'bg-blue-50/40 font-medium' : ''}>
                  <td className="py-2.5 pr-4 text-slate-900">{row.label}</td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                    {analytics.sampleCount > 0 ? `${(row.precision * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                    {analytics.sampleCount > 0 ? `${(row.recall * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                    {analytics.sampleCount > 0 ? `${(row.f1Score * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {analytics.sampleCount > 0 ? row.falsePositives : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}
    </div>
  );
};
