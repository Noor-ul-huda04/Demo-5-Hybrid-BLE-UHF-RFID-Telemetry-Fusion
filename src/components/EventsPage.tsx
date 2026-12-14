import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  XCircle,
} from 'lucide-react';
import type { DashboardSnapshot, FusionPrediction } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { decisionLabel, formatConfidenceScore, isScoredDecision } from '../lib/fusionMetrics.ts';
import { EventDetails } from './EventDetails.tsx';
import { SearchField } from './SearchField.tsx';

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
  return 'N/A';
}

function fmtEvidenceSource(p: FusionPrediction): string {
  const parts = p.features.readCount > 0 ? ['RFID'] : [];
  const bleOk = p.reliability.bleMotionAvailable !== false && p.features.blePacketFreshnessSec < 999;
  if (bleOk) {
    parts.push('BLE');
  }
  if (p.features.irGateConfirmed > 0) {
    parts.push('IR');
  }
  return parts.join(' + ') || 'N/A';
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
  const eventDetailsRef = useRef<HTMLElement>(null);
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
              Saved RFID history
            </span>
          )}
        </div>

        {/* Filters Toolbar */}
        <div className="warehouse-toolbar justify-between">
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
                <option value="ALL">All time</option>
                <option value="CUSTOM">Custom range</option>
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
                  <option value="ALL">All directions</option>
                  <option value="INBOUND">Inbound</option>
                  <option value="OUTBOUND">Outbound</option>
                  <option value="NONE">Stationary</option>
                </select>

                <select
                  aria-label="Location"
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  className="warehouse-field"
                >
                  <option value="ALL">All locations</option>
                  <option value="PORTAL_TRANSIT">Portal transit</option>
                  <option value="DOCK_STAGING">Dock door</option>
                  <option value="AISLE_OUTBOUND">Outbound aisle</option>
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
            <table className="warehouse-table">
              <thead className="sticky top-0">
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
                      {r.rssiDbm !== null ? `${r.rssiDbm} dBm` : 'N/A'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">{r.count ?? 'N/A'}</td>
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
            <table className="warehouse-table">
              <thead className="sticky top-0">
                <tr>
                  <th className="py-2.5 px-4">Time</th>
                  <th className="py-2.5 px-3">Tote ID</th>
                  <th className="py-2.5 px-3">EPC (UHF)</th>
                  <th className="py-2.5 px-3">Direction</th>
                  <th className="py-2.5 px-3">Decision</th>
                  <th className="py-2.5 px-3 text-right" title="Estimated confidence in this event’s classification">Confidence</th>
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
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                        <span className={isScoredDecision(ev) ? 'rounded-md bg-selected px-2 py-1 font-semibold text-action' : 'px-2 text-slate-600'}>
                          {formatConfidenceScore(ev)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {fmtEvidenceSource(ev)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={`Inspect ${ev.toteId}`}
                          aria-controls="event-details"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEventId(ev.id);
                            window.requestAnimationFrame(() => eventDetailsRef.current?.focus());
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

      </div>
      {!isHistory && selectedEvent && (
        <EventDetails
          event={selectedEvent}
          panelRef={eventDetailsRef}
          reviewPending={matchingException !== null}
          resolving={resolving}
          onResolve={handleResolve}
        />
      )}
    </div>
  );
};
