import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Download,
  MapPin,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Server,
  Upload,
  X,
} from 'lucide-react';
import { SearchField } from './SearchField.tsx';
import { InventoryActivityChart } from './InventoryActivityChart.tsx';
import { MetricCard } from './MetricCard.tsx';
import type { DashboardSnapshot, DemoPackageMove, ToteEditInput, TotePackage, ToteRecord } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { gatewayObservedBleIds, gatewayRfidDetections, getLiveToteMotion, MAX_LIVE_TOTE_PACKAGES, registeredPackagesByEpc, TOTE_LOCATION_LABELS as LOCATION_LABELS, visibleToteId } from '../lib/liveRfid.ts';
import { TotePackageEditor, type TotePackageDraft } from './TotePackageEditor.tsx';
import { AssignPackageDialog } from './AssignPackageDialog.tsx';

function fmtTime(iso: string | null): string {
  if (!iso) return 'N/A';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

function fmtShortEpc(epc: string): string {
  if (epc.length <= 18) return epc;
  return `${epc.slice(0, 8)}...${epc.slice(-6)}`;
}

export const InventoryPage: React.FC<{
  snapshot: DashboardSnapshot;
  initialSearch?: string;
  onAddComponent: (payload: {
    componentId: string;
    componentName: string;
    epc: string;
    barcodeQr: string;
    bleDeviceId: string;
    location: ToteRecord['currentLocation'];
    packages?: TotePackage[];
    sourceMode?: ToteRecord['sourceMode'];
    demoMove?: DemoPackageMove;
  }) => Promise<void>;
  onAssignDetected: (selection: { epc: string; name: string; toteId: string; sourceMode: ToteRecord['sourceMode']; fromToteId?: string }) => Promise<{ assignedToteId: string }>;
  onUpdateTote: (toteId: string, payload: ToteEditInput) => Promise<void>;
  onInspectEvents: (toteId: string) => void;
}> = ({ snapshot, initialSearch = '', onAddComponent, onAssignDetected, onUpdateTote, onInspectEvents }) => {
  const { downloadWithAuth } = useAuth();
  const [search, setSearch] = useState(initialSearch);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [detailTote, setDetailTote] = useState<ToteRecord | null>(null);

  const [showToteForm, setShowToteForm] = useState(false);
  const [editingTote, setEditingTote] = useState<ToteRecord | null>(null);
  const [demoMove, setDemoMove] = useState<DemoPackageMove>();
  const [saveStatus, setSaveStatus] = useState('');
  const [assignmentRequest, setAssignmentRequest] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [toteId, setToteId] = useState('');
  const [componentName, setComponentName] = useState('');
  const [bleDeviceId, setBleDeviceId] = useState('');
  const [location, setLocation] = useState<ToteRecord['currentLocation'] | ''>('');
  const [formSource, setFormSource] = useState<ToteRecord['sourceMode']>('SIMULATED');
  const [packageDrafts, setPackageDrafts] = useState<TotePackageDraft[]>([]);
  const nextPackageKey = useRef(0);

  const [importCsv, setImportCsv] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearch) setSearch(initialSearch);
  }, [initialSearch]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        if (assignmentRequest !== null) {
          setAssignmentRequest(null);
          return;
        }
        setShowToteForm(false);
        setShowImportModal(false);
        setDetailTote(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assignmentRequest, submitting]);

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const sourceMode = isLive ? 'LIVE_HARDWARE' : 'SIMULATED';
  const detections = useMemo(() => gatewayRfidDetections(snapshot.liveGateway), [snapshot.liveGateway]);
  const readingTimes = useMemo(() => {
    if (isLive) return new Map([...detections].map(([epc, read]) => [epc, read.timestamp]));
    const simulatedReads = new Map<string, string>();
    for (const read of snapshot.rfidObservations) {
      if (read.sourceMode !== 'SIMULATED') continue;
      const epc = read.epc.toUpperCase();
      if (read.timestamp > (simulatedReads.get(epc) ?? '')) simulatedReads.set(epc, read.timestamp);
    }
    return simulatedReads;
  }, [isLive, detections, snapshot.rfidObservations]);
  const toteEpcs = (tote: ToteRecord) => (tote.packages ?? [tote]).map(({ epc }) => epc.toUpperCase());
  const visibleTotes = isLive ? snapshot.totes.filter((tote) => toteEpcs(tote).some((epc) => detections.has(epc))) : snapshot.totes;
  const representedEpcs = new Set(visibleTotes.flatMap(toteEpcs));
  const gatewayOnlyEpcs = isLive ? [...detections.keys()].filter((epc) => !representedEpcs.has(epc)) : [];
  const displayId = visibleToteId;
  const registeredTotes = isLive ? visibleTotes.filter((tote) => displayId(tote)) : visibleTotes;
  const isLiveForm = formSource === 'LIVE_HARDWARE';
  const canSavePackageCount = packageDrafts.length >= 1 && packageDrafts.length <= MAX_LIVE_TOTE_PACKAGES;
  const availableEpcs = useMemo(() => {
    if (!showToteForm || !isLiveForm) return [];
    const epcs = new Set(detections.keys());
    for (const tote of snapshot.totes) {
      if (tote.toteId === editingTote?.toteId) {
        for (const { epc } of tote.packages ?? []) epcs.add(epc.toUpperCase());
      } else if (visibleToteId(tote)) {
        for (const { epc } of tote.packages ?? [tote]) epcs.delete(epc.toUpperCase());
      }
    }
    return [...epcs].sort();
  }, [showToteForm, isLiveForm, detections, snapshot.totes, editingTote?.toteId]);
  const assignments = useMemo(() => registeredPackagesByEpc(snapshot.totes, sourceMode), [snapshot.totes, sourceMode]);
  const reservedEpcs = showToteForm ? new Set(packageDrafts.map(({ epc }) => epc.toUpperCase())) : new Set<string>();
  const assignableEpcs = [...detections.keys()].filter((epc) => !assignments.has(epc) && !reservedEpcs.has(epc)).sort();
  const destinationTotes = snapshot.totes
    .filter((tote) => tote.sourceMode === sourceMode && displayId(tote) && tote.packages?.length && (!showToteForm || tote.toteId !== editingTote?.toteId))
    .sort((a, b) => (displayId(a) ?? '').localeCompare(displayId(b) ?? '', undefined, { numeric: true }));
  const availableBleIds = useMemo(() => {
    if (!showToteForm || !isLiveForm) return [];
    const ids = gatewayObservedBleIds(snapshot.liveGateway);
    for (const tote of snapshot.totes) {
      if (tote.toteId === editingTote?.toteId && tote.bleDeviceId) ids.add(tote.bleDeviceId);
      else if (displayId(tote)) ids.delete(tote.bleDeviceId);
    }
    return [...ids].sort();
  }, [showToteForm, isLiveForm, snapshot.liveGateway, snapshot.totes, editingTote?.toteId]);
  const movementByTote = new Map(snapshot.monitoring?.movement?.map(({ toteId, state }) => [toteId, state]));
  const movement = (t: ToteRecord): ReturnType<typeof getLiveToteMotion> => {
    if (isLive) {
      return getLiveToteMotion(snapshot, t.bleDeviceId);
    }
    const state = movementByTote.get(t.toteId);
    if (state === 'MOVING') return { status: 'Moving' };
    if (state === 'STATIONARY') return { status: 'Stationary' };
    return { status: 'Checking movement' };
  };
  const locationLabel = (tote: ToteRecord) => isLive && !displayId(tote) && !tote.lastVerifiedCrossingAt
    ? 'Unknown'
    : LOCATION_LABELS[tote.currentLocation];
  const toteMotion = new Map(visibleTotes.map((tote) => [tote.toteId, movement(tote)]));
  const getMotion = (tote: ToteRecord) => toteMotion.get(tote.toteId) ?? movement(tote);
  const movingCount = registeredTotes.filter((tote) => getMotion(tote).status === 'Moving').length;
  const stationaryCount = registeredTotes.filter((tote) => getMotion(tote).status === 'Stationary').length;
  const detailMotion = isLive && detailTote
    ? getMotion(snapshot.totes.find((tote) => tote.toteId === detailTote.toteId) ?? detailTote)
    : null;
  const dockLocations = [LOCATION_LABELS.DOCK_STAGING, LOCATION_LABELS.PORTAL_TRANSIT];
  const dockCount = registeredTotes.filter((tote) => dockLocations.includes(locationLabel(tote))).length;
  const rackCount = registeredTotes.filter((tote) => locationLabel(tote) === LOCATION_LABELS.STEEL_RACK_2_5M).length;

  const filtered = (() => {
    const q = search.trim().toLowerCase();
    if (!q) return visibleTotes;
    return visibleTotes.filter(
      (t) =>
        t.toteId.toLowerCase().includes(q) ||
        Boolean(displayId(t)?.toLowerCase().includes(q)) ||
        (!isLive && t.epc.toLowerCase().includes(q)) ||
        (t.packages ?? [t]).some(({ epc }) => (!isLive || detections.has(epc.toUpperCase())) && epc.toLowerCase().includes(q)) ||
        t.packages?.some(({ epc, name }) => (!isLive || detections.has(epc.toUpperCase())) && name.toLowerCase().includes(q)) ||
        t.bleDeviceId.toLowerCase().includes(q) ||
        t.componentName.toLowerCase().includes(q)
    );
  })();
  const matchingGatewayOnlyEpcs = gatewayOnlyEpcs.filter((epc) => epc.toLowerCase().includes(search.trim().toLowerCase()));
  const matchingTotes = isLive ? filtered.filter((tote) => displayId(tote)) : filtered;
  const matchingUnassigned = filtered.length - matchingTotes.length + matchingGatewayOnlyEpcs.length;

  const allChecked = filtered.length > 0 && filtered.every((t) => selectedIds[t.toteId]);

  const toggleAll = () => {
    if (allChecked) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const t of filtered) next[t.toteId] = true;
      setSelectedIds(next);
    }
  };

  const openToteForm = (tote: ToteRecord | null, detectedEpc = '', packageName = '', fromToteId?: string) => {
    const hasLabel = tote && displayId(tote);
    setDetailTote(null);
    setEditingTote(tote);
    setDemoMove(fromToteId ? { epc: detectedEpc, fromToteId } : undefined);
    setFormSource(sourceMode);
    setFormError(null);
    setSaveStatus('');
    setAssignmentRequest(null);
    setToteId(tote ? displayId(tote) ?? '' : '');
    setComponentName(hasLabel ? tote.componentName : '');
    setBleDeviceId(tote?.bleDeviceId ?? '');
    setLocation(hasLabel || tote?.lastVerifiedCrossingAt ? tote.currentLocation : isLive ? '' : 'DOCK_STAGING');
    setPackageDrafts((tote?.packages ?? [{ name: hasLabel ? tote.componentName : packageName, epc: tote?.epc ?? detectedEpc }])
      .map((pkg) => ({ ...pkg, epc: pkg.epc.toUpperCase(), key: nextPackageKey.current++ })));
    setShowToteForm(true);
  };

  const handleToteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSavePackageCount) return;
    setFormError(null);
    if (!location) {
      setFormError('Select a tote location.');
      return;
    }
    setSubmitting(true);
    try {
      const packages = packageDrafts.map(({ epc, name }) => ({ epc: epc.trim().toUpperCase(), name: name.trim() }));
      const values = {
        componentName: componentName.trim(),
        epc: packages[0].epc,
        bleDeviceId: bleDeviceId.trim(),
        location,
        packages,
        sourceMode: formSource,
      };
      if (editingTote) {
        await onUpdateTote(editingTote.toteId, {
          ...values,
          assignedToteId: toteId.trim(),
          sourceMode: editingTote.sourceMode,
        });
        setSaveStatus(`Saved changes to ${toteId.trim()}.`);
      } else {
        await onAddComponent({ ...values, componentId: toteId.trim(), barcodeQr: `QR-${toteId.trim()}`, demoMove });
        setSaveStatus(`Added ${toteId.trim()}.`);
      }
      setShowToteForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save the tote.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportStatus(null);
    setSubmitting(true);
    let added = 0;
    try {
      const lines = importCsv
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const [id, name, tagEpc, ble, loc] = line.split(',').map((s) => s.trim());
        if (!id || !tagEpc) continue;
        const validLocation = Object.hasOwn(LOCATION_LABELS, loc ?? '');
        if (isLive && (!name || !ble || !validLocation)) {
          throw new Error(`Enter a product name, detected BLE ID, and valid location for ${id}.`);
        }
        await onAddComponent({
          componentId: id,
          componentName: name || id,
          epc: tagEpc,
          barcodeQr: `QR-${id}`,
          bleDeviceId: ble || '',
          location: validLocation ? loc as ToteRecord['currentLocation'] : 'DOCK_STAGING',
          sourceMode: isLive ? 'LIVE_HARDWARE' : 'SIMULATED',
        });
        added += 1;
      }
      setImportStatus(`Imported ${added} tote record${added === 1 ? '' : 's'}.`);
      setTimeout(() => setShowImportModal(false), 900);
    } catch (err) {
      setImportStatus(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setSubmitting(false);
    }
  };

  const assignToTote = async (selection: { epc: string; name: string; toteId: string; fromToteId?: string }) => {
    setSubmitting(true);
    setSaveStatus('');
    try {
      const { assignedToteId } = await onAssignDetected({ ...selection, sourceMode });
      setSaveStatus(selection.fromToteId ? `Package moved to ${assignedToteId}.` : `Package assigned to ${assignedToteId}.`);
      setAssignmentRequest(null);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="warehouse-stack">
      {/* Top Action Toolbar */}
      <div className="warehouse-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="w-full sm:min-w-56 sm:max-w-96 sm:flex-1">
          <SearchField
            label="Search inventory"
            value={search}
            onChange={setSearch}
            placeholder="Search by tote, package, or EPC"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button type="button" disabled={submitting} onClick={() => setAssignmentRequest('')} className="warehouse-secondary">
            Assign package
          </button>
          <button
            type="button"
            onClick={() => openToteForm(null)}
            className="warehouse-primary inline-flex min-h-10 items-center gap-1.5 px-2.5 text-xs whitespace-nowrap sm:px-3.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Add tote
          </button>
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="warehouse-secondary gap-1.5 px-2.5 whitespace-nowrap sm:px-3.5"
          >
            <Upload className="w-3.5 h-3.5" />
            Import
          </button>
          <button
            type="button"
            onClick={() => void downloadWithAuth(
              isLive ? '/api/export?dataset=live_rfid_inventory&format=csv' : '/api/export?dataset=totes&format=csv',
              isLive ? 'live_rfid_inventory.csv' : 'demo5_totes.csv',
            )}
            className="warehouse-secondary gap-1.5 px-2.5 whitespace-nowrap sm:px-3.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
        </div>
      </div>

      <dl
        className="warehouse-metric-grid"
        data-layout="inventory-row"
        tabIndex={0}
        aria-label="Inventory summary"
      >
        <MetricCard label={isLive ? 'Totes detected' : 'Total totes'} value={registeredTotes.length} icon={Box} />
        <MetricCard label="Packages" value={isLive ? detections.size : assignments.size} icon={Box} />
        <MetricCard label="Moving" value={movingCount} icon={PlayCircle} tone="green" />
        <MetricCard label="Stationary" value={stationaryCount} icon={PauseCircle} tone="neutral" />
        <MetricCard label="At the dock door" value={dockCount} icon={MapPin} />
        <MetricCard label="On the rack" value={rackCount} icon={Server} tone="gold" />
      </dl>

      <InventoryActivityChart
        totes={matchingTotes}
        predictions={snapshot.predictions}
        inventoryChanges={snapshot.inventoryChanges}
        locationLabel={locationLabel}
        toteLabel={(tote) => displayId(tote) ?? tote.epc}
        onInspectTote={setDetailTote}
      />

      <div className="warehouse-panel warehouse-card space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="inventory-list-title" className="warehouse-section-title">{isLive ? 'RFID detections' : 'Tote list'}</h2>
          <span className="text-caption text-slate-600 tabular-nums">
            {matchingTotes.length.toLocaleString()} {matchingTotes.length === 1 ? 'tote' : 'totes'}
            {matchingUnassigned > 0 && ` · ${matchingUnassigned.toLocaleString()} unassigned ${matchingUnassigned === 1 ? 'tag' : 'tags'}`}
          </span>
        </div>
        {saveStatus && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{saveStatus}</p>}
        <div tabIndex={0} role="region" aria-labelledby="inventory-list-title" className="warehouse-table-frame max-h-[540px]">
          <table className="warehouse-table">
            <thead>
              <tr>
                <th className="py-2.5 px-4 w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all totes"
                    checked={allChecked}
                    onChange={toggleAll}
                    className="rounded border-slate-300"
                  />
                </th>
                <th className="py-2.5 px-3">Tote ID</th>
                <th className="py-2.5 px-3">Packages</th>
                <th className="py-2.5 px-3">Assigned BLE ID</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Assigned location</th>
                <th className="py-2.5 px-3">Last RFID reading</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((item) => {
                const { status, detail } = getMotion(item);
                const isMoving = status === 'Moving';
                const timestamps = toteEpcs(item).flatMap((epc) => {
                  const timestamp = readingTimes.get(epc);
                  return timestamp ? [timestamp] : [];
                }).sort();
                const displayedTime = timestamps.at(-1) ?? null;

                return (
                  <tr key={item.toteId} className="transition-colors hover:bg-slate-50 has-checked:bg-emerald-50 motion-reduce:transition-none">
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        aria-label={`Select ${displayId(item) ?? item.epc}`}
                        checked={Boolean(selectedIds[item.toteId])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [item.toteId]: e.target.checked }))
                        }
                        className="rounded border-slate-300"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                      <div>{displayId(item) ?? 'Unassigned'}</div>
                      <div className="text-caption text-slate-500 truncate max-w-[180px]">
                        {displayId(item) ? item.componentName : 'RFID tag detected'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {item.packages ? (
                        <>
                          <button type="button" className="font-medium text-action hover:underline" onClick={() => setDetailTote(item)}>
                            {item.packages.length} assigned
                          </button>
                          <div className="text-caption text-slate-600">{timestamps.length} detected</div>
                        </>
                      ) : <span className="font-mono" title={item.epc}>{isLive ? item.epc : fmtShortEpc(item.epc)}</span>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{item.bleDeviceId || 'Unpaired'}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          isMoving ? 'text-emerald-700' : status === 'Stationary' ? 'text-slate-700' : 'text-amber-700'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${isMoving ? 'bg-emerald-600' : status === 'Stationary' ? 'bg-slate-500' : 'bg-amber-500'}`}
                        />
                        {status}
                      </span>
                      {detail && <div className="mt-0.5 max-w-40 whitespace-normal text-caption text-slate-600">{detail}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                      {locationLabel(item)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                      {fmtTime(displayedTime)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={isLive && !displayId(item) ? `Assign ${item.epc} to a tote` : `Edit ${displayId(item) ?? item.epc}`}
                          onClick={() => isLive && !displayId(item) ? setAssignmentRequest(item.epc.toUpperCase()) : openToteForm(item)}
                          className="warehouse-icon-action"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`View events for ${displayId(item) ?? item.epc}`}
                          onClick={() => onInspectEvents(displayId(item) ?? item.epc)}
                          className="warehouse-icon-action"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {matchingGatewayOnlyEpcs.map((epc) => (
                <tr key={epc} className="hover:bg-slate-50">
                  <td />
                  <td className="py-2.5 px-3 font-medium">Unassigned</td>
                  <td className="py-2.5 px-3 font-mono">{epc}</td>
                  <td className="py-2.5 px-3">Unpaired</td>
                  <td className="py-2.5 px-3">Unknown</td>
                  <td className="py-2.5 px-3">Unknown</td>
                  <td className="py-2.5 px-3">{fmtTime(detections.get(epc)?.timestamp ?? null)}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button type="button" aria-label={`Assign ${epc} to a tote`} onClick={() => setAssignmentRequest(epc)} className="warehouse-icon-action">
                      <Pencil className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && matchingGatewayOnlyEpcs.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    {search.trim() ? 'No results match your search.' : isLive ? 'No RFID detections available from the reader.' : 'No totes to display.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {assignmentRequest !== null && (
        <AssignPackageDialog
          initialEpc={assignmentRequest}
          epcs={assignableEpcs}
          totes={destinationTotes}
          simulated={!isLive}
          onAssign={assignToTote}
          onCreate={(tag, name, fromToteId) => openToteForm(null, tag, name, fromToteId)}
          onClose={() => setAssignmentRequest(null)}
          submitting={submitting}
        />
      )}

      {showToteForm && assignmentRequest === null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="tote-form-title" className="warehouse-panel max-h-[90dvh] max-w-md w-full overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 id="tote-form-title" className="warehouse-subsection-title">{editingTote ? 'Edit tote' : 'Add a tote'}</h3>
              <button type="button" aria-label="Close tote form" disabled={submitting} onClick={() => setShowToteForm(false)} className="text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>
            {formError && (
              <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{formError}</div>
            )}
            {saveStatus && <p role="status" className="text-xs text-emerald-700">{saveStatus}</p>}
            <form onSubmit={handleToteSubmit} className="space-y-3 text-xs">
              <div>
                <label htmlFor="tote-id" className="block font-medium text-slate-700 mb-1">Tote ID *</label>
                <input
                  id="tote-id"
                  autoFocus
                  required
                  type="text"
                  value={toteId}
                  onChange={(e) => setToteId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label htmlFor="tote-name" className="block font-medium text-slate-700 mb-1">Product name *</label>
                <input
                  id="tote-name"
                  required
                  type="text"
                  value={componentName}
                  onChange={(e) => setComponentName(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="tote-ble" className="block font-medium text-slate-700 mb-1">BLE ID{isLiveForm ? ' *' : ''}</label>
                  {isLiveForm ? (
                    <select id="tote-ble" required value={bleDeviceId} onChange={(e) => setBleDeviceId(e.target.value)} className="warehouse-field w-full">
                      <option value="">{availableBleIds.length ? 'Select a detected beacon' : 'No detected beacons available'}</option>
                      {availableBleIds.map((id) => <option key={id} value={id}>{id}</option>)}
                    </select>
                  ) : (
                    <input id="tote-ble" type="text" value={bleDeviceId} onChange={(e) => setBleDeviceId(e.target.value)} className="warehouse-field w-full" />
                  )}
                </div>
                <div>
                  <label htmlFor="tote-location" className="block font-medium text-slate-700 mb-1">Location</label>
                  <select
                    id="tote-location"
                    required
                    value={location}
                    onChange={(e) => setLocation(e.target.value as ToteRecord['currentLocation'] | '')}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                  >
                    <option value="" disabled>Select location</option>
                    {Object.entries(LOCATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
              </div>
                <TotePackageEditor
                  packages={packageDrafts}
                  availableEpcs={availableEpcs}
                  simulated={!isLiveForm}
                  onChange={(key, changes) => setPackageDrafts((current) => current.map((pkg) => pkg.key === key ? { ...pkg, ...changes } : pkg))}
                  onAdd={() => {
                    if (packageDrafts.length >= MAX_LIVE_TOTE_PACKAGES) {
                      setAssignmentRequest('');
                      return;
                    }
                    const key = nextPackageKey.current++;
                    setPackageDrafts((current) => current.length < MAX_LIVE_TOTE_PACKAGES ? [...current, { key, name: '', epc: '' }] : current);
                  }}
                  onRemove={(key) => setPackageDrafts((current) => current.filter((pkg) => pkg.key !== key))}
                />
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowToteForm(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !canSavePackageCount}
                  className="px-4 py-2 rounded-lg bg-action text-white font-medium hover:bg-action-hover disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : editingTote ? 'Save changes' : 'Save tote'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="warehouse-panel max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="warehouse-subsection-title">Import totes</h3>
              <button type="button" onClick={() => setShowImportModal(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleBulkImport} className="space-y-3 text-xs">
              <div className="text-slate-600">Columns: Tote ID, product name, EPC, BLE ID, location</div>
              <textarea
                rows={4}
                value={importCsv}
                onChange={(e) => setImportCsv(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-3 text-xs"
              />
              {importStatus && <div className="text-emerald-700 font-medium">{importStatus}</div>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-action text-white font-medium"
                >
                  Import Rows
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tote Detail Drawer Modal */}
      {detailTote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="warehouse-panel max-h-[90dvh] max-w-md w-full overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="warehouse-subsection-title">{displayId(detailTote) ?? 'Unassigned RFID tag'}</h3>
                <div className="text-xs text-slate-500">{detailTote.componentName}</div>
              </div>
              <button type="button" onClick={() => setDetailTote(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              {!detailTote.packages && <div>
                <div className="text-slate-500">UHF EPC</div>
                <div className="font-mono text-slate-900 break-all">{detailTote.epc}</div>
              </div>}
              <div>
                <div className="text-slate-500">BLE Sensor</div>
                <div className="break-all text-slate-900">{detailTote.bleDeviceId || 'Unpaired'}</div>
                {detailMotion && <p className="mt-1 text-caption text-slate-600">{detailMotion.status}{detailMotion.detail && ` · ${detailMotion.detail}`}</p>}
              </div>
              <div>
                <div className="text-slate-500">Crossings / Strays</div>
                <div className="text-slate-900">
                  {detailTote.crossingCount} verified · {detailTote.strayReadCount} stray
                </div>
              </div>
              <div>
                <div className="text-slate-500">Reliability</div>
                <div className="text-slate-900">{(detailTote.reliabilityScore * 100).toFixed(1)}%</div>
              </div>
            </div>
            {detailTote.packages && (
              <section className="space-y-2" aria-label="Packages in this tote">
                <h4 className="font-semibold text-sm">{isLive ? 'Assigned packages' : 'Packages'}</h4>
                <ul className="divide-y divide-outline rounded-lg border border-outline">
                  {detailTote.packages.map(({ name, epc }) => (
                    <li key={epc} className="px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-medium">{name}</span>
                        <span className="text-slate-600">{readingTimes.has(epc.toUpperCase()) ? 'Detected' : 'Not seen'}</span>
                      </div>
                      <div className="mt-1 break-all font-mono text-slate-600">{epc}</div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const id = displayId(detailTote) ?? detailTote.epc;
                  setDetailTote(null);
                  onInspectEvents(id);
                }}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-action text-white hover:bg-action-hover"
              >
                View events for {displayId(detailTote) ?? detailTote.epc}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
