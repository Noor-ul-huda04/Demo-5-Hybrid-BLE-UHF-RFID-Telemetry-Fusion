import React from 'react';
import {
  Activity,
  Bluetooth,
  CheckCircle2,
  Clock,
  Cpu,
  DoorOpen,
  Radio,
  ShieldX,
  XCircle,
} from 'lucide-react';
import type { ConfidenceBand, DashboardSnapshot, FusionPrediction } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { Warehouse3DScene } from './Warehouse3DScene.tsx';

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

function getFallbackBand(p: FusionPrediction): ConfidenceBand {
  if (p.confidenceBand) return p.confidenceBand;
  if (p.predictedClass === 'UNCERTAIN' || p.calibratedConfidence < 0.72) return 'NEEDS_CHECK';
  if (p.calibratedConfidence >= 0.88) return 'HIGH';
  return 'MEDIUM';
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

function fmtDirection(dir: string): string {
  if (dir === 'INBOUND') return 'IN';
  if (dir === 'OUTBOUND') return 'OUT';
  return '—';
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
  const { kpis, predictions, analytics, liveGateway, hardwareDevices, simulationState, antennaDistribution } = snapshot;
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
  const flowFinalLabel = latestPred
    ? latestPred.predictedClass === 'GENUINE_CROSSING'
      ? 'Verified'
      : latestPred.predictedClass === 'STATIONARY_STRAY'
        ? 'Rejected'
        : 'Uncertain'
    : 'Awaiting';

  const { session, openAuthModal } = useAuth();
  const hasPredictions = predictions.length > 0;
  const healthPct = hasPredictions ? `${(analytics.avgSensorReliability * 100).toFixed(1)}%` : '—';
  const recentEvents = predictions.slice(0, 5);
  const sourceLabel = isLive ? 'LIVE_HARDWARE' : 'SIMULATED';

  // Outcome distribution visual metrics from active predictions
  const totalPredCount = predictions.length;
  const verifiedCount = predictions.filter((p) => p.predictedClass === 'GENUINE_CROSSING').length;
  const strayCount = predictions.filter((p) => p.predictedClass === 'STATIONARY_STRAY').length;
  const uncertainCount = predictions.filter((p) => p.predictedClass === 'UNCERTAIN').length;

  const verifiedPct = totalPredCount > 0 ? (verifiedCount / totalPredCount) * 100 : 0;
  const strayPct = totalPredCount > 0 ? (strayCount / totalPredCount) * 100 : 0;
  const uncertainPct = totalPredCount > 0 ? (uncertainCount / totalPredCount) * 100 : 0;

  const meanConfPct =
    totalPredCount > 0
      ? (predictions.reduce((s, p) => s + p.calibratedConfidence, 0) / totalPredCount) * 100
      : null;

  const acceptedDisp = predictions.filter((p) => p.disposition === 'ACCEPTED').length;
  const rejectedDisp = predictions.filter((p) => p.disposition === 'REJECTED').length;
  const reviewDisp = predictions.filter((p) => p.disposition === 'REVIEW_REQUIRED').length;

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
      title: '1. Sign In as Operator / Manager / Admin',
      done: session.authenticated,
      actionLabel: session.authenticated ? `Signed in (${session.role})` : 'Sign In Now',
      onClick: () => openAuthModal(),
    },
    {
      title: '2. Connect Live Gateway or Start Simulation',
      done: isLive ? !liveGateway.liveUnavailable : simulationState.running,
      actionLabel: 'Inspect Gateways',
      onClick: () => onNavigate('devices'),
    },
    {
      title: '3. Verify 3D Dock Portal & Antenna Geometry',
      done: rfidOnline,
      actionLabel: 'Portal Topology',
      onClick: () => onNavigate('devices'),
    },
    {
      title: '4. Register Totes & BLE Beacons',
      done: snapshot.totes.length > 0,
      actionLabel: 'Manage Inventory',
      onClick: () => onNavigate('inventory'),
    },
    {
      title: '5. Review Portal Crossings & Alerts',
      done: hasPredictions,
      actionLabel: 'Inspect Events',
      onClick: () => onNavigate('events'),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Top 5 KPI Cards (Hidden when zero telemetry events exist; shows Guided Onboarding instead) */}
      {hasPredictions ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-accent-tint text-accent flex items-center justify-center shrink-0">
            <Radio className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">RFID Reads</div>
            <div className="mt-2 text-[clamp(1.375rem,2vw,1.875rem)] font-bold tracking-tight text-ink tabular-nums leading-tight">
              {isLive ? (rfidEp?.ok ? liveGateway.rfidLatest.totalReads : 0) : kpis.totalRfidReads}
            </div>
            <div className={`text-[11px] font-medium mt-0.5 truncate ${isLive && !rfidEp?.ok ? 'text-red-700' : 'text-emerald-700'}`}>
              {isLive
                ? rfidEp?.ok
                  ? `${liveGateway.rfidLatest.uniqueEpcCount} live EPCs · ${kpis.totalRfidReads} total`
                  : 'UHF API Disconnected'
                : 'Active window'}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Verified Movements</div>
            <div className="mt-2 text-[clamp(1.375rem,2vw,1.875rem)] font-bold tracking-tight text-ink tabular-nums leading-tight">
              {kpis.verifiedPortalCrossings}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              {totalPredCount > 0 ? `${verifiedPct.toFixed(1)}% of active events` : 'Recorded'}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <ShieldX className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Rejected Reads</div>
            <div className="mt-2 text-[clamp(1.375rem,2vw,1.875rem)] font-bold tracking-tight text-ink tabular-nums leading-tight">
              {kpis.rejectedRfidEvents}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              {totalPredCount > 0 ? `${strayPct.toFixed(1)}% stationary` : '(Stationary)'}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-sky-50 text-accent flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">Avg. Processing</div>
            <div className="mt-2 text-[clamp(1.375rem,2vw,1.875rem)] font-bold tracking-tight text-ink tabular-nums leading-tight">
              {hasPredictions ? fmtLatencyMs(analytics.latencyMs.endToEndAvg) : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums truncate">
              {hasPredictions ? `AI median ${analytics.latencyMs.p50.toFixed(2)} ms` : 'End-to-end fusion'}
            </div>
          </div>
        </div>

        <div className="warehouse-panel relative min-h-32 bg-inset p-4 pt-5">
          <div className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="pr-8 text-xs font-semibold text-ink">System Health</div>
            <div className="mt-2 text-[clamp(1.375rem,2vw,1.875rem)] font-bold tracking-tight text-ink tabular-nums leading-tight">
              {healthPct}
            </div>
            <div
              className={`text-[11px] font-medium mt-0.5 truncate ${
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
                    ? `Live (${rfidEp?.freshnessSec ?? 0}s) · n=${totalPredCount}`
                    : `Partial · ${sourceLabel}`
                : `Sim · n=${totalPredCount} · ${fmtTime(snapshot.generatedAt)}`}
            </div>
          </div>
        </div>
      </div>
      ) : (
        <div className="warehouse-panel p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="warehouse-section-title">Guided System Onboarding</h2>
              <p className="text-xs text-slate-600">
                No telemetry classification events recorded in {sourceLabel} mode yet (n = 0). Complete these steps to activate portal fusion:
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-500">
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
                <div className="text-[11px] font-medium text-accent">
                  {step.done ? 'Completed' : step.actionLabel}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Row: Dock-Door Portal + Right Pipeline & Recent Events */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Dock-Door Portal (Real-time) */}
        <div className="xl:col-span-7 min-w-0 warehouse-panel p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="warehouse-section-title">
                Dock-Door Portal <span className="font-normal text-slate-500">· Real-time</span>
              </h2>
              {isLive && (
                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                  Last update: {liveGateway.lastSuccessAt ? fmtTime(liveGateway.lastSuccessAt) : 'No live sync yet'}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('devices')}
              className="warehouse-primary shrink-0 px-3 py-2 text-xs"
            >
              Portal Topology
            </button>
          </div>

          <div className="grid min-w-0 gap-4">
            <div className="min-w-0">
              <Warehouse3DScene
                cartProgressPct={isLive ? 50 : simulationState.activeCartProgressPct}
                rfidActive={rfidOnline}
                irActive={irOnline}
                bleOnline={bleOnline}
                compactHeightPx={270}
              />
            </div>

            <div className="space-y-3.5">
              <button
                type="button"
                onClick={() => (onInspectApi ? onInspectApi('rfid_latest') : onNavigate('devices'))}
                className="w-full flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 hover:bg-slate-50 rounded px-1 -mx-1 transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <span className={`w-2 h-2 rounded-full ${rfidOnline ? 'bg-blue-600' : 'bg-red-500'}`} />
                  <span>UHF RFID</span>
                </div>
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded ${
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
                className="w-full flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 hover:bg-slate-50 rounded px-1 -mx-1 transition-colors"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <span className={`w-2 h-2 rounded-full ${bleOnline ? 'bg-sky-600' : 'bg-red-500'}`} />
                  <span>BLE Gateway</span>
                </div>
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded ${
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

              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <span className={`w-2 h-2 rounded-full ${irOnline ? 'bg-emerald-600' : 'bg-slate-400'}`} />
                  <span>IR Gate</span>
                </div>
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                    irOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {irOnline ? 'Online' : isLive ? 'Standby' : 'Fault'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <span className={`w-2 h-2 rounded-full ${isLive && liveGateway.liveUnavailable ? 'bg-amber-500' : 'bg-emerald-600'}`} />
                  <span>AI Fusion</span>
                </div>
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded ${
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
                const bandMeta = formatConfidenceBand(getFallbackBand(latestPred));
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-800">
                        Latest Result · <span className="font-mono text-accent">{latestPred.toteId}</span>
                      </span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${bandMeta.cls}`}>
                        {bandMeta.label} Confidence
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {fmtTime(latestPred.timestamp)} · {latestPred.sourceMode}
                    </span>
                  </div>
                );
              })()}

              {latestPred.confidenceReasons && latestPred.confidenceReasons.length > 0 && (
                <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5">
                  <span className="font-semibold text-slate-800">Confidence Factors: </span>
                  {latestPred.confidenceReasons.join(' · ')}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="text-emerald-700 font-medium">Verified</span>
                    <span className="text-slate-900 font-semibold">
                      {(latestPred.classProbabilities.GENUINE_CROSSING * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${Math.min(100, latestPred.classProbabilities.GENUINE_CROSSING * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="text-red-700 font-medium">Stationary</span>
                    <span className="text-slate-900 font-semibold">
                      {(latestPred.classProbabilities.STATIONARY_STRAY * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-red-500 transition-all duration-300"
                      style={{ width: `${Math.min(100, latestPred.classProbabilities.STATIONARY_STRAY * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between font-mono tabular-nums">
                    <span className="text-amber-700 font-medium">Uncertain</span>
                    <span className="text-slate-900 font-semibold">
                      {(latestPred.classProbabilities.UNCERTAIN * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-amber-500 transition-all duration-300"
                      style={{ width: `${Math.min(100, latestPred.classProbabilities.UNCERTAIN * 100)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 pt-1 text-[10px] font-mono tabular-nums text-slate-600">
                <div>
                  RF Stability: <span className="font-semibold text-slate-900">{Math.round(latestPred.reliability.rssiStability * 100)}%</span>
                </div>
                <div>
                  BLE IMU:{' '}
                  <span className="font-semibold text-slate-900">
                    {latestBleAvailable ? `${Math.round(latestPred.reliability.bleFreshnessScore * 100)}%` : 'Unavailable'}
                  </span>
                </div>
                <div>
                  EPC–BLE:{' '}
                  <span className="font-semibold text-slate-900">
                    {Math.round(latestPred.reliability.epcBleMappingScore * 100)}%
                  </span>
                </div>
                <div>
                  IR Gate:{' '}
                  <span className="font-semibold text-slate-900">
                    {latestIrAvailable ? `${Math.round(latestPred.reliability.irAvailabilityScore * 100)}%` : 'Unavailable'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="pt-3 border-t border-slate-100 text-xs text-slate-500">
              Awaiting portal sensor fusion event to display class probabilities and modal evidence scores.
            </div>
          )}
        </div>

        {/* Right: Live Movement Flow + Recent Events */}
        <div className="xl:col-span-5 min-w-0 flex flex-col gap-5">
          {/* Live Movement Flow */}
          <div className="warehouse-panel p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="warehouse-section-title">Live Movement Flow</h2>
              {latestPred && (
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {latestPred.toteId} · {(latestPred.calibratedConfidence * 100).toFixed(1)}% · {fmtDirection(latestPred.direction)}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-1.5 overflow-x-auto py-1">
              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div className="w-11 h-11 rounded-2xl border border-accent/25 bg-accent-tint text-accent flex items-center justify-center">
                  <Radio className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">Read</div>
                <div className="text-[10px] text-slate-500">(UHF)</div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">+</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div
                  className={`w-11 h-11 rounded-2xl border flex items-center justify-center ${
                    latestPred && !latestBleAvailable
                      ? 'border-slate-200 bg-slate-50 text-slate-400'
                      : 'border-accent/25 bg-accent-tint text-accent'
                  }`}
                >
                  <Bluetooth className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">Motion</div>
                <div className="text-[10px] text-slate-500">
                  {latestPred && !latestBleAvailable ? '(No IMU)' : '(BLE)'}
                </div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">+</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div
                  className={`w-11 h-11 rounded-2xl border flex items-center justify-center ${
                    latestPred && !latestIrAvailable
                      ? 'border-slate-200 bg-slate-50 text-slate-400'
                      : 'border-accent/25 bg-accent-tint text-accent'
                  }`}
                >
                  <DoorOpen className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">Passage</div>
                <div className="text-[10px] text-slate-500">
                  {latestPred && !latestIrAvailable ? '(No IR)' : '(IR)'}
                </div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">+</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div className="w-11 h-11 rounded-2xl border border-accent/25 bg-accent-tint text-accent flex items-center justify-center">
                  <Cpu className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">AI</div>
                <div className="text-[10px] text-slate-500">Fusion</div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">=</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center ${
                    flowFinalLabel === 'Rejected'
                      ? 'bg-red-50 text-red-800'
                      : flowFinalLabel === 'Uncertain'
                        ? 'bg-amber-50 text-amber-800'
                        : flowFinalLabel === 'Awaiting'
                          ? 'bg-inset text-slate-600'
                          : 'bg-emerald-50 text-emerald-800'
                  }`}
                >
                  {flowFinalLabel === 'Rejected' ? (
                    <XCircle className="w-5 h-5" />
                  ) : flowFinalLabel === 'Uncertain' ? (
                    <Activity className="w-5 h-5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5" />
                  )}
                </div>
                <div className="text-[11px] font-semibold text-slate-900 mt-1.5">{flowFinalLabel}</div>
                <div className="text-[10px] text-slate-500">Decision</div>
              </div>
            </div>
          </div>

          {/* Recent Events */}
          <div className="warehouse-panel p-5 flex-1">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="warehouse-section-title">Recent Events</h2>
                {isLive && liveGateway.liveUnavailable && recentEvents.length > 0 && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-mono text-[10px] font-semibold">
                    Historical
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-medium text-accent hover:underline whitespace-nowrap"
              >
                View All
              </button>
            </div>

            {recentEvents.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-inset text-slate-600"><tr><th scope="col" className="px-2 py-2">Tote ID</th><th scope="col" className="px-2 py-2">Direction</th><th scope="col" className="px-2 py-2">Confidence</th><th scope="col" className="px-2 py-2">Time</th><th scope="col" className="px-2 py-2 text-right">Result</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentEvents.map((ev) => {
                      const isVerified = ev.predictedClass === 'GENUINE_CROSSING';
                      const isUncertain = ev.predictedClass === 'UNCERTAIN';
                      const confPct = ev.calibratedConfidence * 100;
                      return (
                        <tr
                          key={ev.id}
                          onClick={() => onNavigate('events')}
                          className="hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 pr-3">
                            <span className="inline-flex items-center gap-2 font-semibold text-slate-900 font-mono">
                              {isVerified ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              ) : isUncertain ? (
                                <Activity className="w-4 h-4 text-amber-600 shrink-0" />
                              ) : (
                                <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                              )}
                              {ev.toteId}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 font-mono text-slate-600">
                            {fmtDirection(ev.direction)}
                          </td>
                          <td className="py-2.5 px-2 w-36">
                            {(() => {
                              const bandMeta = formatConfidenceBand(getFallbackBand(ev));
                              return (
                                <span className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${bandMeta.cls}`}>
                                  {bandMeta.label} · {confPct.toFixed(0)}%
                                </span>
                              );
                            })()}
                          </td>
                          <td className="py-2.5 px-2 font-mono text-slate-500 tabular-nums">
                            {fmtTime(ev.timestamp)}
                          </td>
                          <td className="py-2.5 pl-2 text-right font-semibold whitespace-nowrap">
                            <span
                              className={
                                isVerified
                                  ? 'text-emerald-700'
                                  : isUncertain
                                    ? 'text-amber-700'
                                    : 'text-red-700'
                              }
                            >
                              {isVerified ? 'Verified' : isUncertain ? 'Uncertain' : 'Stationary'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                No portal fusion events recorded yet in active mode.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Visual Results Row: Classification Outcome Distribution + Antenna Read Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Classification Outcome Distribution */}
        <div className="xl:col-span-6 warehouse-panel p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="warehouse-section-title">Fusion Classification Results</h2>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                n = {totalPredCount} · {sourceLabel} · {fmtTime(snapshot.generatedAt)} · Mean conf{' '}
                {meanConfPct !== null ? `${meanConfPct.toFixed(1)}%` : '—'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-accent hover:underline whitespace-nowrap"
            >
              Full Analytics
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
                    title={`Verified Crossing: ${verifiedCount} (${verifiedPct.toFixed(1)}%)`}
                  />
                )}
                {strayPct > 0 && (
                  <div
                    className="h-full bg-red-500 transition-all duration-300"
                    style={{ width: `${strayPct}%` }}
                    title={`Stationary Stray: ${strayCount} (${strayPct.toFixed(1)}%)`}
                  />
                )}
                {uncertainPct > 0 && (
                  <div
                    className="h-full bg-amber-500 transition-all duration-300"
                    style={{ width: `${uncertainPct}%` }}
                    title={`Uncertain Review: ${uncertainCount} (${uncertainPct.toFixed(1)}%)`}
                  />
                )}
              </div>

              {/* Per-Outcome Horizontal Result Bars */}
              <div className="space-y-2.5 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">GENUINE_CROSSING · Verified</span>
                    <span className="font-mono tabular-nums text-slate-900 font-semibold">
                      {verifiedCount} ({verifiedPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div className="h-full bg-emerald-600" style={{ width: `${verifiedPct}%` }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">STATIONARY_STRAY · Rejected</span>
                    <span className="font-mono tabular-nums text-slate-900 font-semibold">
                      {strayCount} ({strayPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div className="h-full bg-red-500" style={{ width: `${strayPct}%` }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">UNCERTAIN · Operator Review</span>
                    <span className="font-mono tabular-nums text-slate-900 font-semibold">
                      {uncertainCount} ({uncertainPct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-sm bg-slate-100 overflow-hidden">
                    <div className="h-full bg-amber-500" style={{ width: `${uncertainPct}%` }} />
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-slate-600">
                <div>
                  Accepted: <span className="font-semibold text-emerald-700">{acceptedDisp}</span>
                </div>
                <div>
                  Rejected: <span className="font-semibold text-red-700">{rejectedDisp}</span>
                </div>
                <div>
                  Review Queue: <span className="font-semibold text-amber-700">{reviewDisp}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No fusion classification outcomes recorded yet in active mode.
            </div>
          )}
        </div>

        {/* UHF Portal Antenna Read Activity */}
        <div className="xl:col-span-6 warehouse-panel p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="warehouse-section-title">Portal Antenna Read Activity</h2>
              <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                Moving Crossing Reads vs Stationary Stray Reads · Mean RSSI
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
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
                      <span className="font-mono font-semibold text-accent">{ant.antennaId}</span> ·{' '}
                      <span className="text-slate-600">{ant.label}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-700 shrink-0">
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
