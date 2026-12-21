import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Calendar, ClipboardList, Download } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';
import { DecisionTrendChart } from './DecisionTrendChart.tsx';
import { AntennaReadsChart } from './AntennaReadsChart.tsx';
import { AnalyticsBreakdownChart } from './AnalyticsBreakdownChart.tsx';
import { WarehouseMonitoringCard } from './WarehouseMonitoringCard.tsx';
import { buildAnalyticsBreakdowns, buildRecentDecisionActivity, summarizeFusionDecisions } from '../lib/fusionMetrics.ts';
import { registeredToteIds } from '../lib/liveRfid.ts';

type AnalyticsRange = 'LAST_15M' | 'LAST_1H' | '7D' | 'ALL' | 'CUSTOM';

const rangeLabels: Record<AnalyticsRange, string> = {
  LAST_15M: 'Last 15 minutes',
  LAST_1H: 'Last hour',
  '7D': 'Last 7 days',
  ALL: 'All recent events',
  CUSTOM: 'Custom range',
};

function fmtLatency(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return 'N/A';
  if (ms < 10) return `${ms.toFixed(2)} ms`;
  return `${Math.round(ms)} ms`;
}

export const AnalyticsPage: React.FC<{
  snapshot: DashboardSnapshot;
}> = ({ snapshot }) => {
  const [range, setRange] = useState<AnalyticsRange>('7D');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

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
  const totalPreds = summary.total;
  const activity = useMemo(() => buildRecentDecisionActivity(filteredPreds), [filteredPreds]);
  const breakdowns = useMemo(() => {
    if (!isLive) return buildAnalyticsBreakdowns(filteredPreds);
    const ids = registeredToteIds(snapshot.totes);
    return buildAnalyticsBreakdowns(filteredPreds.map((event) => ({
      ...event,
      toteId: ids.get(event.epc.toUpperCase()) ?? event.epc,
    })));
  }, [filteredPreds, isLive, snapshot.totes]);

  const inferenceTimes = filteredPreds.map((event) => event.inferenceLatencyMs).filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = (q: number) => inferenceTimes[Math.min(inferenceTimes.length - 1, Math.floor(inferenceTimes.length * q))] ?? null;
  const latencyRows = [
    { label: 'Typical decision time', value: percentile(0.5), color: 'bg-accent' },
    { label: 'Decision time (95th percentile)', value: percentile(0.95), color: 'bg-accent-light ring-1 ring-inset ring-accent/60' },
    { label: 'Decision time (99th percentile)', value: percentile(0.99), color: 'bg-gold ring-1 ring-inset ring-gold-ink/65' },
    { label: 'Average total time', value: summary.meanLatencyMs, color: 'bg-action' },
  ];
  const maxLatencyScale = Math.max(...latencyRows.map(({ value }) => value ?? 0)) || 1;

  const exportPdf = async () => {
    setExporting(true);
    setExportError('');
    try {
      const { createAnalyticsPdf } = await import('../lib/analyticsPdf.ts');
      const bytes = await createAnalyticsPdf({
        activity,
        rangeLabel: rangeLabels[range],
        snapshotTime,
        source: isLive ? 'Live' : 'Demo',
        responseTimes: totalPreds ? latencyRows.map(({ label, value }) => ({ label, value: fmtLatency(value) })) : [],
        antennas: antennaDistribution,
        breakdowns,
      });
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'warehouse-analytics.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setExportError('Could not export the report. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="warehouse-stack">
      <div className="warehouse-panel space-y-4 p-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
          <div>
            <p className="text-sm font-semibold text-ink tabular-nums">
              {totalPreds.toLocaleString()} {totalPreds === 1 ? 'decision' : 'decisions'}
            </p>
            <p className="text-caption text-slate-600 tabular-nums">
              {isLive ? 'Live readings' : 'Demo readings'} · Updated{' '}
              {new Date(snapshot.generatedAt).toLocaleTimeString('en-US', { hour12: false })}
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:flex-none">
              <Calendar aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
              <select
                aria-label="Analytics timeframe"
                value={range}
                onChange={(e) => setRange(e.target.value as AnalyticsRange)}
                className="warehouse-field w-full pl-9"
              >
                {Object.entries(rangeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <button type="button" className="warehouse-primary inline-flex min-h-10 items-center gap-2 px-3.5 text-xs" disabled={exporting || (!totalPreds && !antennaDistribution.length)} onClick={() => void exportPdf()}>
              <Download className="size-4" aria-hidden="true" /> {exporting ? 'Preparing PDF...' : 'Export PDF'}
            </button>
          </div>
        </div>
        {range === 'CUSTOM' && (
          <div className="grid gap-x-3 gap-y-2 border-t border-outline pt-4 sm:w-fit sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-caption font-medium text-slate-700">
              From
              <input
                type="datetime-local"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="warehouse-field"
              />
            </label>
            <label className="grid min-w-0 gap-1 text-caption font-medium text-slate-700">
              To
              <input
                type="datetime-local"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="warehouse-field"
              />
            </label>
          </div>
        )}
      </div>

      {exportError && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs text-red-700">{exportError}</p>}
      {snapshot.monitoring && <WarehouseMonitoringCard monitoring={snapshot.monitoring} totes={snapshot.totes} />}

      {totalPreds === 0 ? (
        <>
          <section className="warehouse-panel px-5 py-10 text-center sm:py-14">
            <h2 className="warehouse-subsection-title">No decisions in this time range</h2>
            <p className="mt-2 text-xs text-slate-600">Choose a different time range or check back after new readings arrive.</p>
          </section>
          {antennaDistribution.length > 0 && <AntennaReadsChart antennas={antennaDistribution} />}
        </>
      ) : (
      <>

      <DecisionTrendChart activity={activity} />

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <AnalyticsBreakdownChart
          title="Crossings by direction"
          icon={<ArrowLeftRight className="size-4" />}
          rows={breakdowns.directions.map((row, index) => ({ ...row, color: ['bg-accent', 'bg-chart-accepted', 'bg-chart-review'][index] }))}
          emptyMessage="No accepted crossings in this time range."
        />
        <AnalyticsBreakdownChart
          title={isLive ? 'Totes and tags sent for review' : 'Totes sent for review'}
          compact
          icon={<ClipboardList className="size-4" />}
          rows={breakdowns.reviewsByTote.map((row) => ({ ...row, color: 'bg-chart-review' }))}
          otherRows={breakdowns.otherTotes}
          emptyMessage="No totes were sent for review in this time range."
        />
      </div>

      <section className="warehouse-panel warehouse-card space-y-4" aria-labelledby="response-times-title">
        <h2 id="response-times-title" className="warehouse-section-title">Response times</h2>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {latencyRows.map((row) => (
            <div key={row.label} className="grid grid-rows-[1fr_auto] gap-2 rounded-xl border border-outline bg-canvas px-4 py-3.5">
              <dt className="text-caption font-medium text-slate-700">{row.label}</dt>
              <dd className="space-y-3">
                <span className="block text-xl leading-none font-semibold text-ink tabular-nums">{fmtLatency(row.value)}</span>
                <div className="h-1.5 overflow-hidden rounded-full bg-outline" aria-hidden="true">
                  <div
                    className={`h-full rounded-full ${row.color} transition-[width] motion-reduce:transition-none`}
                    style={{
                      width: row.value !== null && Number.isFinite(row.value) ? `${Math.max(0, (row.value / maxLatencyScale) * 100)}%` : '0%',
                    }}
                  />
                </div>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <AntennaReadsChart antennas={antennaDistribution} />

      </>
      )}
    </div>
  );
};
