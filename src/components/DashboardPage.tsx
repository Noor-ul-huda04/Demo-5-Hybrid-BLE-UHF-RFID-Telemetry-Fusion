import React from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Radio,
  ShieldX,
} from 'lucide-react';
import type { ConfidenceBand, DashboardSnapshot } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { Warehouse3DScene } from './Warehouse3DScene.tsx';
import { EventActivityChart } from './EventActivityChart.tsx';
import { decisionLabel, formatPercent, percentage, summarizeFusionDecisions } from '../lib/fusionMetrics.ts';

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
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

function fmtLatencyMs(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

export const DashboardPage: React.FC<{
  snapshot: DashboardSnapshot;
  onNavigate: (section: NavSection) => void;
  onInspectApi?: (key: 'rfid_latest' | 'rfid_history' | 'ble_latest' | 'ble_history') => void;
}> = ({ snapshot, onNavigate, onInspectApi }) => {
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
    : simulationState.gw1Connected || simulationState.gw2Connected;
  const irOnline = isLive ? irDev?.status === 'CONNECTED' : simulationState.irSensorsOperational;

  const latestPred = predictions[0] ?? null;
  const { session, openAuthModal } = useAuth();
  const summary = decisionActivity?.summary ?? summarizeFusionDecisions(predictions);
  const decisionPeriod = decisionActivity ? 'today' : 'in recent activity';
  const { total: totalPredCount, accepted: verifiedCount, rejected: strayCount, review: uncertainCount } = summary;
  const hasPredictions = latestPred !== null || totalPredCount > 0;
  const sourceLabel = isLive ? 'Live hardware' : 'Simulation';
  const verifiedPct = percentage(verifiedCount, totalPredCount) ?? 0;
  const strayPct = percentage(strayCount, totalPredCount) ?? 0;
  const uncertainPct = percentage(uncertainCount, totalPredCount) ?? 0;

  const maxAntReads = Math.max(
    1,
    ...antennaDistribution.map((a) => a.movingReads + a.stationaryStrayReads)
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
      onClick: () => openAuthModal(),
    },
    {
      title: 'Choose live or demo data',
      done: isLive ? !liveGateway.liveUnavailable : simulationState.running,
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
      {/* Top 5 KPI Cards (Hidden when zero telemetry events exist; shows Guided Onboarding instead) */}
      {hasPredictions ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-4">
        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-accent-tint text-accent flex items-center justify-center shrink-0">
            <Radio className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">RFID reads</div>
            <div className="mt-2 warehouse-metric">
              {isLive ? (rfidEp?.ok ? liveGateway.rfidLatest.totalReads.toLocaleString() : '—') : kpis.totalRfidReads.toLocaleString()}
            </div>
            <div className={`text-caption font-medium mt-0.5 truncate ${isLive && !rfidEp?.ok ? 'text-red-700' : 'text-emerald-700'}`}>
              {isLive
                ? rfidEp?.ok
                  ? `${liveGateway.rfidLatest.uniqueEpcCount} unique EPCs · ${kpis.totalRfidReads} total`
                  : 'RFID reader disconnected'
                : 'Recorded in simulation'}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Accepted crossings</div>
            <div className="mt-2 warehouse-metric">
              {verifiedCount.toLocaleString()}
            </div>
            <div className="text-caption text-slate-500 mt-0.5 tabular-nums">
              {`${verifiedPct.toFixed(1)}% of decisions ${decisionPeriod}`}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <ShieldX className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Rejected events</div>
            <div className="mt-2 warehouse-metric">
              {strayCount.toLocaleString()}
            </div>
            <div className="text-caption text-slate-500 mt-0.5 tabular-nums">
              {`${strayPct.toFixed(1)}% of decisions ${decisionPeriod}`}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-sky-50 text-accent flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Average response time</div>
            <div className="mt-2 warehouse-metric">
              {summary.meanLatencyMs === null ? '—' : fmtLatencyMs(summary.meanLatencyMs)}
            </div>
            <div className="text-caption text-slate-500 mt-0.5 tabular-nums">
              {decisionActivity ? 'From today’s decisions' : 'From recent decisions'}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Sensor reliability</div>
            <div className="mt-2 warehouse-metric">
              {formatPercent(summary.meanReliabilityPct)}
            </div>
            <div
              className={`text-caption font-medium mt-0.5 truncate ${
                isLive
                  ? liveGateway.liveUnavailable
                    ? 'text-red-700'
                    : rfidOnline && bleOnline
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  : 'text-emerald-700'
              }`}
            >
              {isLive
                ? liveGateway.liveUnavailable
                  ? 'Unavailable'
                  : rfidOnline && bleOnline
                    ? rfidEp?.freshnessSec == null ? 'Live' : `Live · Updated ${rfidEp.freshnessSec}s ago`
                    : `Partial · ${sourceLabel}`
                : `Demo · Updated ${fmtTime(snapshot.generatedAt)}`}
            </div>
          </div>
        </div>
      </div>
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

      <div className="warehouse-grid grid grid-cols-1 xl:grid-cols-12 items-stretch">
        {/* Left: Dock-Door Portal (Real-time) */}
        <div className="xl:col-span-7 min-w-0 warehouse-panel warehouse-card flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="warehouse-section-title">
                Dock-Door Portal <span className="font-normal text-slate-500">· Real-time</span>
              </h2>
              {isLive && (
                <div className="text-caption text-slate-500 mt-0.5">
                  Last update: {liveGateway.lastSuccessAt ? fmtTime(liveGateway.lastSuccessAt) : 'No live sync yet'}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="warehouse-primary shrink-0 px-3 py-2 text-xs"
            >
              View portal
            </button>
          </div>

          <div className="grid min-w-0 gap-4">
            <div className="min-w-0">
              <Warehouse3DScene
                cartProgressPct={isLive ? undefined : simulationState.activeCartProgressPct}
                rfidActive={rfidOnline}
                irActive={irOnline}
                bleOnline={bleOnline}
                compactHeightPx={270}
              />
            </div>

            <div className="grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => (onInspectApi ? onInspectApi('rfid_latest') : onNavigate('devices'))}
                className="w-full flex items-center justify-between gap-2 border-b border-outline px-1 py-2.5 hover:bg-inset rounded-t-lg transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <span className={`w-2 h-2 rounded-full ${rfidOnline ? 'bg-blue-600' : 'bg-red-500'}`} />
                  <span>UHF RFID</span>
                </div>
                <span
                  className={`text-caption font-medium px-2 py-0.5 rounded ${
                    rfidOnline
                      ? 'bg-emerald-50 text-emerald-700'
                      : isLive && rfidEp?.serviceStatus === 'EMPTY'
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-red-50 text-red-700'
                  }`}
                >
                  {rfidOnline ? 'Online' : isLive && rfidEp?.serviceStatus === 'EMPTY' ? 'Empty' : 'Disconnected'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => (onInspectApi ? onInspectApi('ble_latest') : onNavigate('devices'))}
                className="w-full flex items-center justify-between gap-2 border-b border-outline px-1 py-2.5 hover:bg-inset rounded-t-lg transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <span className={`w-2 h-2 rounded-full ${bleOnline ? 'bg-sky-600' : 'bg-red-500'}`} />
                  <span>BLE Gateway</span>
                </div>
                <span
                  className={`text-caption font-medium px-2 py-0.5 rounded ${
                    bleOnline
                      ? 'bg-emerald-50 text-emerald-700'
                      : isLive && bleEp?.serviceStatus === 'EMPTY'
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-red-50 text-red-700'
                  }`}
                >
                  {bleOnline ? 'Online' : isLive && bleEp?.serviceStatus === 'EMPTY' ? 'Empty' : 'Disconnected'}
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
          </div>

          {/* Latest Event Result Probability & Reliability Visuals */}
          {latestPred ? (
            <div className="pt-3 border-t border-slate-100 space-y-2.5">
              {(() => {
                const bandMeta = latestPred.confidenceBand ? formatConfidenceBand(latestPred.confidenceBand) : null;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">
                        Latest decision · <span className="text-accent">{latestPred.toteId}</span>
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

              <div className="grid grid-cols-2 gap-2 pt-1 text-xs tabular-nums text-slate-600 sm:grid-cols-4">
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

        <div className="xl:col-span-5 min-w-0 flex flex-col">
          <EventActivityChart activity={decisionActivity} />
        </div>
      </div>

      {/* Bottom Visual Results Row: Classification Outcome Distribution + Antenna Read Activity */}
      <div className="warehouse-grid grid grid-cols-1 xl:grid-cols-12 items-stretch">
        {/* Classification Outcome Distribution */}
        <div className="xl:col-span-6 warehouse-panel warehouse-card flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="warehouse-section-title">Decision breakdown</h2>
              <p className="text-caption text-slate-500 tabular-nums mt-0.5">
                {decisionActivity ? 'Today' : sourceLabel} · Average confidence{' '}
                {formatPercent(summary.meanModelConfidencePct)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-accent hover:underline whitespace-nowrap"
            >
              View analytics
            </button>
          </div>

          {totalPredCount > 0 ? (
            <div className="space-y-4">
              {/* Proportional Stacked Result Bar */}
              <div className="h-3.5 w-full rounded bg-slate-100 overflow-hidden flex">
                {verifiedPct > 0 && (
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${verifiedPct}%` }}
                    title={`Crossing accepted: ${verifiedCount} (${verifiedPct.toFixed(1)}%)`}
                  />
                )}
                {strayPct > 0 && (
                  <div
                    className="h-full bg-red-500 transition-all duration-300"
                    style={{ width: `${strayPct}%` }}
                    title={`Read rejected: ${strayCount} (${strayPct.toFixed(1)}%)`}
                  />
                )}
                {uncertainPct > 0 && (
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${uncertainPct}%` }}
                    title={`Review required: ${uncertainCount} (${uncertainPct.toFixed(1)}%)`}
                  />
                )}
              </div>

              {/* Per-Outcome Horizontal Result Bars */}
              <div className="space-y-2.5 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">Crossing accepted</span>
                    <span className="tabular-nums text-slate-900 font-semibold">
                      {verifiedCount} ({verifiedPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-600" style={{ width: `${verifiedPct}%` }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">Read rejected</span>
                    <span className="tabular-nums text-slate-900 font-semibold">
                      {strayCount} ({strayPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div className="h-full bg-red-500" style={{ width: `${strayPct}%` }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">Review required</span>
                    <span className="tabular-nums text-slate-900 font-semibold">
                      {uncertainCount} ({uncertainPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div className="h-full bg-amber-500" style={{ width: `${uncertainPct}%` }} />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No decisions yet.
            </div>
          )}
        </div>

        {/* UHF Reads by antenna */}
        <div className="xl:col-span-6 warehouse-panel warehouse-card flex flex-col justify-between gap-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="warehouse-section-title">Reads by antenna</h2>
              <p className="text-caption text-slate-500 mt-0.5">
                Moving Crossing Reads vs Stationary Stray Reads · Mean RSSI
              </p>
            </div>
            <div className="flex items-center gap-3 text-caption text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-accent" />
                Moving
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
                Stray
              </span>
            </div>
          </div>

          <div className="space-y-3">
            {antennaDistribution.map((ant) => {
              const movingW = (ant.movingReads / maxAntReads) * 100;
              const strayW = (ant.stationaryStrayReads / maxAntReads) * 100;
              return (
                <div key={ant.antennaId} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 truncate">
                      <span className="font-semibold text-accent">{ant.antennaId}</span> ·{' '}
                      <span className="text-slate-600">{ant.label}</span>
                    </span>
                    <span className="tabular-nums text-caption text-slate-700 shrink-0">
                      {ant.movingReads} moving · {ant.stationaryStrayReads} stray ·{' '}
                      {ant.avgRssiDbm !== null ? `${ant.avgRssiDbm} dBm` : '—'}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-sm bg-slate-100 overflow-hidden flex">
                    {ant.movingReads > 0 && (
                      <div
                        className="h-full bg-accent transition-all duration-300"
                        style={{ width: `${movingW}%` }}
                      />
                    )}
                    {ant.stationaryStrayReads > 0 && (
                      <div
                        className="h-full bg-slate-300 transition-all duration-300"
                        style={{ width: `${strayW}%` }}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
