import React, { useEffect, useMemo, useState } from 'react';
import {
  Bluetooth,
  Calendar,
  CheckCircle2,
  ChevronRight,
  DoorOpen,
  Download,
  Eye,
  Radio,
  Search,
  XCircle,
} from 'lucide-react';
import type { DashboardSnapshot, FusionPrediction } from '../types/telemetry.ts';

function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

function fmtShortEpc(epc: string): string {
  if (epc.length <= 16) return epc;
  return `${epc.slice(0, 8)}...${epc.slice(-6)}`;
}

function fmtDir(dir: string): string {
  if (dir === 'INBOUND') return 'IN';
  if (dir === 'OUTBOUND') return 'OUT';
  return '—';
}

function fmtEvidenceSource(p: FusionPrediction): string {
  const parts = ['RFID'];
  if (p.features.blePacketFreshnessSec < 999 && p.features.bleMotionEnergy > 0.08) {
    parts.push('BLE');
  }
  if (p.features.irGateConfirmed > 0) {
    parts.push('IR');
  }
  return parts.length === 1 ? 'RFID Only' : parts.join(' + ');
}

export const EventsPage: React.FC<{
  snapshot: DashboardSnapshot;
  initialSearch?: string;
  onResolveException: (id: string, action: 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY' | 'RESCAN_DISPATCHED') => Promise<void>;
}> = ({ snapshot, initialSearch = '', onResolveException }) => {
  const [tab, setTab] = useState<'ALL' | 'VERIFIED' | 'REJECTED' | 'UNCERTAIN'>('ALL');
  const [timeScope, setTimeScope] = useState<'TODAY' | 'ALL'>('TODAY');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'INBOUND' | 'OUTBOUND' | 'NONE'>('ALL');
  const [locationFilter, setLocationFilter] = useState<string>('ALL');
  const [search, setSearch] = useState(initialSearch);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (initialSearch) setSearch(initialSearch);
  }, [initialSearch]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const todayPrefix = new Date().toISOString().slice(0, 10);

    return snapshot.predictions.filter((p) => {
      if (tab === 'VERIFIED' && p.predictedClass !== 'GENUINE_CROSSING') return false;
      if (tab === 'REJECTED' && p.predictedClass !== 'STATIONARY_STRAY') return false;
      if (tab === 'UNCERTAIN' && p.predictedClass !== 'UNCERTAIN') return false;

      if (timeScope === 'TODAY' && !p.timestamp.startsWith(todayPrefix)) {
        // Keep events generated in the same local day or fallback cleanly
        const d = new Date(p.timestamp);
        const now = new Date();
        if (d.toDateString() !== now.toDateString()) return false;
      }

      if (directionFilter !== 'ALL' && p.direction !== directionFilter) return false;

      if (locationFilter !== 'ALL') {
        const tote = snapshot.totes.find((t) => t.toteId === p.toteId);
        if (tote?.currentLocation !== locationFilter) return false;
      }

      if (!q) return true;
      return (
        p.toteId.toLowerCase().includes(q) ||
        p.epc.toLowerCase().includes(q) ||
        p.bleDeviceId.toLowerCase().includes(q)
      );
    });
  }, [snapshot.predictions, snapshot.totes, tab, timeScope, directionFilter, locationFilter, search]);

  const selectedEvent = useMemo(() => {
    if (selectedEventId) {
      const hit = filtered.find((e) => e.id === selectedEventId);
      if (hit) return hit;
    }
    return filtered[0] ?? null;
  }, [filtered, selectedEventId]);

  const matchingException = useMemo(() => {
    if (!selectedEvent) return null;
    return snapshot.exceptions.find((ex) => ex.predictionId === selectedEvent.id && ex.status === 'OPEN') ?? null;
  }, [snapshot.exceptions, selectedEvent]);

  const handleResolve = async (action: 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY') => {
    if (!matchingException) return;
    setResolving(true);
    try {
      await onResolveException(matchingException.id, action);
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Main Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        {/* Tabs Strip */}
        <div className="flex items-center gap-6 border-b border-slate-200 text-xs font-medium">
          {(
            [
              { id: 'ALL', label: 'All Events' },
              { id: 'VERIFIED', label: 'Verified' },
              { id: 'REJECTED', label: 'Rejected' },
              { id: 'UNCERTAIN', label: 'Uncertain' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`pb-2.5 border-b-2 transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'border-[#1D6FE8] text-[#1D6FE8] font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Filters Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="inline-flex items-center gap-1.5 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <select
                aria-label="Timeframe"
                value={timeScope}
                onChange={(e) => setTimeScope(e.target.value as 'TODAY' | 'ALL')}
                className="bg-transparent text-slate-800 focus:outline-none"
              >
                <option value="TODAY">Today</option>
                <option value="ALL">All Recorded</option>
              </select>
            </div>

            <select
              aria-label="All Directions"
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value as 'ALL' | 'INBOUND' | 'OUTBOUND' | 'NONE')}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-800"
            >
              <option value="ALL">All Directions</option>
              <option value="INBOUND">IN (Inbound)</option>
              <option value="OUTBOUND">OUT (Outbound)</option>
              <option value="NONE">Stationary (—)</option>
            </select>

            <select
              aria-label="All Locations"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white text-slate-800"
            >
              <option value="ALL">All Locations</option>
              <option value="PORTAL_TRANSIT">Portal Transit</option>
              <option value="DOCK_STAGING">Dock Portal</option>
              <option value="AISLE_OUTBOUND">Outbound Aisle</option>
              <option value="STEEL_RACK_2_5M">Rack A</option>
            </select>

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Tote / EPC ..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
          </div>

          <a
            href="/api/export?dataset=predictions&format=csv"
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-[#1D6FE8] text-white hover:bg-[#175AC0] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </a>
        </div>

        {/* Events Table */}
        <div className="overflow-x-auto max-h-[380px] overflow-y-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-2.5 px-4">Time</th>
                <th className="py-2.5 px-3">Tote ID</th>
                <th className="py-2.5 px-3">EPC (UHF)</th>
                <th className="py-2.5 px-3">Direction</th>
                <th className="py-2.5 px-3">AI Result</th>
                <th className="py-2.5 px-3 text-right">Confidence</th>
                <th className="py-2.5 px-3">Evidence</th>
                <th className="py-2.5 px-4 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((ev) => {
                const isSelected = selectedEvent?.id === ev.id;
                const isVerified = ev.predictedClass === 'GENUINE_CROSSING';
                const isRejected = ev.predictedClass === 'STATIONARY_STRAY';
                return (
                  <tr
                    key={ev.id}
                    onClick={() => setSelectedEventId(ev.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {fmtTime(ev.timestamp)}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                      {ev.toteId}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap" title={ev.epc}>
                      {fmtShortEpc(ev.epc)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {fmtDir(ev.direction)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          isVerified
                            ? 'text-emerald-700'
                            : isRejected
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {isVerified ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-red-600" />
                        )}
                        {isVerified ? 'Verified' : isRejected ? 'Rejected' : 'Uncertain'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {(ev.calibratedConfidence * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {fmtEvidenceSource(ev)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        aria-label={`Inspect ${ev.toteId}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEventId(ev.id);
                        }}
                        className="p-1 rounded text-[#1D6FE8] hover:bg-blue-100/70"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    {snapshot.operatingMode === 'LIVE_HARDWARE'
                      ? 'No live telemetry events match the active filter. Check live gateway connectivity in Devices.'
                      : 'No events match the active filter criteria.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Bottom Event Evidence Strip */}
        {selectedEvent && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900">
                Event Evidence – <span className="font-mono">{selectedEvent.toteId}</span>
                <span className="font-normal text-slate-500 ml-2">({selectedEvent.explanation})</span>
              </div>
              {matchingException && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => handleResolve('VERIFIED_CROSSING')}
                    className="px-2.5 py-1 text-[11px] font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Verify Crossing
                  </button>
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => handleResolve('CONFIRMED_STRAY')}
                    className="px-2.5 py-1 text-[11px] font-medium rounded border border-red-300 text-red-700 bg-white hover:bg-red-50 disabled:opacity-50"
                  >
                    Confirm Stray
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                <Radio className="w-4 h-4 text-[#1D6FE8] shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">RFID</div>
                  <div className="text-slate-500 font-mono">
                    {selectedEvent.features.readCount} Reads · {Math.round(selectedEvent.features.rssiMeanDbm)} dBm
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                <Bluetooth className="w-4 h-4 text-[#1D6FE8] shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">BLE Motion</div>
                  <div className="text-slate-500 font-mono">
                    {selectedEvent.features.bleMotionEnergy > 0.12 ? 'Moving' : 'Stationary'} ({selectedEvent.features.bleMotionEnergy.toFixed(2)} g)
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                <DoorOpen className="w-4 h-4 text-slate-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">IR Gate</div>
                  <div className="text-slate-500 font-mono">
                    {selectedEvent.features.irGateConfirmed > 0
                      ? selectedEvent.direction === 'OUTBOUND'
                        ? '2 → 1 (OUT)'
                        : '1 → 2 (IN)'
                      : 'No Trigger'}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      selectedEvent.predictedClass === 'GENUINE_CROSSING'
                        ? 'text-emerald-600'
                        : selectedEvent.predictedClass === 'STATIONARY_STRAY'
                          ? 'text-red-600'
                          : 'text-amber-600'
                    }`}
                  />
                  <div>
                    <div className="font-semibold text-slate-900">AI Result</div>
                    <div className="text-slate-600 font-mono">
                      {selectedEvent.predictedClass === 'GENUINE_CROSSING'
                        ? 'Verified'
                        : selectedEvent.predictedClass === 'STATIONARY_STRAY'
                          ? 'Rejected'
                          : 'Uncertain'}{' '}
                      ({(selectedEvent.calibratedConfidence * 100).toFixed(1)}%)
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
