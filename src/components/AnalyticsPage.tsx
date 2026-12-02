import React, { useMemo, useState } from 'react';
import { Activity, CheckCircle2, Gauge, ShieldCheck, Zap } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';

export const AnalyticsPage: React.FC<{
  snapshot: DashboardSnapshot;
}> = ({ snapshot }) => {
  const [range, setRange] = useState<'7D' | 'SESSION' | 'ALL'>('7D');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { analytics, timelineSeries, predictions } = snapshot;

  const totalPreds = predictions.length;
  const verifiedCount = predictions.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length;
  const rejectedCount = predictions.filter((p) => p.predictedClass === 'STATIONARY_STRAY').length;
  const denom = Math.max(1, verifiedCount + rejectedCount);
  const verifiedPct = totalPreds > 0 ? Number(((verifiedCount / denom) * 100).toFixed(1)) : 0;
  const rejectedPct = totalPreds > 0 ? Number((100 - verifiedPct).toFixed(1)) : 0;

  const chartSeries = useMemo(() => {
    if (range === 'SESSION') return timelineSeries.slice(-6);
    return timelineSeries;
  }, [timelineSeries, range]);

  const rawRfidCmp = analytics.methodComparison.find((m) => m.method === 'RAW_RFID');
  const aiCmp = analytics.methodComparison.find((m) => m.method === 'AI_GBDT_FUSION');
  const falseReadReduction =
    rawRfidCmp && aiCmp && rawRfidCmp.falsePositives > 0
      ? Math.max(0, Math.min(100, ((rawRfidCmp.falsePositives - aiCmp.falsePositives) / rawRfidCmp.falsePositives) * 100))
      : analytics.crossingPrecision * 100;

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
    10,
    ...chartSeries.map((s) => Math.max(s.verifiedCrossings, s.rejectedStrays, s.rawRfidReads))
  );

  const buildPolyline = (values: number[]) => {
    if (values.length === 0) return '';
    if (values.length === 1) {
      const y = padT + plotH - (values[0] / maxY) * plotH;
      return `M ${padL} ${y} L ${padL + plotW} ${y}`;
    }
    const pts = values.map((v, i) => ({
      x: padL + (i / (values.length - 1)) * plotW,
      y: padT + plotH - (v / maxY) * plotH,
    }));
    let d = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const cx = (pts[i].x + pts[i + 1].x) / 2;
      d += ` C ${cx} ${pts[i].y}, ${cx} ${pts[i + 1].y}, ${pts[i + 1].x} ${pts[i + 1].y}`;
    }
    return d;
  };

  const verifiedPath = buildPolyline(chartSeries.map((s) => s.verifiedCrossings));
  const rejectedPath = buildPolyline(chartSeries.map((s) => s.rejectedStrays));
  const verifiedArea =
    chartSeries.length > 1
      ? `${verifiedPath} L ${padL + plotW} ${padT + plotH} L ${padL} ${padT + plotH} Z`
      : '';

  // Donut Ring SVG math (r = 54, circumference = 2 * pi * 54)
  const radius = 54;
  const circ = 2 * Math.PI * radius;
  const verifiedStroke = (verifiedPct / 100) * circ;

  return (
    <div className="space-y-5">
      {/* Top Right Timeframe Control */}
      <div className="flex items-center justify-end">
        <select
          aria-label="Analytics timeframe"
          value={range}
          onChange={(e) => setRange(e.target.value as '7D' | 'SESSION' | 'ALL')}
          className="text-xs font-medium border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-slate-800"
        >
          <option value="7D">Last 7 Days</option>
          <option value="SESSION">Current Session</option>
          <option value="ALL">All Recorded</option>
        </select>
      </div>

      {/* 3-Column Analytics Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Card 1: Movement Trend */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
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
                <path d={rejectedPath} fill="none" stroke="#ef4444" strokeWidth="2.2" strokeLinecap="round" />

                {chartSeries.map((pt, i) => {
                  const x =
                    chartSeries.length === 1
                      ? padL + plotW / 2
                      : padL + (i / (chartSeries.length - 1)) * plotW;
                  return (
                    <g
                      key={`${pt.bucketLabel}-${i}`}
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                      className="cursor-pointer"
                    >
                      <text x={x} y={height - 6} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
                        {pt.bucketLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {hoverIdx !== null && chartSeries[hoverIdx] && (
                <div className="mt-1 text-xs font-mono text-slate-600 text-right">
                  {chartSeries[hoverIdx].bucketLabel} · {chartSeries[hoverIdx].verifiedCrossings} verified ·{' '}
                  {chartSeries[hoverIdx].rejectedStrays} rejected
                </div>
              )}
            </div>
          ) : (
            <div className="h-52 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No trend buckets recorded in active mode yet.
            </div>
          )}
        </div>

        {/* Card 2: Event Result Donut */}
        <div className="xl:col-span-3 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Event Result</h2>

          <div className="flex flex-col items-center justify-center my-4">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                <circle cx="70" cy="70" r={radius} fill="none" stroke="#ef4444" strokeWidth="14" opacity={totalPreds > 0 ? 1 : 0.2} />
                <circle
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke="#16a34a"
                  strokeWidth="14"
                  strokeDasharray={`${verifiedStroke} ${circ}`}
                  strokeLinecap="butt"
                />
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
                Verified
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {totalPreds > 0 ? `${verifiedPct}%` : '0%'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
                Rejected
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {totalPreds > 0 ? `${rejectedPct}%` : '0%'}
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
                Portal Accuracy
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {(analytics.crossingPrecision * 100).toFixed(1)}%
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
                {Math.round(analytics.latencyMs.endToEndAvg)} ms
              </span>
            </div>

            <div className="py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-blue-50 text-[#1D6FE8] flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                False Read Reduction
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {falseReadReduction.toFixed(1)}%
              </span>
            </div>

            <div className="py-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-2.5 text-slate-700 font-medium">
                <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center">
                  <Gauge className="w-4 h-4" />
                </span>
                Movement Detection
              </span>
              <span className="text-sm font-bold text-slate-900 font-mono tabular-nums">
                {(analytics.crossingRecall * 100).toFixed(0)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Method Comparison Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#1D6FE8]" />
            <h2 className="text-sm font-semibold text-slate-900">AI Sensor Fusion vs Baseline Benchmarks</h2>
          </div>
          <span className="text-xs font-mono text-slate-500">
            {analytics.sampleCount} evaluated samples · Model {snapshot.modelVersion}
          </span>
        </div>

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
                    {(row.precision * 100).toFixed(1)}%
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                    {(row.recall * 100).toFixed(1)}%
                  </td>
                  <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                    {(row.f1Score * 100).toFixed(1)}%
                  </td>
                  <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">{row.falsePositives}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
