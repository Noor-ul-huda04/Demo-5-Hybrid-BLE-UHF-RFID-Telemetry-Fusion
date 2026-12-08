import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Download,
  MapPin,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  Server,
  Upload,
  X,
} from 'lucide-react';
import type { DashboardSnapshot, ToteRecord } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString('en-US', { hour12: false });
}

function fmtShortEpc(epc: string): string {
  if (epc.length <= 18) return epc;
  return `${epc.slice(0, 8)}...${epc.slice(-6)}`;
}

const LOCATION_LABELS: Record<ToteRecord['currentLocation'], string> = {
  PORTAL_TRANSIT: 'Dock Portal',
  DOCK_STAGING: 'Dock Portal',
  AISLE_OUTBOUND: 'Outbound Bay',
  STEEL_RACK_2_5M: 'Rack A',
};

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
  }) => Promise<void>;
  onInspectEvents: (toteId: string) => void;
}> = ({ snapshot, initialSearch = '', onAddComponent, onInspectEvents }) => {
  const { downloadWithAuth } = useAuth();
  const [search, setSearch] = useState(initialSearch);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [detailTote, setDetailTote] = useState<ToteRecord | null>(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [toteId, setToteId] = useState('');
  const [componentName, setComponentName] = useState('');
  const [epc, setEpc] = useState('');
  const [bleDeviceId, setBleDeviceId] = useState('');
  const [location, setLocation] = useState<ToteRecord['currentLocation']>('DOCK_STAGING');

  const [importCsv, setImportCsv] = useState(
    'Tote-201,Composite Assembly Crate,E28011606000020500000201,BLE-201,DOCK_STAGING'
  );
  const [importStatus, setImportStatus] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearch) setSearch(initialSearch);
  }, [initialSearch]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAddModal(false);
        setShowImportModal(false);
        setDetailTote(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const movingCount = useMemo(() => {
    return snapshot.totes.filter((t) => {
      const b = snapshot.bleBeacons.find((x) => x.toteId === t.toteId);
      return (
        t.zoneRole === 'MOVING_CART' ||
        t.handlingStatus === 'IN_TRANSIT' ||
        (b && b.hasImu !== false && b.connectionStatus === 'CONNECTED' && b.motionEnergy > 0.14)
      );
    }).length;
  }, [snapshot.totes, snapshot.bleBeacons]);

  const stationaryCount = Math.max(0, snapshot.totes.length - movingCount);
  const dockCount = snapshot.totes.filter(
    (t) => t.currentLocation === 'DOCK_STAGING' || t.currentLocation === 'PORTAL_TRANSIT'
  ).length;
  const rackCount = snapshot.totes.filter((t) => t.currentLocation === 'STEEL_RACK_2_5M').length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return snapshot.totes;
    return snapshot.totes.filter(
      (t) =>
        t.toteId.toLowerCase().includes(q) ||
        t.epc.toLowerCase().includes(q) ||
        t.bleDeviceId.toLowerCase().includes(q) ||
        t.componentName.toLowerCase().includes(q)
    );
  }, [snapshot.totes, search]);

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

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      await onAddComponent({
        componentId: toteId.trim(),
        componentName: componentName.trim() || `Tote ${toteId.trim()}`,
        epc: epc.trim(),
        barcodeQr: `QR-${toteId.trim()}`,
        bleDeviceId: bleDeviceId.trim() || `BLE-${toteId.trim()}`,
        location,
      });
      setShowAddModal(false);
      setToteId('');
      setComponentName('');
      setEpc('');
      setBleDeviceId('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to add tote');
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
        await onAddComponent({
          componentId: id,
          componentName: name || id,
          epc: tagEpc,
          barcodeQr: `QR-${id}`,
          bleDeviceId: ble || `BLE-${id}`,
          location:
            loc === 'STEEL_RACK_2_5M' || loc === 'PORTAL_TRANSIT' || loc === 'AISLE_OUTBOUND'
              ? loc
              : 'DOCK_STAGING',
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

  return (
    <div className="space-y-4">
      {/* Top Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Tote ID, EPC, BLE ID..."
            className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-64"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1D6FE8] text-white hover:bg-[#175AC0] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Tote
          </button>
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Import
          </button>
          <button
            type="button"
            onClick={() => void downloadWithAuth('/api/export?dataset=totes&format=csv', 'demo5_totes.csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
        </div>
      </div>

      {/* 5 Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#1D6FE8] flex items-center justify-center shrink-0">
            <Box className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-slate-500">Total Totes</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">{snapshot.totes.length}</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <PlayCircle className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-slate-500">Moving</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">{movingCount}</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
            <PauseCircle className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-slate-500">Stationary</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">{stationaryCount}</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-sky-50 text-[#1D6FE8] flex items-center justify-center shrink-0">
            <MapPin className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-slate-500">At Dock Portal</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">{dockCount}</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 text-[#1D6FE8] flex items-center justify-center shrink-0">
            <Server className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-slate-500">On Rack</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">{rackCount}</div>
          </div>
        </div>
      </div>

      {/* Inventory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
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
                <th className="py-2.5 px-3">EPC (UHF)</th>
                <th className="py-2.5 px-3">BLE ID</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Location</th>
                <th className="py-2.5 px-3">Last Seen</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((item) => {
                const beacon = snapshot.bleBeacons.find((b) => b.toteId === item.toteId);
                const isMoving =
                  item.zoneRole === 'MOVING_CART' ||
                  item.handlingStatus === 'IN_TRANSIT' ||
                  (beacon && beacon.hasImu !== false && beacon.connectionStatus === 'CONNECTED' && beacon.motionEnergy > 0.14);

                return (
                  <tr key={item.toteId} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        aria-label={`Select ${item.toteId}`}
                        checked={Boolean(selectedIds[item.toteId])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [item.toteId]: e.target.checked }))
                        }
                        className="rounded border-slate-300"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                      <div>{item.toteId}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[180px]">{item.componentName}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap" title={item.epc}>
                      {fmtShortEpc(item.epc)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">{item.bleDeviceId}</td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          isMoving ? 'text-emerald-700' : 'text-orange-600'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${isMoving ? 'bg-emerald-600' : 'bg-orange-500'}`}
                        />
                        {isMoving ? 'Moving' : 'Stationary'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                      {LOCATION_LABELS[item.currentLocation] ?? item.currentLocation}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                      {fmtTime(item.lastVerifiedCrossingAt ?? item.updatedAt)}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Edit or view ${item.toteId}`}
                          onClick={() => setDetailTote(item)}
                          className="p-1 text-slate-500 hover:text-slate-900"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`View events for ${item.toteId}`}
                          onClick={() => onInspectEvents(item.toteId)}
                          className="p-1 text-slate-500 hover:text-[#1D6FE8]"
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No totes match the active search in current mode.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Tote Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">Add Tote / Tagged Asset</h3>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-slate-500 hover:text-slate-900">
                <X className="w-4 h-4" />
              </button>
            </div>
            {formError && (
              <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{formError}</div>
            )}
            <form onSubmit={handleAddSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tote ID *</label>
                <input
                  required
                  type="text"
                  value={toteId}
                  onChange={(e) => setToteId(e.target.value)}
                  placeholder="e.g. Tote-101"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Product / SKU Summary *</label>
                <input
                  required
                  type="text"
                  value={componentName}
                  onChange={(e) => setComponentName(e.target.value)}
                  placeholder="e.g. Turbine Sensor Kit"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">EPC (UHF) *</label>
                <input
                  required
                  type="text"
                  value={epc}
                  onChange={(e) => setEpc(e.target.value)}
                  placeholder="e.g. 300833B2DDD9014000000101"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">BLE ID</label>
                  <input
                    type="text"
                    value={bleDeviceId}
                    onChange={(e) => setBleDeviceId(e.target.value)}
                    placeholder="e.g. BLE101"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Location</label>
                  <select
                    value={location}
                    onChange={(e) => setLocation(e.target.value as ToteRecord['currentLocation'])}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                  >
                    <option value="DOCK_STAGING">Dock Portal</option>
                    <option value="STEEL_RACK_2_5M">Rack A</option>
                    <option value="AISLE_OUTBOUND">Outbound Bay</option>
                  </select>
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Save Tote'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">Import Totes (CSV Lines)</h3>
              <button type="button" onClick={() => setShowImportModal(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleBulkImport} className="space-y-3 text-xs">
              <div className="text-slate-600">Format: Tote ID, Product Name, EPC, BLE ID, Location</div>
              <textarea
                rows={4}
                value={importCsv}
                onChange={(e) => setImportCsv(e.target.value)}
                className="w-full border border-slate-300 rounded-lg p-3 font-mono text-xs"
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
                  className="px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium"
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
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{detailTote.toteId}</h3>
                <div className="text-xs text-slate-500">{detailTote.componentName}</div>
              </div>
              <button type="button" onClick={() => setDetailTote(null)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-slate-500">UHF EPC</div>
                <div className="font-mono text-slate-900 break-all">{detailTote.epc}</div>
              </div>
              <div>
                <div className="text-slate-500">BLE Sensor</div>
                <div className="font-mono text-slate-900">{detailTote.bleDeviceId}</div>
              </div>
              <div>
                <div className="text-slate-500">Crossings / Strays</div>
                <div className="font-mono text-slate-900">
                  {detailTote.crossingCount} verified · {detailTote.strayReadCount} stray
                </div>
              </div>
              <div>
                <div className="text-slate-500">Reliability</div>
                <div className="font-mono text-slate-900">{(detailTote.reliabilityScore * 100).toFixed(1)}%</div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const id = detailTote.toteId;
                  setDetailTote(null);
                  onInspectEvents(id);
                }}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-[#1D6FE8] text-white hover:bg-[#175AC0]"
              >
                View Events for {detailTote.toteId}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
