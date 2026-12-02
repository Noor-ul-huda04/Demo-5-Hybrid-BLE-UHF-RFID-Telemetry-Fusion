import React, { useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Plus,
  Radio,
  RefreshCw,
  Server,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import type { DashboardSnapshot, HardwareConfig } from '../types/telemetry.ts';
import { PortalVisual } from './PortalVisual.tsx';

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
  refreshingLive: boolean;
  onRefreshLive: () => Promise<void>;
  onProbeHardware: () => Promise<void>;
  onSaveConfig: (config: HardwareConfig) => Promise<void>;
}> = ({ snapshot, refreshingLive, onRefreshLive, onProbeHardware, onSaveConfig }) => {
  const [probing, setProbing] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [deviceType, setDeviceType] = useState<'RFID' | 'BLE'>('RFID');
  const [ipAddress, setIpAddress] = useState(snapshot.hardwareConfig.rfidReader.ipAddress);
  const [port, setPort] = useState(String(snapshot.hardwareConfig.rfidReader.port));
  const [saving, setSaving] = useState(false);

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const rfidEp = snapshot.liveGateway.endpoints.find((e) => e.key === 'rfid_latest');
  const bleEp = snapshot.liveGateway.endpoints.find((e) => e.key === 'ble_latest');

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
      name: 'RFID Reader',
      type: 'UHF (4-Port)',
      model: 'GAO-4P',
      ip: isLive ? 'gateway.aperture...' : snapshot.hardwareConfig.rfidReader.ipAddress,
      online: isLive ? Boolean(rfidEp?.ok) : true,
      lastSeen: isLive ? fmtAgo(rfidEp?.lastFetchedAt ?? null) : 'Now',
      icon: Radio,
    },
    {
      id: 'ble',
      name: 'BLE Gateway',
      type: 'BLE 5.0',
      model: 'GAO-217030',
      ip: isLive ? 'gateway.aperture...' : snapshot.hardwareConfig.bleGateways[0]?.ipAddress ?? '192.168.1.20',
      online: isLive ? Boolean(bleEp?.ok) : snapshot.simulationState.gw1Connected,
      lastSeen: isLive ? fmtAgo(bleEp?.lastFetchedAt ?? null) : 'Now',
      icon: Wifi,
    },
    {
      id: 'ir1',
      name: 'IR Gate 1',
      type: 'IR Sensor (IN)',
      model: 'IR-01',
      ip: snapshot.hardwareConfig.irSensors.hostOrDevice,
      online: isLive ? false : snapshot.simulationState.irSensorsOperational,
      lastSeen: isLive ? 'Standby' : 'Now',
      icon: Server,
    },
    {
      id: 'ir2',
      name: 'IR Gate 2',
      type: 'IR Sensor (OUT)',
      model: 'IR-02',
      ip: snapshot.hardwareConfig.irSensors.hostOrDevice,
      online: isLive ? false : snapshot.simulationState.irSensorsOperational,
      lastSeen: isLive ? 'Standby' : 'Now',
      icon: Server,
    },
    {
      id: 'edge',
      name: 'Edge Computer',
      type: 'AI Processor',
      model: 'IPC-01',
      ip: '127.0.0.1:3000',
      online: true,
      lastSeen: 'Now',
      icon: Cpu,
    },
  ];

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
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-3 font-medium text-slate-900 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <Icon className="w-4 h-4 text-slate-600 shrink-0" />
                          {row.name}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">{row.type}</td>
                      <td className="py-3 px-3 font-mono text-slate-700 whitespace-nowrap">{row.model}</td>
                      <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">{row.ip}</td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {row.online ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Online
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                            <XCircle className="w-3.5 h-3.5 text-slate-400" />
                            {isLive ? 'Standby' : 'Offline'}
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

        {/* Right: Portal Topology */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-slate-900">Portal Topology</h2>
            <span className="text-xs font-mono text-slate-500">A1/A2 UHF · IR1/IR2 Optical</span>
          </div>
          <div className="flex-1 flex items-center justify-center">
            <PortalVisual
              showTopologyLabels={true}
              rfidActive={isLive ? Boolean(rfidEp?.ok) : true}
              irActive={isLive ? false : snapshot.simulationState.irSensorsOperational}
            />
          </div>
        </div>
      </div>

      {/* Live Aperture Gateway REST APIs Telemetry Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Aperture Gateway REST API Endpoints</h2>
          <span className="text-xs font-mono text-slate-500">
            Last Sync: {snapshot.liveGateway.lastSyncAt ? fmtAgo(snapshot.liveGateway.lastSyncAt) : '—'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {snapshot.liveGateway.endpoints.map((ep) => (
            <div key={ep.key} className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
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
              <div className="mt-2 text-[11px] font-mono text-slate-700">
                {ep.recordCount} {ep.key.includes('history') ? 'batches' : 'records'}
              </div>
            </div>
          ))}
        </div>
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
