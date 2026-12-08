import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bluetooth,
  Calendar,
  CheckCircle2,
  ChevronRight,
  DoorOpen,
  Download,
  Eye,
  Radio,
  XCircle,
} from 'lucide-react';
import type { ConfidenceBand, DashboardSnapshot, FusionPrediction } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { decisionLabel } from '../lib/fusionMetrics.ts';
import { SearchField } from './SearchField.tsx';

function formatConfidenceBand(band?: ConfidenceBand): { label: string; cls: string } {
  if (band === 'HIGH') return { label: 'High', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  if (band === 'MEDIUM') return { label: 'Medium', cls: 'bg-accent-tint text-accent border-accent/25' };
  return { label: 'Needs Check', cls: 'bg-amber-50 text-amber-900 border-amber-200' };
}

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
  const bleOk = p.reliability.bleMotionAvailable !== false && p.features.blePacketFreshnessSec < 999;
  if (bleOk && p.features.bleMotionEnergy > 0.08) {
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
  const { downloadWithAuth } = useAuth();
  const [tab, setTab] = useState<'ALL' | 'VERIFIED' | 'REJECTED' | 'UNCERTAIN' | 'HISTORY_RFID'>('ALL');
  const [timeScope, setTimeScope] = useState<'LAST_15M' | 'LAST_1H' | 'TODAY' | 'ALL' | 'CUSTOM'>('TODAY');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'INBOUND' | 'OUTBOUND' | 'NONE'>('ALL');
  const [locationFilter, setLocationFilter] = useState<string>('ALL');
  const [search, setSearch] = useState(initialSearch);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const allEventsRef = useRef<HTMLButtonElement>(null);
  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';

  useEffect(() => {
    if (initialSearch) setSearch(initialSearch);
  }, [initialSearch]);

  useEffect(() => {
    if (!isLive && tab === 'HISTORY_RFID') setTab('ALL');
  }, [isLive, tab]);

  const matchesTimeScope = (tsIso: string) => {
    const ms = Date.parse(tsIso);
    const now = Date.now();
    if (timeScope === 'LAST_15M') return Number.isFinite(ms) ? now - ms <= 15 * 60 * 1000 : true;
    if (timeScope === 'LAST_1H') return Number.isFinite(ms) ? now - ms <= 60 * 60 * 1000 : true;
    if (timeScope === 'TODAY') {
      const d = new Date(tsIso);
      const nowDate = new Date();
      return !Number.isNaN(d.getTime()) && d.toDateString() === nowDate.toDateString();
    }
    if (timeScope === 'CUSTOM') {
      if (!Number.isFinite(ms)) return true;
      const fMs = customFrom ? Date.parse(customFrom) : NaN;
      const tMs = customTo ? Date.parse(customTo) : NaN;
      if (Number.isFinite(fMs) && ms < fMs) return false;
      if (Number.isFinite(tMs) && ms > tMs) return false;
    }
    return true;
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();

    return snapshot.predictions.filter((p) => {
      if (tab === 'VERIFIED' && p.disposition !== 'ACCEPTED') return false;
      if (tab === 'REJECTED' && p.disposition !== 'REJECTED') return false;
      if (tab === 'UNCERTAIN' && p.disposition !== 'REVIEW_REQUIRED') return false;

      if (!matchesTimeScope(p.timestamp)) return false;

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
  }, [snapshot.predictions, snapshot.totes, tab, timeScope, customFrom, customTo, directionFilter, locationFilter, search]);

  const historicalRfidRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.liveGateway.rfidHistory.batches
      .flatMap((b) =>
        b.records.map((r) => ({
          ...r,
          batchReceivedAt: b.receivedAt,
        }))
      )
      .filter((r) => {
        if (!matchesTimeScope(r.timestamp)) return false;
        if (!q) return true;
        return r.epc.toLowerCase().includes(q) || r.serialno.toLowerCase().includes(q) || r.antennaId.toLowerCase().includes(q);
      })
      .slice(0, 250);
  }, [snapshot.liveGateway.rfidHistory.batches, timeScope, customFrom, customTo, search]);

  const exportUrl = useMemo(() => {
    const params = new URLSearchParams({
      dataset: tab === 'HISTORY_RFID' ? 'rfid_history' : 'predictions',
      format: 'csv',
    });
    if (timeScope === 'LAST_15M') params.set('from', new Date(Date.now() - 15 * 60 * 1000).toISOString());
    else if (timeScope === 'LAST_1H') params.set('from', new Date(Date.now() - 60 * 60 * 1000).toISOString());
    else if (timeScope === 'TODAY') {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      params.set('from', startOfDay.toISOString());
    } else if (timeScope === 'CUSTOM') {
      const fMs = customFrom ? Date.parse(customFrom) : NaN;
      const tMs = customTo ? Date.parse(customTo) : NaN;
      if (Number.isFinite(fMs)) params.set('from', new Date(fMs).toISOString());
      if (Number.isFinite(tMs)) params.set('to', new Date(tMs).toISOString());
    }
    return `/api/export?${params.toString()}`;
  }, [tab, timeScope, customFrom, customTo]);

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

  const isHistory = tab === 'HISTORY_RFID';
  const resultCount = isHistory ? historicalRfidRows.length : filtered.length;
  const filtersChanged = tab !== 'ALL' || timeScope !== 'TODAY' || directionFilter !== 'ALL' || locationFilter !== 'ALL' || search !== '';

  return (
    <div className="warehouse-stack">
      {/* Main Card */}
      <div className="warehouse-panel warehouse-card space-y-5">
        {/* Tabs Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline pb-4 text-xs">
          <div role="group" aria-label="Filter events" className="warehouse-toggle-group flex flex-wrap items-center">
            {(
              [
                { id: 'ALL', label: 'All Events', tone: 'accent' },
                { id: 'VERIFIED', label: 'Accepted', tone: 'green' },
                { id: 'REJECTED', label: 'Rejected', tone: 'rejected' },
                { id: 'UNCERTAIN', label: 'Needs review', tone: 'warm' },
                ...(isLive
                  ? [{ id: 'HISTORY_RFID', label: 'RFID history', tone: 'accent' } as const]
                  : []),
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                ref={item.id === 'ALL' ? allEventsRef : undefined}
                type="button"
                onClick={() => setTab(item.id)}
                aria-pressed={tab === item.id}
                className="warehouse-toggle-option"
                data-tone={item.tone}
              >
                {item.label}
              </button>
            ))}
          </div>
          {tab === 'HISTORY_RFID' && snapshot.liveGateway.rfidHistory.staleFromCache && (
            <span className="mb-1.5 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-caption font-semibold">
              Cached Historical Records
            </span>
          )}
        </div>

        {/* Filters Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3 flex-1">
            <div className="relative">
              <Calendar aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
              <select
                aria-label="Timeframe"
                value={timeScope}
                onChange={(e) => setTimeScope(e.target.value as 'LAST_15M' | 'LAST_1H' | 'TODAY' | 'ALL' | 'CUSTOM')}
                className="warehouse-field pl-9"
              >
                <option value="LAST_15M">Last 15 minutes</option>
                <option value="LAST_1H">Last hour</option>
                <option value="TODAY">Today</option>
                <option value="ALL">All Recorded</option>
                <option value="CUSTOM">Custom Range</option>
              </select>
            </div>

            {timeScope === 'CUSTOM' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <input
                  type="datetime-local"
                  aria-label="Start date and time"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="warehouse-field"
                />
                <span className="text-slate-600">to</span>
                <input
                  type="datetime-local"
                  aria-label="End date and time"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="warehouse-field"
                />
              </div>
            )}

            {tab !== 'HISTORY_RFID' && (
              <>
                <select
                  aria-label="Direction"
                  value={directionFilter}
                  onChange={(e) => setDirectionFilter(e.target.value as 'ALL' | 'INBOUND' | 'OUTBOUND' | 'NONE')}
                  className="warehouse-field"
                >
                  <option value="ALL">All Directions</option>
                  <option value="INBOUND">IN (Inbound)</option>
                  <option value="OUTBOUND">OUT (Outbound)</option>
                  <option value="NONE">Stationary (—)</option>
                </select>

                <select
                  aria-label="Location"
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  className="warehouse-field"
                >
                  <option value="ALL">All Locations</option>
                  <option value="PORTAL_TRANSIT">Portal Transit</option>
                  <option value="DOCK_STAGING">Dock Portal</option>
                  <option value="AISLE_OUTBOUND">Outbound Aisle</option>
                  <option value="STEEL_RACK_2_5M">Rack A</option>
                </select>
              </>
            )}

            <div className="min-w-[min(100%,12rem)] flex-1 sm:max-w-xs">
              <SearchField
                label={isHistory ? 'Search RFID history' : 'Search events'}
                value={search}
                onChange={setSearch}
                placeholder={isHistory ? 'Search by tag or reader' : 'Search by tote or tag'}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={async () => {
              setExportErr(null);
              try {
                await downloadWithAuth(
                  exportUrl,
                  `demo5_${tab === 'HISTORY_RFID' ? 'rfid_history' : 'predictions'}.csv`
                );
              } catch (err) {
                setExportErr(err instanceof Error ? err.message : 'Export failed');
              }
            }}
            className="warehouse-primary inline-flex min-h-10 items-center gap-1.5 px-4 text-xs whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-caption text-slate-600">
          <span className="font-semibold text-ink tabular-nums">
            {resultCount.toLocaleString()} {isHistory ? (resultCount === 1 ? 'reading' : 'readings') : (resultCount === 1 ? 'event' : 'events')}
          </span>
          <span>{isLive ? 'Live readings' : 'Demo readings'} · Updated {fmtTime(snapshot.generatedAt)}</span>
          {filtersChanged && (
            <button
              type="button"
              className="ml-auto font-semibold text-accent hover:underline"
              onClick={() => {
                setTab('ALL');
                setTimeScope('TODAY');
                setCustomFrom('');
                setCustomTo('');
                setDirectionFilter('ALL');
                setLocationFilter('ALL');
                setSearch('');
                setSelectedEventId(null);
                allEventsRef.current?.focus();
              }}
            >
              Reset filters
            </button>
          )}
          {exportErr && <span role="alert" className="basis-full font-medium text-red-700">{exportErr}</span>}
        </div>

        {/* Table Content */}
        {tab === 'HISTORY_RFID' ? (
          <div tabIndex={0} role="region" aria-label="RFID history results" className="max-h-[420px] overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-3">EPC (UHF)</th>
                  <th className="py-2.5 px-3">Antenna</th>
                  <th className="py-2.5 px-3 text-right">RSSI</th>
                  <th className="py-2.5 px-3 text-right">Read Count</th>
                  <th className="py-2.5 px-4">Reader Serial</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {historicalRfidRows.map((r, i) => (
                  <tr key={`${r.epc}-${r.ant}-${r.timestamp}-${i}`} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">{fmtTime(r.timestamp)}</td>
                    <td className="py-2.5 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">{r.epc}</td>
                    <td className="py-2.5 px-3 text-accent whitespace-nowrap">{r.antennaId}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                      {r.rssiDbm !== null ? `${r.rssiDbm} dBm` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{r.count ?? '—'}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">{r.serialno}</td>
                  </tr>
                ))}
                {historicalRfidRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No RFID readings match these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div tabIndex={0} role="region" aria-label="Event results" className="max-h-[380px] overflow-auto rounded-lg border border-slate-200">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-3">Tote ID</th>
                  <th className="py-2.5 px-3">EPC (UHF)</th>
                  <th className="py-2.5 px-3">Direction</th>
                  <th className="py-2.5 px-3">Decision</th>
                  <th className="py-2.5 px-3 text-right">Confidence</th>
                  <th className="py-2.5 px-3">Evidence</th>
                  <th className="py-2.5 px-4 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((ev) => {
                  const isSelected = selectedEvent?.id === ev.id;
                  const isVerified = ev.disposition === 'ACCEPTED';
                  const isRejected = ev.disposition === 'REJECTED';
                  return (
                    <tr
                      key={ev.id}
                      onClick={() => setSelectedEventId(ev.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-accent-tint/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-4 text-slate-700 tabular-nums whitespace-nowrap">
                        {fmtTime(ev.timestamp)}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {ev.toteId}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap" title={ev.epc}>
                        {fmtShortEpc(ev.epc)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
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
                          ) : isRejected ? (
                            <XCircle className="w-3.5 h-3.5 text-red-600" />
                          ) : null}
                          {decisionLabel(ev.disposition)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">
                        {ev.predictionBasis !== 'TRAINED_GBDT' ? '—' : (() => {
                          const bandMeta = ev.confidenceBand ? formatConfidenceBand(ev.confidenceBand) : null;
                          return (
                            <div className="inline-flex items-center gap-2 justify-end">
                              {bandMeta && (
                                <span className={`px-1.5 py-0.5 rounded border text-caption font-sans font-semibold ${bandMeta.cls}`}>
                                  {bandMeta.label}
                                </span>
                              )}
                              <span>{(ev.calibratedConfidence * 100).toFixed(1)}%</span>
                            </div>
                          );
                        })()}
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
                          className="p-1 rounded text-accent hover:bg-accent-tint/70"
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
                        ? 'No live events to display. Check device connections.'
                        : 'No events match these filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Bottom Event Evidence Strip */}
        {tab !== 'HISTORY_RFID' && selectedEvent && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900">
                Decision details · <span className="tabular-nums">{selectedEvent.toteId}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-caption tabular-nums text-slate-500">
                  Decision {selectedEvent.inferenceLatencyMs.toFixed(2)} ms · Total{' '}
                  {selectedEvent.endToEndLatencyMs.toFixed(1)} ms
                </span>
                {matchingException && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={resolving}
                      onClick={() => handleResolve('VERIFIED_CROSSING')}
                      className="px-2.5 py-1 text-caption font-medium rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Verify Crossing
                    </button>
                    <button
                      type="button"
                      disabled={resolving}
                      onClick={() => handleResolve('CONFIRMED_STRAY')}
                      className="px-2.5 py-1 text-caption font-medium rounded border border-red-300 text-red-700 bg-white hover:bg-red-50 disabled:opacity-50"
                    >
                      Confirm Stray
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="text-xs">
              <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Sensor readings</span>
                  <span className="tabular-nums text-caption font-semibold text-slate-900">
                    Overall {(selectedEvent.reliability.overallScore * 100).toFixed(0)}%
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-caption">
                  {[
                    {
                      label: 'RF Signal',
                      score: selectedEvent.reliability.rssiStability,
                      available: true,
                      color: 'bg-accent',
                    },
                    {
                      label: 'BLE Motion',
                      score: selectedEvent.reliability.bleFreshnessScore,
                      available:
                        selectedEvent.reliability.bleMotionAvailable !== false &&
                        selectedEvent.features.blePacketFreshnessSec < 999,
                      color: 'bg-sky-500',
                    },
                    {
                      label: 'EPC–BLE Map',
                      score: selectedEvent.reliability.epcBleMappingScore,
                      available: selectedEvent.reliability.epcBleMappingScore > 0,
                      color: 'bg-indigo-500',
                    },
                    {
                      label: 'IR Gate',
                      score: selectedEvent.reliability.irAvailabilityScore,
                      available: selectedEvent.reliability.irAvailabilityScore > 0,
                      color: 'bg-emerald-600',
                    },
                  ].map((item) => (
                    <div key={item.label} className="space-y-1">
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-600">{item.label}</span>
                        <span className="text-slate-900 font-semibold">
                          {item.available ? `${Math.round(item.score * 100)}%` : 'N/A'}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-sm bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full ${item.available ? item.color : 'bg-slate-300'}`}
                          style={{ width: item.available ? `${Math.round(item.score * 100)}%` : '0%' }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                <Radio className="w-4 h-4 text-accent shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">RFID</div>
                  <div className="text-slate-500">
                    {selectedEvent.features.readCount} Reads · {Math.round(selectedEvent.features.rssiMeanDbm)} dBm
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                <Bluetooth className="w-4 h-4 text-accent shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">BLE Motion</div>
                  <div className="text-slate-500">
                    {selectedEvent.reliability.bleMotionAvailable === false ||
                    selectedEvent.features.blePacketFreshnessSec >= 999
                      ? 'Motion data unavailable'
                      : `${selectedEvent.features.bleMotionEnergy > 0.12 ? 'Moving' : 'Stationary'} (${selectedEvent.features.bleMotionEnergy.toFixed(2)} g)`}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center gap-3">
                <DoorOpen className="w-4 h-4 text-slate-600 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-900">IR Gate</div>
                  <div className="text-slate-500">
                    {selectedEvent.features.irGateConfirmed > 0
                      ? selectedEvent.direction === 'OUTBOUND'
                        ? '2 → 1 (OUT)'
                        : '1 → 2 (IN)'
                      : 'No passage recorded'}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      selectedEvent.disposition === 'ACCEPTED'
                        ? 'text-emerald-600'
                        : selectedEvent.disposition === 'REJECTED'
                          ? 'text-red-600'
                          : 'text-amber-600'
                    }`}
                  />
                  <div>
                    <div className="font-semibold text-slate-900">Decision</div>
                    <div className="text-slate-600">
                      {decisionLabel(selectedEvent.disposition)}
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
