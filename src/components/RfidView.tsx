import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { AntennaId, DashboardSnapshot } from '../types/telemetry.ts';

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

export const RfidView: React.FC<{ snapshot: DashboardSnapshot }> = ({ snapshot }) => {
  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const [liveTab, setLiveTab] = useState<'latest' | 'history'>('latest');
  const [search, setSearch] = useState('');
  const [antenna, setAntenna] = useState<'ALL' | AntennaId>('ALL');
  const [selectedBatchIdx, setSelectedBatchIdx] = useState(0);

  const liveRecords = useMemo(() => {
    return snapshot.liveGateway.rfidLatest.records.filter((r) => {
      if (antenna !== 'ALL' && r.antennaId !== antenna) return false;
      if (search && !r.epc.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [snapshot.liveGateway.rfidLatest.records, antenna, search]);

  const demoRecords = useMemo(() => {
    return snapshot.rfidObservations.filter((obs) => {
      if (antenna !== 'ALL' && obs.antennaId !== antenna) return false;
      if (search && !obs.epc.toLowerCase().includes(search.toLowerCase()) && !obs.toteId.toLowerCase().includes(search.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [snapshot.rfidObservations, antenna, search]);

  const selectedBatch =
    snapshot.liveGateway.rfidHistory.batches[selectedBatchIdx] ?? snapshot.liveGateway.rfidHistory.batches[0];

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      {/* Header & Controls */}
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
                Latest ({snapshot.liveGateway.rfidLatest.records.length})
              </button>
              <button
                type="button"
                onClick={() => setLiveTab('history')}
                className={`px-3 py-1.5 rounded whitespace-nowrap ${
                  liveTab === 'history' ? 'bg-white font-semibold text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                History ({snapshot.liveGateway.rfidHistory.batches.length})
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
                  placeholder="Search EPC..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md font-mono"
                />
              </div>
              <select
                aria-label="Filter antenna"
                value={antenna}
                onChange={(e) => setAntenna(e.target.value as 'ALL' | AntennaId)}
                className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white font-mono"
              >
                <option value="ALL">All Antennas</option>
                <option value="ANT-1">ANT-1</option>
                <option value="ANT-2">ANT-2</option>
                <option value="ANT-3">ANT-3</option>
                <option value="ANT-4">ANT-4</option>
              </select>
            </>
          )}
        </div>

        <span className="text-xs font-mono text-slate-500 tabular-nums">
          {isLive
            ? `${snapshot.liveGateway.rfidLatest.uniqueEpcCount} EPCs · Reader ${snapshot.liveGateway.rfidLatest.serialnos[0] ?? '—'}`
            : `${demoRecords.length} observations`}
        </span>
      </div>

      {/* Live RFID Latest */}
      {isLive && liveTab === 'latest' && (
        <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">EPC</th>
                <th className="py-2 pr-4">Antenna</th>
                <th className="py-2 pr-4 text-right">RSSI (dBm)</th>
                <th className="py-2 pr-4 text-right">Count</th>
                <th className="py-2 pr-4">Reader</th>
                <th className="py-2">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {liveRecords.map((r, i) => (
                <tr key={`${r.epc}-${r.ant}-${r.timestamp}-${i}`} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{r.epc}</td>
                  <td className="py-2 pr-4 font-mono text-blue-700 whitespace-nowrap">{r.antennaId}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-900">{r.rssiDbm}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums">{r.count}</td>
                  <td className="py-2 pr-4 font-mono text-slate-600 whitespace-nowrap">{r.serialno}</td>
                  <td className="py-2 font-mono text-slate-600 whitespace-nowrap">{r.timestamp}</td>
                </tr>
              ))}
              {liveRecords.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No live RFID records match the filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Live RFID History */}
      {isLive && liveTab === 'history' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {snapshot.liveGateway.rfidHistory.batches.map((b, idx) => (
              <button
                key={`${b.receivedAt}-${idx}`}
                type="button"
                onClick={() => setSelectedBatchIdx(idx)}
                className={`w-full text-left border rounded-md p-3 text-xs transition-colors ${
                  selectedBatchIdx === idx
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between font-mono">
                  <span className="font-semibold text-slate-900">{b.receivedAt}</span>
                  <span className="text-blue-700 font-semibold">{b.recordCount} reads</span>
                </div>
                <div className="text-slate-500 mt-1 font-mono">
                  {b.uniqueEpcs} EPCs · Ant {b.antennas.join(', ')}
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-7 overflow-x-auto max-h-[540px] overflow-y-auto border border-slate-200 rounded-md p-3">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-1.5 pr-3">EPC</th>
                  <th className="py-1.5 pr-3">Ant</th>
                  <th className="py-1.5 pr-3 text-right">RSSI</th>
                  <th className="py-1.5 pr-3 text-right">Count</th>
                  <th className="py-1.5">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(selectedBatch?.records ?? []).map((r, i) => (
                  <tr key={`${r.epc}-${i}`}>
                    <td className="py-1.5 pr-3 font-mono text-slate-900 whitespace-nowrap">{r.epc}</td>
                    <td className="py-1.5 pr-3 font-mono text-blue-700">{r.antennaId}</td>
                    <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{r.rssiDbm} dBm</td>
                    <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{r.count}</td>
                    <td className="py-1.5 font-mono text-slate-500 whitespace-nowrap">{r.timestamp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Demo Mode RFID */}
      {!isLive && (
        <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">Time</th>
                <th className="py-2 pr-4">Tote</th>
                <th className="py-2 pr-4">EPC</th>
                <th className="py-2 pr-4">Antenna</th>
                <th className="py-2 pr-4 text-right">RSSI (dBm)</th>
                <th className="py-2 pr-4 text-right">Reads</th>
                <th className="py-2">Classification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {demoRecords.slice(0, 80).map((obs) => (
                <tr key={obs.id} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                    {fmtTime(obs.timestamp)}
                  </td>
                  <td className="py-2 pr-4 font-mono font-semibold text-slate-900 whitespace-nowrap">{obs.toteId}</td>
                  <td className="py-2 pr-4 font-mono text-slate-700 whitespace-nowrap">{obs.epc}</td>
                  <td className="py-2 pr-4 font-mono text-blue-700 whitespace-nowrap">{obs.antennaId}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums">{obs.rssiDbm}</td>
                  <td className="py-2 pr-4 text-right font-mono tabular-nums">{obs.readCount}</td>
                  <td className="py-2 font-medium whitespace-nowrap">
                    <span
                      className={
                        obs.classification === 'GENUINE_CROSSING'
                          ? 'text-emerald-700'
                          : obs.classification === 'STATIONARY_STRAY'
                            ? 'text-slate-600'
                            : 'text-amber-700'
                      }
                    >
                      {obs.classification}
                    </span>
                  </td>
                </tr>
              ))}
              {demoRecords.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No RFID observations match the filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
