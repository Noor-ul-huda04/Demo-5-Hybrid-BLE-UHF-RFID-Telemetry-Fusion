import React from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { DashboardSnapshot } from '../types/telemetry.ts';
import { BleMotionEnergyChart, PortalActivityTimelineChart } from './Charts.tsx';

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

export const OverviewView: React.FC<{
  snapshot: DashboardSnapshot;
  onNavigate: (tab: 'rfid' | 'ble' | 'fusion') => void;
}> = ({ snapshot, onNavigate }) => {
  const { kpis, liveGateway, operatingMode } = snapshot;
  const isLive = operatingMode === 'LIVE_HARDWARE';

  const stats = [
    { label: 'Tracked Totes', value: String(kpis.totalRegisteredTotes) },
    { label: 'RFID Reads', value: kpis.totalRfidReads.toLocaleString() },
    { label: 'Verified Crossings', value: String(kpis.verifiedPortalCrossings), tone: 'text-emerald-700' },
    { label: 'Stray Filtered', value: String(kpis.rejectedRfidEvents) },
    {
      label: 'AI Confidence',
      value: `${(kpis.aiClassificationConfidence * 100).toFixed(1)}%`,
      tone: 'text-blue-700',
    },
  ];

  return (
    <div className="space-y-6">
      {/* 5 Essential KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {stats.map((s) => (
          <div key={s.label} className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-500">{s.label}</div>
            <div className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${s.tone ?? 'text-slate-900'}`}>
              {s.value}
            </div>
          </div>
        ))}
      </div>

      {/* Live APIs Strip (shown in Live Mode) */}
      {isLive && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {liveGateway.endpoints.map((ep) => (
            <button
              key={ep.key}
              type="button"
              onClick={() => onNavigate(ep.category === 'UHF_RFID' ? 'rfid' : 'ble')}
              className="bg-white border border-slate-200 hover:border-slate-300 rounded-lg p-4 text-left transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 truncate">{ep.label}</span>
                <span
                  className={`inline-flex items-center gap-1 text-xs font-mono font-semibold shrink-0 ${
                    ep.ok ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {ep.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                  {ep.ok ? 'LIVE' : 'ERR'}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-xs font-mono tabular-nums text-slate-500">
                <span>
                  {ep.recordCount} {ep.key.includes('history') ? 'batches' : 'items'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{ep.latencyMs !== null ? `${ep.latencyMs} ms` : '—'}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* 2 Clean Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">Portal Activity</h2>
          <PortalActivityTimelineChart series={snapshot.timelineSeries} />
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">BLE Motion ({snapshot.bleBeacons.length})</h2>
          <BleMotionEnergyChart beacons={snapshot.bleBeacons} />
        </div>
      </div>

      {/* Recent Fusion Events */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Recent Events</h2>
          <button
            type="button"
            onClick={() => onNavigate('fusion')}
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
          >
            View All
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">Time</th>
                <th className="py-2 pr-4">Tote / EPC</th>
                <th className="py-2 pr-4">Classification</th>
                <th className="py-2 pr-4">Disposition</th>
                <th className="py-2 text-right">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshot.predictions.slice(0, 8).map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                    {fmtTime(p.timestamp)}
                  </td>
                  <td className="py-2.5 pr-4 font-mono whitespace-nowrap">
                    <span className="font-semibold text-slate-900">{p.toteId}</span>
                    <span className="text-slate-400 ml-2">{p.epc.slice(-6)}</span>
                  </td>
                  <td className="py-2.5 pr-4 font-medium whitespace-nowrap">
                    <span
                      className={
                        p.predictedClass === 'GENUINE_CROSSING'
                          ? 'text-emerald-700'
                          : p.predictedClass === 'STATIONARY_STRAY'
                            ? 'text-slate-600'
                            : 'text-amber-700'
                      }
                    >
                      {p.predictedClass}
                    </span>
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-slate-700 whitespace-nowrap">{p.disposition}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                    {(p.calibratedConfidence * 100).toFixed(1)}%
                  </td>
                </tr>
              ))}
              {snapshot.predictions.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No events recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
