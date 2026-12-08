import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Cpu,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Table as TableIcon,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type { DashboardSnapshot, GatewayEndpointStatus, HardwareConfig } from '../types/telemetry.ts';
import { useAuth } from '../lib/authContext.tsx';
import { Warehouse3DScene } from './Warehouse3DScene.tsx';

export type GatewayApiKey = GatewayEndpointStatus['key'];

function fmtAgo(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'Now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  return `${mins}m ago`;
}

export const DevicesPage: React.FC<{
  snapshot: DashboardSnapshot;
  selectedApiKey?: GatewayApiKey;
  onSelectApiKey?: (key: GatewayApiKey) => void;
  refreshingLive: boolean;
  onRefreshLive: () => Promise<void>;
  onProbeHardware: () => Promise<void>;
  onSaveConfig: (config: HardwareConfig) => Promise<void>;
}> = ({
  snapshot,
  selectedApiKey = 'rfid_latest',
  onSelectApiKey,
  refreshingLive,
  onRefreshLive,
  onProbeHardware,
  onSaveConfig,
}) => {
  const { downloadWithAuth } = useAuth();
  const [probing, setProbing] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [deviceType, setDeviceType] = useState<'RFID' | 'BLE'>('RFID');
  const [ipAddress, setIpAddress] = useState(snapshot.hardwareConfig.rfidReader.ipAddress);
  const [port, setPort] = useState(String(snapshot.hardwareConfig.rfidReader.port));
  const [saving, setSaving] = useState(false);

  const [activeApi, setActiveApi] = useState<GatewayApiKey>(selectedApiKey);
  const [viewMode, setViewMode] = useState<'table' | 'json'>('table');
  const [historyRange, setHistoryRange] = useState<'ALL' | '15M' | '1H' | 'CUSTOM'>('ALL');
  const [historyFrom, setHistoryFrom] = useState('');
  const [historyTo, setHistoryTo] = useState('');

  useEffect(() => {
    setActiveApi(selectedApiKey);
  }, [selectedApiKey]);

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const rfidEp = snapshot.liveGateway.endpoints.find((e) => e.key === 'rfid_latest');
  const rfidHistEp = snapshot.liveGateway.endpoints.find((e) => e.key === 'rfid_history');
  const bleEp = snapshot.liveGateway.endpoints.find((e) => e.key === 'ble_latest');
  const bleHistEp = snapshot.liveGateway.endpoints.find((e) => e.key === 'ble_history');
  const activeEndpoint = snapshot.liveGateway.endpoints.find((e) => e.key === activeApi) ?? rfidEp;

  const isTimestampInHistoryFilter = (iso: string) => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return true;
    const now = Date.now();
    if (historyRange === '15M') return now - ms <= 15 * 60 * 1000;
    if (historyRange === '1H') return now - ms <= 60 * 60 * 1000;
    if (historyRange === 'CUSTOM') {
      const fMs = historyFrom ? Date.parse(historyFrom) : NaN;
      const tMs = historyTo ? Date.parse(historyTo) : NaN;
      if (Number.isFinite(fMs) && ms < fMs) return false;
      if (Number.isFinite(tMs) && ms > tMs) return false;
    }
    return true;
  };

  const filteredRfidHistoryBatches = snapshot.liveGateway.rfidHistory.batches.filter((b) =>
    isTimestampInHistoryFilter(b.receivedAt)
  );
  const filteredBleHistoryBatches = snapshot.liveGateway.bleHistory.batches.filter((b) =>
    isTimestampInHistoryFilter(b.receivedAt)
  );

  const exportHistoryQuery = (() => {
    const params = new URLSearchParams({
      dataset: activeApi === 'ble_history' ? 'ble_history' : 'rfid_history',
      format: 'csv',
    });
    if (historyRange === '15M') {
      params.set('from', new Date(Date.now() - 15 * 60 * 1000).toISOString());
    } else if (historyRange === '1H') {
      params.set('from', new Date(Date.now() - 60 * 60 * 1000).toISOString());
    } else if (historyRange === 'CUSTOM') {
      const fMs = historyFrom ? Date.parse(historyFrom) : NaN;
      const tMs = historyTo ? Date.parse(historyTo) : NaN;
      if (Number.isFinite(fMs)) params.set('from', new Date(fMs).toISOString());
      if (Number.isFinite(tMs)) params.set('to', new Date(tMs).toISOString());
    }
    return `/api/export?${params.toString()}`;
  })();

  const handleSelectApi = async (key: GatewayApiKey) => {
    setActiveApi(key);
    onSelectApiKey?.(key);
    await onRefreshLive();
  };

  const handleProbe = async () => {
    setProbing(true);
    try {
      await onProbeHardware();
    } finally {
      setProbing(false);
    }
  };

  const handleAddDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const next = structuredClone(snapshot.hardwareConfig);
      if (deviceType === 'RFID') {
        next.rfidReader.ipAddress = ipAddress.trim();
        next.rfidReader.port = Number(port) || 5084;
      } else {
        next.bleGateways[0] = {
          ...next.bleGateways[0],
          ipAddress: ipAddress.trim(),
          port: Number(port) || 1883,
        };
      }
      await onSaveConfig(next);
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    {
      id: 'rfid',
      apiKey: 'rfid_latest' as GatewayApiKey | null,
      name: 'RFID Reader',
      type: 'UHF (4-Port)',
      model: 'GAO-4P',
      ip: isLive ? 'gateway.aperture...' : snapshot.hardwareConfig.rfidReader.ipAddress,
      online: isLive ? Boolean(rfidEp?.ok && rfidEp.serviceStatus === 'CONNECTED') : true,
      statusLabel: isLive ? (rfidEp?.serviceStatus === 'CONNECTED' ? 'Online' : rfidEp?.serviceStatus === 'EMPTY' ? 'Empty' : 'Disconnected') : 'Online',
      lastSeen: isLive ? fmtAgo(rfidEp?.lastSuccessAt ?? null) : 'Now',
      icon: Radio,
    },
    {
      id: 'ble',
      apiKey: 'ble_latest' as GatewayApiKey | null,
      name: 'BLE Gateway',
      type: 'BLE 5.0',
      model: 'GAO-217030',
      ip: isLive ? 'gateway.aperture...' : snapshot.hardwareConfig.bleGateways[0]?.ipAddress ?? '192.168.1.20',
      online: isLive ? Boolean(bleEp?.ok && bleEp.serviceStatus === 'CONNECTED') : snapshot.simulationState.gw1Connected,
      statusLabel: isLive ? (bleEp?.serviceStatus === 'CONNECTED' ? 'Online' : bleEp?.serviceStatus === 'EMPTY' ? 'Empty' : 'Disconnected') : snapshot.simulationState.gw1Connected ? 'Online' : 'Offline',
      lastSeen: isLive ? fmtAgo(bleEp?.lastSuccessAt ?? null) : 'Now',
      icon: Wifi,
    },
    {
      id: 'ir1',
      apiKey: null,
      name: 'IR Gate 1',
      type: 'IR Sensor (IN)',
      model: 'IR-01',
      ip: snapshot.hardwareConfig.irSensors.hostOrDevice,
      online: isLive ? false : snapshot.simulationState.irSensorsOperational,
      statusLabel: isLive ? 'Standby' : snapshot.simulationState.irSensorsOperational ? 'Online' : 'Offline',
      lastSeen: isLive ? 'Standby' : 'Now',
      icon: Server,
    },
    {
      id: 'ir2',
      apiKey: null,
      name: 'IR Gate 2',
      type: 'IR Sensor (OUT)',
      model: 'IR-02',
      ip: snapshot.hardwareConfig.irSensors.hostOrDevice,
      online: isLive ? false : snapshot.simulationState.irSensorsOperational,
      statusLabel: isLive ? 'Standby' : snapshot.simulationState.irSensorsOperational ? 'Online' : 'Offline',
      lastSeen: isLive ? 'Standby' : 'Now',
      icon: Server,
    },
    {
      id: 'edge',
      apiKey: null,
      name: 'Edge Computer',
      type: 'AI Processor',
      model: 'IPC-01',
      ip: '127.0.0.1:3000',
      online: true,
      statusLabel: 'Online',
      lastSeen: 'Now',
      icon: Cpu,
    },
  ];

  const selectedApiPayload = (() => {
    if (activeApi === 'rfid_latest') return snapshot.liveGateway.rfidLatest;
    if (activeApi === 'rfid_history') return { ...snapshot.liveGateway.rfidHistory, batches: filteredRfidHistoryBatches };
    if (activeApi === 'ble_latest') return snapshot.liveGateway.bleLatest;
    return { ...snapshot.liveGateway.bleHistory, batches: filteredBleHistoryBatches };
  })();

  const recentErrors = snapshot.liveGateway.endpoints
    .filter((ep) => !ep.ok && ep.error)
    .map((ep) => `${ep.label}: ${ep.error}${ep.processingError ? ` (${ep.processingError})` : ''}`);

  return (
    <div className="space-y-5">
      {/* Top Toolbar Actions */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={probing}
          onClick={handleProbe}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <Cpu className="w-3.5 h-3.5" />
          {probing ? 'Probing...' : 'Probe Hardware'}
        </button>
        <button
          type="button"
          disabled={refreshingLive}
          onClick={onRefreshLive}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
          Sync Gateways
        </button>
        <button
          type="button"
          onClick={() => setShowModal(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#1D6FE8] text-white hover:bg-[#175AC0]"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Device
        </button>
      </div>

      {/* Main Split: Devices Table + Portal Topology */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Hardware Units</h2>
            <span className="text-xs font-mono text-slate-500">
              {isLive ? 'Live Gateway Polling' : 'Simulated Hardware Bridge'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="py-2.5 pr-3">Device</th>
                  <th className="py-2.5 px-3">Type</th>
                  <th className="py-2.5 px-3">Model</th>
                  <th className="py-2.5 px-3">IP / ID</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 pl-3 text-right">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <tr
                      key={row.id}
                      onClick={() => row.apiKey && void handleSelectApi(row.apiKey)}
                      className={row.apiKey ? 'cursor-pointer hover:bg-blue-50/50' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 pr-3 font-medium text-slate-900 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <Icon className="w-4 h-4 text-slate-600 shrink-0" />
                          <span>{row.name}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{row.type}</td>
                      <td className="py-3 px-3 font-mono text-slate-700 whitespace-nowrap">{row.model}</td>
                      <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{row.ip}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {row.online ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            {row.statusLabel}
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1 font-medium ${row.statusLabel === 'Disconnected' ? 'text-red-700' : 'text-slate-500'}`}>
                            <XCircle className={`w-3.5 h-3.5 ${row.statusLabel === 'Disconnected' ? 'text-red-600' : 'text-slate-400'}`} />
                            {row.statusLabel}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono text-slate-600 whitespace-nowrap">
                        {row.lastSeen}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: 3D Portal Topology */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900">3D Portal &amp; Rack Topology</h2>
            <span className="text-xs font-mono text-slate-500">ANT-1..4 · IR-1/2 · 2.5m Rack</span>
          </div>
          <div className="flex-1">
            <Warehouse3DScene
              showTopologyLabels={true}
              cartProgressPct={isLive ? 50 : snapshot.simulationState.activeCartProgressPct}
              rfidActive={isLive ? Boolean(rfidEp?.ok && rfidEp.serviceStatus === 'CONNECTED') : true}
              irActive={isLive ? false : snapshot.simulationState.irSensorsOperational}
              bleOnline={isLive ? Boolean(bleEp?.ok && bleEp.serviceStatus === 'CONNECTED') : snapshot.simulationState.gw1Connected}
              compactHeightPx={285}
            />
          </div>
        </div>
      </div>

      {/* Interactive Live Aperture Gateway REST APIs + Diagnostics & Data Inspector */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Aperture Gateway REST API Endpoints &amp; Diagnostics</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Real-time latest and historical telemetry endpoints · Click any endpoint card to inspect decoded records or raw JSON
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">
            Last Sync: {snapshot.liveGateway.lastSyncAt ? fmtAgo(snapshot.liveGateway.lastSyncAt) : '—'} · Last Success:{' '}
            {snapshot.liveGateway.lastSuccessAt ? fmtAgo(snapshot.liveGateway.lastSuccessAt) : 'Never'}
          </span>
        </div>

        {/* API Diagnostics Summary Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="text-slate-500">UHF RFID Latest / History</div>
            <div className="mt-1 font-mono font-semibold text-slate-900">
              {snapshot.liveGateway.rfidServiceStatus} / {rfidHistEp?.serviceStatus ?? 'DISCONNECTED'}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              Freshness: {rfidEp?.freshnessSec !== null && rfidEp?.freshnessSec !== undefined ? `${rfidEp.freshnessSec}s` : 'Unavailable'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="text-slate-500">BLE Latest / History</div>
            <div className="mt-1 font-mono font-semibold text-slate-900">
              {snapshot.liveGateway.bleServiceStatus} / {bleHistEp?.serviceStatus ?? 'DISCONNECTED'}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              Freshness: {bleEp?.freshnessSec !== null && bleEp?.freshnessSec !== undefined ? `${bleEp.freshnessSec}s` : 'Unavailable'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="text-slate-500">Last Successful Sync</div>
            <div className="mt-1 font-mono font-semibold text-slate-900 truncate">
              {snapshot.liveGateway.lastSuccessAt
                ? new Date(snapshot.liveGateway.lastSuccessAt).toLocaleTimeString('en-US', { hour12: false })
                : 'None'}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              {snapshot.liveGateway.lastSuccessAt ? fmtAgo(snapshot.liveGateway.lastSuccessAt) : 'Awaiting connection'}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
            <div className="text-slate-500">Last API / Processing Error</div>
            <div
              className={`mt-1 font-mono text-[11px] font-medium truncate ${
                recentErrors.length > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
              title={recentErrors[0] ?? 'None'}
            >
              {recentErrors[0] ?? 'None (All endpoints healthy)'}
            </div>
            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
              {recentErrors.length > 1 ? `+${recentErrors.length - 1} more` : 'No credentials exposed'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {snapshot.liveGateway.endpoints.map((ep) => {
            const selected = activeApi === ep.key;
            return (
              <button
                key={ep.key}
                type="button"
                onClick={() => void handleSelectApi(ep.key)}
                className={`text-left border rounded-lg p-3.5 transition-colors ${
                  selected
                    ? 'border-[#1D6FE8] bg-blue-50/70 ring-1 ring-[#1D6FE8]'
                    : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">{ep.label}</span>
                  <span
                    className={`text-[11px] font-mono font-semibold ${
                      ep.ok ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {ep.ok ? `${ep.latencyMs ?? 0} ms` : 'ERR'}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-slate-500 truncate mt-1" title={ep.url}>
                  {ep.url}
                </div>
                <div className="mt-2 flex items-center justify-between text-[11px] font-mono">
                  <span className="text-slate-700">
                    {ep.recordCount} {ep.key.includes('history') ? 'batches' : 'records'} ·{' '}
                    {ep.freshnessSec !== null ? `${ep.freshnessSec}s` : 'N/A'}
                  </span>
                  <span className="text-[#1D6FE8] font-medium">
                    {selected ? 'Inspecting' : ep.serviceStatus}
                  </span>
                </div>
                {!ep.ok && ep.error && (
                  <div className="mt-1.5 text-[10px] font-mono text-red-700 truncate" title={ep.error}>
                    {ep.error}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Selected API Live Data Inspector */}
        {activeEndpoint && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-900">{activeEndpoint.label}</span>
                  <span className="font-mono text-[11px] text-slate-500">
                    HTTP {activeEndpoint.httpStatus ?? '—'} ·{' '}
                    {activeEndpoint.ok
                      ? `${activeEndpoint.recordCount} items (${activeEndpoint.serviceStatus})`
                      : activeEndpoint.error ?? 'Disconnected'}
                  </span>
                  {((activeApi === 'rfid_history' && snapshot.liveGateway.rfidHistory.staleFromCache) ||
                    (activeApi === 'ble_history' && snapshot.liveGateway.bleHistory.staleFromCache)) && (
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-mono text-[10px] font-semibold">
                      Historical (Cached — Live API Disconnected)
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px] text-slate-600 truncate">{activeEndpoint.url}</div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(activeApi === 'rfid_history' || activeApi === 'ble_history') && (
                  <>
                    <select
                      aria-label="History time range"
                      value={historyRange}
                      onChange={(e) => setHistoryRange(e.target.value as 'ALL' | '15M' | '1H' | 'CUSTOM')}
                      className="border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-800"
                    >
                      <option value="ALL">All Retained</option>
                      <option value="15M">Last 15m</option>
                      <option value="1H">Last 1h</option>
                      <option value="CUSTOM">Custom Range</option>
                    </select>
                    {historyRange === 'CUSTOM' && (
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <input
                          type="datetime-local"
                          aria-label="History start time"
                          value={historyFrom}
                          onChange={(e) => setHistoryFrom(e.target.value)}
                          className="border border-slate-300 rounded px-1.5 py-1 bg-white font-mono"
                        />
                        <span className="text-slate-400">to</span>
                        <input
                          type="datetime-local"
                          aria-label="History end time"
                          value={historyTo}
                          onChange={(e) => setHistoryTo(e.target.value)}
                          className="border border-slate-300 rounded px-1.5 py-1 bg-white font-mono"
                        />
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => void downloadWithAuth(exportHistoryQuery, `demo5_${activeApi}.csv`)}
                      className="px-2.5 py-1 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    >
                      Export CSV
                    </button>
                  </>
                )}

                <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md text-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded ${
                      viewMode === 'table' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <TableIcon className="w-3.5 h-3.5" />
                    Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('json')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded ${
                      viewMode === 'json' ? 'bg-white text-slate-900 font-semibold shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    Raw JSON
                  </button>
                </div>

                <button
                  type="button"
                  disabled={refreshingLive}
                  onClick={() => void handleSelectApi(activeApi)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingLive ? 'animate-spin' : ''}`} />
                  Fetch Live
                </button>
              </div>
            </div>

            {viewMode === 'json' ? (
              <pre className="p-4 text-[11px] font-mono bg-slate-950 text-slate-100 overflow-x-auto max-h-96 overflow-y-auto">
                {JSON.stringify(selectedApiPayload, null, 2)}
              </pre>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                {activeApi === 'rfid_latest' && (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2 px-3">EPC</th>
                        <th className="py-2 px-3">Antenna</th>
                        <th className="py-2 px-3 text-right">RSSI</th>
                        <th className="py-2 px-3 text-right">Count</th>
                        <th className="py-2 px-3">Reader Serial</th>
                        <th className="py-2 px-3">Timestamp (UTC)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {snapshot.liveGateway.rfidLatest.records.map((r, i) => (
                        <tr key={`${r.epc}-${r.ant}-${r.timestamp}-${i}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-medium text-slate-900">{r.epc}</td>
                          <td className="py-2 px-3 font-mono text-[#1D6FE8]">{r.antennaId}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {r.rssiDbm !== null ? `${r.rssiDbm} dBm` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.count ?? '—'}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{r.serialno}</td>
                          <td className="py-2 px-3 font-mono text-slate-500" title={`Raw: ${r.rawTimestamp ?? r.timestamp}`}>
                            {r.timestamp}
                          </td>
                        </tr>
                      ))}
                      {snapshot.liveGateway.rfidLatest.records.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-500">
                            {rfidEp?.ok
                              ? 'Connected to UHF RFID gateway, no active tag reads in latest response.'
                              : 'UHF RFID latest telemetry unavailable — gateway disconnected or unreachable.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {activeApi === 'rfid_history' && (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2 px-3">Received At</th>
                        <th className="py-2 px-3">Reader Serials</th>
                        <th className="py-2 px-3 text-right">Records</th>
                        <th className="py-2 px-3 text-right">Unique EPCs</th>
                        <th className="py-2 px-3">Antennas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRfidHistoryBatches.map((b, i) => (
                        <tr key={`${b.receivedAt}-${i}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-900">{b.receivedAt}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{b.serialnos.join(', ') || '—'}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{b.recordCount}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#1D6FE8]">{b.uniqueEpcs}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {b.antennas.map((a) => `ANT-${a}`).join(', ')}
                          </td>
                        </tr>
                      ))}
                      {filteredRfidHistoryBatches.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-500">
                            No UHF RFID history batches match the selected filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {activeApi === 'ble_latest' && (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2 px-3">DMAC</th>
                        <th className="py-2 px-3">Frame Type</th>
                        <th className="py-2 px-3 text-right">RSSI</th>
                        <th className="py-2 px-3 text-right">Temp</th>
                        <th className="py-2 px-3 text-right">Motion (g)</th>
                        <th className="py-2 px-3 text-right">Battery</th>
                        <th className="py-2 px-3">Timestamp (UTC)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {snapshot.liveGateway.bleLatest.beacons.map((b, i) => (
                        <tr key={`${b.dmac}-${b.frameType}-${i}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-medium text-slate-900">{b.dmac}</td>
                          <td className="py-2 px-3 text-slate-700">{b.frameLabel}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {b.rssiDbm !== null ? `${b.rssiDbm} dBm` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {b.tempC !== null ? `${b.tempC.toFixed(1)} °C` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {b.motionEnergy !== null ? b.motionEnergy.toFixed(3) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {b.vbattMv !== null ? `${b.vbattMv} mV` : '—'}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-500">{b.time}</td>
                        </tr>
                      ))}
                      {snapshot.liveGateway.bleLatest.beacons.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-500">
                            {bleEp?.ok
                              ? 'Connected to BLE gateway, no beacon advertisements in latest response.'
                              : 'BLE latest telemetry unavailable — gateway disconnected or unreachable.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}

                {activeApi === 'ble_history' && (
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="py-2 px-3">Received At</th>
                        <th className="py-2 px-3">Gateway MAC</th>
                        <th className="py-2 px-3 text-right">Total Objects</th>
                        <th className="py-2 px-3 text-right">Unique DMACs</th>
                        <th className="py-2 px-3 text-right">KSensor</th>
                        <th className="py-2 px-3 text-right">Type 8 Env</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredBleHistoryBatches.map((b, i) => (
                        <tr key={`${b.receivedAt}-${i}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono text-slate-900">{b.receivedAt}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{b.gmac}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{b.totalObjects}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#1D6FE8]">{b.uniqueDmacs}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{b.ksensorCount}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{b.type8Count}</td>
                        </tr>
                      ))}
                      {filteredBleHistoryBatches.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-slate-500">
                            No BLE history batches match the selected filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add / Configure Device Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">Configure Hardware Device</h3>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddDevice} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Device Type</label>
                <select
                  value={deviceType}
                  onChange={(e) => {
                    const v = e.target.value as 'RFID' | 'BLE';
                    setDeviceType(v);
                    if (v === 'RFID') {
                      setIpAddress(snapshot.hardwareConfig.rfidReader.ipAddress);
                      setPort(String(snapshot.hardwareConfig.rfidReader.port));
                    } else {
                      setIpAddress(snapshot.hardwareConfig.bleGateways[0]?.ipAddress ?? '192.168.1.20');
                      setPort(String(snapshot.hardwareConfig.bleGateways[0]?.port ?? 1883));
                    }
                  }}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="RFID">UHF RFID Reader (GAO-4P)</option>
                  <option value="BLE">BLE Gateway (GAO-217030)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">IP Address / Host</label>
                <input
                  required
                  type="text"
                  value={ipAddress}
                  onChange={(e) => setIpAddress(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Port</label>
                <input
                  required
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0]"
                >
                  {saving ? 'Saving...' : 'Save Device'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
