import React from 'react';
import {
  CheckCircle2,
  Clock,
  ClipboardList,
  Radio,
  ShieldX,
} from 'lucide-react';
import type { ConfidenceBand, DashboardSnapshot } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { Warehouse3DScene } from './Warehouse3DScene.tsx';
import { EventActivityChart } from './EventActivityChart.tsx';
import { AntennaReadsChart } from './AntennaReadsChart.tsx';
import { DecisionBreakdownCard } from './DecisionBreakdownCard.tsx';
import { MetricCard } from './MetricCard.tsx';
import { registeredToteIds, visibleToteId } from '../lib/liveRfid.ts';
import { decisionLabel, percentage, summarizeFusionDecisions } from '../lib/fusionMetrics.ts';

export type NavSection =
  | 'dashboard'
  | 'events'
  | 'inventory'
  | 'analytics'
  | 'devices'
  | 'settings';

function formatConfidenceBand(band?: ConfidenceBand): { label: string; cls: string } {
  if (band === 'HIGH') return { label: 'High', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  if (band === 'MEDIUM') return { label: 'Medium', cls: 'bg-accent-tint text-accent border-accent/25' };
  return { label: 'Needs Check', cls: 'bg-amber-50 text-amber-900 border-amber-200' };
}

function fmtTime(iso: string | null): string {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

function fmtLatencyMs(ms: number): string {
  if (!Number.isFinite(ms)) return 'N/A';
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

export const DashboardPage: React.FC<{
  snapshot: DashboardSnapshot;
  onNavigate: (section: NavSection) => void;
}> = ({ snapshot, onNavigate }) => {
  const { kpis, predictions, decisionActivity, liveGateway, hardwareDevices, simulationState, antennaDistribution } = snapshot;
  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';

  const rfidEp = liveGateway.endpoints.find((e) => e.key === 'rfid_latest');
  const bleEp = liveGateway.endpoints.find((e) => e.key === 'ble_latest');
  const irDev = hardwareDevices.find((d) => d.category === 'IR_OPTICAL_GATE');

  const rfidOnline = isLive
    ? Boolean(rfidEp?.ok && rfidEp.serviceStatus === 'CONNECTED')
    : kpis.rfidReaderStatus.includes('Simulated') || kpis.rfidReaderStatus === 'CONNECTED';
  const bleOnline = isLive
    ? Boolean(bleEp?.ok && bleEp.serviceStatus === 'CONNECTED')
    : Boolean(simulationState?.gw1Connected || simulationState?.gw2Connected);
  const irOnline = isLive ? irDev?.status === 'CONNECTED' : Boolean(simulationState?.irSensorsOperational);

  const latestPred = predictions[0] ?? null;
  const latestTote = latestPred && snapshot.totes.find((tote) => tote.toteId === latestPred.toteId);
  const latestIdentity = latestPred && ((latestTote && visibleToteId(latestTote)) ?? (isLive
    ? registeredToteIds(snapshot.totes).get(latestPred.epc.toUpperCase()) ?? latestPred.epc
    : latestPred.toteId));
  const { session, openSignIn } = useAuth();
  const summary = decisionActivity?.summary ?? summarizeFusionDecisions(predictions);
  const decisionPeriod = isLive ? 'all checks' : decisionActivity ? 'today’s checks' : 'recent checks';
  const { total: totalPredCount, accepted: verifiedCount, rejected: strayCount, review: reviewCount } = summary;
  const hasPredictions = latestPred !== null || totalPredCount > 0;
  const sourceLabel = isLive ? 'Live hardware' : 'Simulation';
  const verifiedPct = percentage(verifiedCount, totalPredCount) ?? 0;
  const strayPct = percentage(strayCount, totalPredCount) ?? 0;
  const decisionChartScale = Math.max(
    0,
    ...(decisionActivity?.buckets.map((bucket) => Math.max(bucket.ACCEPTED, bucket.REJECTED, bucket.REVIEW_REQUIRED)) ?? []),
  );


  const latestBleAvailable =
    latestPred !== null &&
    latestPred.reliability.bleMotionAvailable !== false &&
    latestPred.features.blePacketFreshnessSec < 999;
  const latestIrAvailable = latestPred !== null && latestPred.reliability.irAvailabilityScore > 0;

  const onboardingSteps = [
    {
      title: 'Sign in',
      done: session.authenticated,
      actionLabel: session.authenticated ? `Signed in (${session.role})` : 'Sign in',
      onClick: () => openSignIn(),
    },
    {
      title: 'Choose live or demo data',
      done: isLive ? !liveGateway.liveUnavailable : Boolean(simulationState?.running),
      actionLabel: 'View devices',
      onClick: () => onNavigate('devices'),
    },
    {
      title: 'Check the dock door',
      done: rfidOnline,
      actionLabel: 'View portal',
      onClick: () => onNavigate('devices'),
    },
    {
      title: 'Add your totes',
      done: snapshot.totes.length > 0,
      actionLabel: 'Manage Inventory',
      onClick: () => onNavigate('inventory'),
    },
    {
      title: 'Review events',
      done: hasPredictions,
      actionLabel: 'View events',
      onClick: () => onNavigate('events'),
    },
  ];

  return (
    <div className="warehouse-stack">
      {/* Dashboard totals or onboarding when no events exist */}
      {isLive || hasPredictions ? (
        <dl className="warehouse-metric-grid" data-layout={isLive ? 'inventory' : undefined}>
          <MetricCard
            label="Total tag reads"
            icon={Radio}
            value={kpis.totalRfidReads}
            chart={{
              label: 'Recent tag reads by sensor',
              values: antennaDistribution.map(({ movingReads, stationaryStrayReads }) => movingReads + stationaryStrayReads),
            }}
          />
          <MetricCard
            label="Confirmed crossings"
            icon={CheckCircle2}
            tone="green"
            value={verifiedCount}
            detail={`${verifiedPct.toFixed(1)}% of ${decisionPeriod}`}
            chart={decisionActivity && {
              label: 'Confirmed crossings over time',
              values: decisionActivity.buckets.map((bucket) => bucket.ACCEPTED),
              scale: decisionChartScale,
            }}
          />
          {isLive && (
            <MetricCard
              label="Needs a check"
              icon={ClipboardList}
              tone="gold"
              value={reviewCount}
              detail={`${(percentage(reviewCount, totalPredCount) ?? 0).toFixed(1)}% of ${decisionPeriod}`}
              chart={decisionActivity && {
                label: 'Events needing a check over time',
                values: decisionActivity.buckets.map((bucket) => bucket.REVIEW_REQUIRED),
                scale: decisionChartScale,
              }}
            />
          )}
          <MetricCard
            label="Ignored events"
            icon={ShieldX}
            tone="red"
            value={strayCount}
            detail={`${strayPct.toFixed(1)}% of ${decisionPeriod}`}
            chart={decisionActivity && {
              label: 'Ignored events over time',
              values: decisionActivity.buckets.map((bucket) => bucket.REJECTED),
              scale: decisionChartScale,
            }}
          />
          <MetricCard
            label="Average check time"
            icon={Clock}
            tone="neutral"
            value={summary.meanLatencyMs === null ? 'Unavailable' : fmtLatencyMs(summary.meanLatencyMs)}
            chart={{
              label: 'Recent check times',
              values: predictions.slice(0, 8).reverse().map(({ endToEndLatencyMs }) => endToEndLatencyMs),
              unit: 'ms',
            }}
            detail={isLive
              ? totalPredCount > 0
                ? `From ${totalPredCount.toLocaleString()} ${totalPredCount === 1 ? 'check' : 'checks'}`
                : 'No checks yet'
              : decisionActivity ? 'From today’s checks' : 'From recent checks'}
          />
        </dl>
      ) : (
        <div className="warehouse-panel warehouse-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="warehouse-section-title">Getting started</h2>
              <p className="text-xs text-slate-600">
                No classification events have been recorded in {sourceLabel.toLowerCase()} mode.
              </p>
            </div>
            <span className="text-caption text-slate-500">
              Status: {snapshot.systemStatus} · {fmtTime(snapshot.generatedAt)}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
            {onboardingSteps.map((step) => (
              <button
                key={step.title}
                type="button"
                onClick={step.onClick}
                className={`text-left p-3 rounded-lg border transition-colors flex flex-col justify-between gap-2 ${
                  step.done
                    ? 'bg-emerald-50/70 border-emerald-200 hover:bg-emerald-50'
                    : 'bg-slate-50 border-slate-200 hover:bg-accent-tint/60'
                }`}
              >
                <div className="font-semibold text-slate-900">{step.title}</div>
                <div className="text-caption font-medium text-accent">
                  {step.done ? 'Completed' : step.actionLabel}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid min-w-0 gap-5">
        <div className="min-w-0 warehouse-panel warehouse-card flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="warehouse-section-title">
                Dock-door portal <span className="font-normal text-slate-500">· Real-time</span>
              </h2>
              {isLive && (
                <div className="text-caption text-slate-500 mt-0.5">
                  Last RFID reading: {liveGateway.rfidLatest.receivedAt ? fmtTime(liveGateway.rfidLatest.receivedAt) : 'No readings yet'}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="warehouse-secondary shrink-0"
            >
              View portal
            </button>
          </div>

          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.85fr)_minmax(17rem,1fr)] xl:gap-5">
            <div className="min-w-0">
              <Warehouse3DScene
                key={snapshot.operatingMode}
                schematicOnly={isLive}
                cartProgressPct={isLive ? undefined : simulationState?.activeCartProgressPct}
                rfidActive={rfidOnline}
                irActive={irOnline}
                bleOnline={bleOnline}
                compactHeightPx={350}
              />
            </div>

            <div className="min-w-0 space-y-3 rounded-xl border border-outline bg-canvas p-3.5 sm:p-4">
              <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2 xl:grid-cols-1">
                <button
                  type="button"
                  onClick={() => onNavigate('devices')}
                  className="w-full flex items-center justify-between gap-2 border-b border-outline px-1 py-2.5 hover:bg-inset rounded-t-lg transition-colors"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                    <span className={`w-2 h-2 rounded-full ${rfidOnline ? 'bg-emerald-600' : 'bg-red-500'}`} />
                    <span>UHF RFID</span>
                  </div>
                  <span
                    className={`text-caption font-medium px-2 py-0.5 rounded ${
                      rfidOnline
                        ? 'bg-emerald-50 text-emerald-700'
                        : isLive && (rfidEp?.serviceStatus === 'EMPTY' || rfidEp?.serviceStatus === 'STALE')
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {rfidOnline ? 'Online' : isLive && rfidEp?.ok ? 'Waiting for reads' : 'Disconnected'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('devices')}
                  className="w-full flex items-center justify-between gap-2 border-b border-outline px-1 py-2.5 hover:bg-inset rounded-t-lg transition-colors"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                    <span className={`w-2 h-2 rounded-full ${bleOnline ? 'bg-emerald-600' : 'bg-red-500'}`} />
                    <span>BLE Gateway</span>
                  </div>
                  <span
                    className={`text-caption font-medium px-2 py-0.5 rounded ${
                      bleOnline
                        ? 'bg-emerald-50 text-emerald-700'
                        : isLive && (bleEp?.serviceStatus === 'EMPTY' || bleEp?.serviceStatus === 'STALE')
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {bleOnline ? 'Online' : isLive && bleEp?.ok ? 'Waiting for reads' : 'Disconnected'}
                  </span>
                </button>

                <div className="flex items-center justify-between gap-2 px-1 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                    <span className={`w-2 h-2 rounded-full ${irOnline ? 'bg-emerald-600' : 'bg-slate-400'}`} />
                    <span>IR Gate</span>
                  </div>
                  <span
                    className={`text-caption font-medium px-2 py-0.5 rounded ${
                      irOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {irOnline ? 'Online' : isLive ? 'Standby' : 'Fault'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 px-1 py-2.5">
                  <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                    <span className={`w-2 h-2 rounded-full ${isLive && liveGateway.liveUnavailable ? 'bg-amber-500' : 'bg-emerald-600'}`} />
                    <span>Decision check</span>
                  </div>
                  <span
                    className={`text-caption font-medium px-2 py-0.5 rounded ${
                      isLive && liveGateway.liveUnavailable
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {isLive && liveGateway.liveUnavailable ? 'Awaiting Data' : 'Running'}
                  </span>
                </div>
              </div>
              {latestPred ? (
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  {(() => {
                    const bandMeta = latestPred.confidenceBand ? formatConfidenceBand(latestPred.confidenceBand) : null;
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-800">
                            Latest decision · <span className="break-all text-accent">{latestIdentity}</span>
                          </span>
                          {bandMeta && (
                            <span className={`px-2 py-0.5 rounded border text-caption font-semibold ${bandMeta.cls}`}>
                              {bandMeta.label} confidence
                            </span>
                          )}
                        </div>
                        <span className="text-caption text-slate-500 tabular-nums">
                          {fmtTime(latestPred.timestamp)} · {sourceLabel}
                        </span>
                      </div>
                    );
                  })()}

                  <p className="rounded-xl bg-inset px-3 py-2 font-semibold text-ink">
                    {decisionLabel(latestPred.disposition)}
                  </p>

                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs tabular-nums text-slate-600 sm:grid-cols-4 xl:grid-cols-2">
                    <div>
                      Signal: <span className="font-semibold text-slate-900">{Math.round(latestPred.reliability.rssiStability * 100)}%</span>
                    </div>
                    <div>
                      Motion:{' '}
                      <span className="font-semibold text-slate-900">
                        {latestBleAvailable ? `${Math.round(latestPred.reliability.bleFreshnessScore * 100)}%` : 'Unavailable'}
                      </span>
                    </div>
                    <div>
                      Tag match:{' '}
                      <span className="font-semibold text-slate-900">
                        {Math.round(latestPred.reliability.epcBleMappingScore * 100)}%
                      </span>
                    </div>
                    <div>
                      Gate:{' '}
                      <span className="font-semibold text-slate-900">
                        {latestIrAvailable ? `${Math.round(latestPred.reliability.irAvailabilityScore * 100)}%` : 'Unavailable'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="pt-3 border-t border-slate-100 text-xs text-slate-500">
                  No decisions yet.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <EventActivityChart
            activity={decisionActivity}
            subtitle={isLive ? 'All recorded decisions' : undefined}
            emptyMessage={isLive ? 'No decisions recorded yet.' : undefined}
          />
          <DecisionBreakdownCard
            summary={summary}
            period={isLive ? 'All recorded decisions' : decisionActivity ? 'Today' : sourceLabel}
            onViewAnalytics={() => onNavigate('analytics')}
          />
        </div>
        <AntennaReadsChart antennas={antennaDistribution} />
      </div>
    </div>
  );
};
