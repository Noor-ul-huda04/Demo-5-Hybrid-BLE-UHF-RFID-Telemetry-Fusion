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
import type { DashboardSnapshot } from '../types/telemetry.ts';
import { PortalVisual } from './PortalVisual.tsx';

export type NavSection = 'dashboard' | 'events' | 'inventory' | 'analytics' | 'devices' | 'training' | 'settings';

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

export const DashboardPage: React.FC<{
  snapshot: DashboardSnapshot;
  onNavigate: (section: NavSection) => void;
  onInspectApi?: (key: 'rfid_latest' | 'rfid_history' | 'ble_latest' | 'ble_history') => void;
}> = ({ snapshot, onNavigate, onInspectApi }) => {
  const { kpis, predictions, analytics, liveGateway, hardwareDevices, simulationState } = snapshot;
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

  const hasPredictions = predictions.length > 0;
  const healthPct = hasPredictions ? `${(analytics.avgSensorReliability * 100).toFixed(1)}%` : '—';
  const recentEvents = predictions.slice(0, 4);

  return (
    <div className="space-y-5">
      {/* Top 5 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#1D6FE8] flex items-center justify-center shrink-0">
            <Radio className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">RFID Reads</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums leading-tight mt-0.5">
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

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">Verified Movements</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums leading-tight mt-0.5">
              {kpis.verifiedPortalCrossings}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Recorded</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <ShieldX className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">Rejected Reads</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums leading-tight mt-0.5">
              {kpis.rejectedRfidEvents}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">(Stationary)</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-sky-50 text-[#1D6FE8] flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">Avg. Processing</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums leading-tight mt-0.5">
              {hasPredictions ? `${Math.round(analytics.latencyMs.endToEndAvg)} ms` : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">End-to-end fusion</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">System Health</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums leading-tight mt-0.5">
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
                    ? `Live (${rfidEp?.freshnessSec ?? 0}s fresh)`
                    : 'Partial Link'
                : 'Simulator Online'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Split Row: Dock-Door Portal + Right Pipeline & Recent Events */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Left: Dock-Door Portal (Real-time) */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Dock-Door Portal <span className="font-normal text-slate-500">(Real-time)</span>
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
              className="text-xs font-medium text-[#1D6FE8] hover:underline"
            >
              Portal Topology
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center flex-1">
            <div className="md:col-span-7">
              <PortalVisual
                cartProgressPct={isLive ? 50 : simulationState.activeCartProgressPct}
                rfidActive={rfidOnline}
                irActive={irOnline}
              />
            </div>

            <div className="md:col-span-5 space-y-3.5">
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
        </div>

        {/* Right: Live Movement Flow + Recent Events */}
        <div className="xl:col-span-6 flex flex-col gap-5">
          {/* Live Movement Flow */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-slate-900">Live Movement Flow</h2>
              {latestPred && (
                <span className="text-xs font-mono text-slate-500">
                  {latestPred.toteId} · {(latestPred.calibratedConfidence * 100).toFixed(1)}%
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-1.5 overflow-x-auto py-1">
              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div className="w-11 h-11 rounded-full border border-blue-200 bg-blue-50 text-[#1D6FE8] flex items-center justify-center">
                  <Radio className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">Read</div>
                <div className="text-[10px] text-slate-500">(UHF)</div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">+</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div className="w-11 h-11 rounded-full border border-blue-200 bg-blue-50 text-[#1D6FE8] flex items-center justify-center">
                  <Bluetooth className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">Motion</div>
                <div className="text-[10px] text-slate-500">(BLE)</div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">+</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div className="w-11 h-11 rounded-full border border-blue-200 bg-blue-50 text-[#1D6FE8] flex items-center justify-center">
                  <DoorOpen className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">Passage</div>
                <div className="text-[10px] text-slate-500">(IR)</div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">+</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div className="w-11 h-11 rounded-full border border-blue-200 bg-blue-50 text-[#1D6FE8] flex items-center justify-center">
                  <Cpu className="w-5 h-5" />
                </div>
                <div className="text-[11px] font-semibold text-slate-800 mt-1.5">AI</div>
                <div className="text-[10px] text-slate-500">Fusion</div>
              </div>

              <span className="text-slate-400 font-semibold text-sm">=</span>

              <div className="flex flex-col items-center text-center min-w-[66px]">
                <div
                  className={`w-11 h-11 rounded-full flex items-center justify-center ${
                    flowFinalLabel === 'Rejected'
                      ? 'bg-red-600 text-white'
                      : flowFinalLabel === 'Uncertain'
                        ? 'bg-amber-500 text-white'
                        : 'bg-emerald-600 text-white'
                  }`}
                >
                  {flowFinalLabel === 'Rejected' ? (
                    <XCircle className="w-5 h-5" />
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
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex-1">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Recent Events</h2>
                {isLive && liveGateway.liveUnavailable && recentEvents.length > 0 && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-mono text-[10px] font-semibold">
                    Historical
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-medium text-[#1D6FE8] hover:underline"
              >
                View All
              </button>
            </div>

            {recentEvents.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <tbody className="divide-y divide-slate-100">
                    {recentEvents.map((ev) => {
                      const isVerified = ev.predictedClass === 'GENUINE_CROSSING';
                      const isUncertain = ev.predictedClass === 'UNCERTAIN';
                      return (
                        <tr key={ev.id} className="hover:bg-slate-50">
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
                          <td className="py-2.5 px-3 font-mono text-slate-600">
                            {fmtDirection(ev.direction)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-500 tabular-nums">
                            {fmtTime(ev.timestamp)}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-semibold whitespace-nowrap">
                            <span
                              className={
                                isVerified
                                  ? 'text-emerald-700'
                                  : isUncertain
                                    ? 'text-amber-700'
                                    : 'text-orange-600'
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
    </div>
  );
};
