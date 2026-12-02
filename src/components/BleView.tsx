import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { BleFrameKind, DashboardSnapshot } from '../types/telemetry.ts';

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

export const BleView: React.FC<{ snapshot: DashboardSnapshot }> = ({ snapshot }) => {
  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const [liveTab, setLiveTab] = useState<'latest' | 'history'>('latest');
  const [search, setSearch] = useState('');
  const [frameFilter, setFrameFilter] = useState<'ALL' | BleFrameKind>('ALL');

  const liveBeacons = useMemo(() => {
    return snapshot.liveGateway.bleLatest.beacons.filter((b) => {
      if (frameFilter !== 'ALL' && b.frameKind !== frameFilter) return false;
      if (search && !b.dmac.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [snapshot.liveGateway.bleLatest.beacons, frameFilter, search]);

  const demoBeacons = useMemo(() => {
    return snapshot.bleBeacons.filter((b) => {
      if (!search) return true;
      const q = search.toLowerCase();
      return b.bleDeviceId.toLowerCase().includes(q) || b.toteId.toLowerCase().includes(q);
    });
  }, [snapshot.bleBeacons, search]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {isLive && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
              <button
                type="button"
                onClick={() => setLiveTab('latest')}
                className={`px-3 py-1.5 rounded whitespace-nowrap ${
                  liveTab === 'latest' ? 'bg-white font-semibold text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Latest ({snapshot.liveGateway.bleLatest.beacons.length})
              </button>
              <button
                type="button"
                onClick={() => setLiveTab('history')}
                className={`px-3 py-1.5 rounded whitespace-nowrap ${
                  liveTab === 'history' ? 'bg-white font-semibold text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                History ({snapshot.liveGateway.bleHistory.batches.length})
              </button>
            </div>
          )}

          {(!isLive || liveTab === 'latest') && (
            <>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isLive ? 'Search MAC...' : 'Search beacon or tote...'}
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
                />
              </div>

              {isLive && (
                <select
                  aria-label="Filter BLE frame type"
                  value={frameFilter}
                  onChange={(e) => setFrameFilter(e.target.value as 'ALL' | BleFrameKind)}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                >
                  <option value="ALL">All Types</option>
                  <option value="KSENSOR_IMU">KSensor IMU</option>
                  <option value="TYPE8_ENV">Type-8 Env</option>
                  <option value="IBEACON">iBeacon</option>
                  <option value="EDDYSTONE_UID">Eddystone UID</option>
                  <option value="RAW_ADV">Raw Adv</option>
                </select>
              )}
            </>
          )}
        </div>

        <span className="text-xs font-mono text-slate-500 tabular-nums">
          {isLive
            ? `${snapshot.liveGateway.bleLatest.uniqueDmacCount} MACs · Gateway ${snapshot.liveGateway.bleLatest.gmac ?? '—'}`
            : `${demoBeacons.length} beacons`}
        </span>
      </div>

      {/* Live BLE Latest */}
      {isLive && liveTab === 'latest' && (
        <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">MAC</th>
                <th className="py-2 pr-4">Type</th>
                <th className="py-2 pr-4 text-right">RSSI</th>
                <th className="py-2 pr-4 text-right">Accel X/Y/Z (g)</th>
                <th className="py-2 pr-4 text-right">Motion</th>
                <th className="py-2 pr-4 text-right">Temp / RH</th>
                <th className="py-2 pr-4 text-right">Battery</th>
                <th className="py-2">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {liveBeacons.slice(0, 120).map((b, idx) => (
                <tr key={`${b.dmac}-${b.frameType}-${idx}`} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{b.dmac}</td>
                  <td className="py-2 pr-4 whitespace-nowrap font-medium text-slate-700">{b.frameLabel}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums">{b.rssiDbm} dBm</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {b.hasImu && b.accelX !== null
                      ? `${b.accelX.toFixed(2)} / ${b.accelY?.toFixed(2)} / ${b.accelZ?.toFixed(2)}`
                      : '—'}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {b.motionEnergy !== null ? `${b.motionEnergy.toFixed(3)} g` : '—'}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {b.tempC !== null
                      ? `${b.tempC.toFixed(1)}°C${b.humidityPct !== null ? ` / ${b.humidityPct.toFixed(0)}%` : ''}`
                      : '—'}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-700">
                    {b.vbattMv !== null ? `${b.vbattMv} mV` : '—'}
                  </td>
                  <td className="py-2 font-mono text-slate-500 whitespace-nowrap">{b.time}</td>
                </tr>
              ))}
              {liveBeacons.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-500">
                    No BLE packets match the filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Live BLE History */}
      {isLive && liveTab === 'history' && (
        <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">Received At</th>
                <th className="py-2 pr-4">Gateway</th>
                <th className="py-2 pr-4 text-right">Objects</th>
                <th className="py-2 pr-4 text-right">Unique MACs</th>
                <th className="py-2 pr-4 text-right">KSensor IMU</th>
                <th className="py-2 text-right">Type-8 Env</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {snapshot.liveGateway.bleHistory.batches.map((b, i) => (
                <tr key={`${b.receivedAt}-${i}`} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono text-slate-900 whitespace-nowrap">{b.receivedAt}</td>
                  <td className="py-2 pr-4 font-mono text-slate-600">{b.gmac}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums">{b.totalObjects}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums font-semibold text-blue-700">
                    {b.uniqueDmacs}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums text-emerald-700">{b.ksensorCount}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{b.type8Count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Demo Mode BLE */}
      {!isLive && (
        <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">BLE ID</th>
                <th className="py-2 pr-4">Tote</th>
                <th className="py-2 pr-4 text-right">Accel X/Y/Z (g)</th>
                <th className="py-2 pr-4 text-right">Motion</th>
                <th className="py-2 pr-4 text-right">Temp / RH</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {demoBeacons.map((b) => (
                <tr key={b.bleDeviceId} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{b.bleDeviceId}</td>
                  <td className="py-2 pr-4 font-mono text-slate-700 whitespace-nowrap">{b.toteId}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {b.accelX.toFixed(2)} / {b.accelY.toFixed(2)} / {b.accelZ.toFixed(2)}
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {b.motionEnergy.toFixed(3)} g
                  </td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums whitespace-nowrap">
                    {b.supportsTempHumidity && b.externalTempC !== null
                      ? `${b.externalTempC.toFixed(1)}°C / ${b.externalHumidityPct?.toFixed(0) ?? '--'}%`
                      : '—'}
                  </td>
                  <td className="py-2 pr-4 font-medium whitespace-nowrap">
                    <span className={b.connectionStatus === 'CONNECTED' ? 'text-emerald-700' : 'text-red-700'}>
                      {b.connectionStatus}
                    </span>
                  </td>
                  <td className="py-2 font-mono text-slate-500 whitespace-nowrap">{fmtTime(b.lastPacketAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
