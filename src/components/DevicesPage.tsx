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
import { Warehouse3DScene } from './Warehouse3DScene.tsx';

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
}> = ({
  snapshot,
  refreshingLive,
  onRefreshLive,
  onProbeHardware,
  onSaveConfig,
}) => {
  const [probing, setProbing] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [deviceType, setDeviceType] = useState<'RFID' | 'BLE'>('RFID');
  const [ipAddress, setIpAddress] = useState(snapshot.hardwareConfig.rfidReader.ipAddress);
  const [port, setPort] = useState(String(snapshot.hardwareConfig.rfidReader.port));
  const [saving, setSaving] = useState(false);

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const irDevice = snapshot.hardwareDevices.find((device) => device.category === 'IR_OPTICAL_GATE');
  const rfidEp = snapshot.liveGateway.endpoints.find((entry) => entry.key === 'rfid_latest');
  const bleEp = snapshot.liveGateway.endpoints.find((entry) => entry.key === 'ble_latest');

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
        next.rfidReader.port = Number(port);
      } else {
        next.bleGateways[0] = {
          ...next.bleGateways[0],
          ipAddress: ipAddress.trim(),
          port: Number(port),
        };
      }
      await onSaveConfig(next);
      setShowModal(false);
    } finally {
      setSaving(false);
    }
  };

  const icons = { UHF_RFID_READER: Radio, BLE_GATEWAY: Wifi, IR_OPTICAL_GATE: Server, EDGE_PC: Cpu, POE_SWITCH: Server };
  const rows = snapshot.hardwareDevices.map((device) => {
    const reading = device.category === 'UHF_RFID_READER' ? rfidEp : device.category === 'BLE_GATEWAY' ? bleEp : undefined;
    const usesGateway = isLive && snapshot.hardwareConfig.gatewayApis.enabled && reading;
    const online = usesGateway ? reading.serviceStatus === 'CONNECTED' : device.status === (isLive ? 'CONNECTED' : 'SIMULATED');
    return {
      ...device,
      online,
      waiting: Boolean(usesGateway && reading.ok && !online),
      lastSeen: fmtAgo(usesGateway ? reading.receivedAt : device.lastHeartbeatAt),
      icon: icons[device.category],
    };
  });

  return (
    <div className="warehouse-stack">
      {/* Top Toolbar Actions */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={probing}
          onClick={handleProbe}
          className="warehouse-secondary"
        >
          <Cpu className="w-3.5 h-3.5" />
          {probing ? 'Checking...' : 'Check devices'}
        </button>
        <button
          type="button"
          disabled={refreshingLive}
          onClick={onRefreshLive}
          className="warehouse-secondary"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
          Refresh readings
        </button>
        <button
          type="button"
          onClick={() => setShowModal(true)}
          className="warehouse-primary inline-flex min-h-10 items-center gap-2 px-4 text-xs"
        >
          <Plus className="w-3.5 h-3.5" />
          Add device
        </button>
      </div>

      {/* Main Split: Devices Table + Portal Topology */}
      <div className="warehouse-grid grid grid-cols-1 2xl:grid-cols-12 items-stretch">
        <div className="2xl:col-span-8 min-w-0 warehouse-panel warehouse-card space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="warehouse-section-title">Devices</h2>
            <span className="text-xs text-slate-500">
              {isLive ? 'Live readings' : 'Demo devices'}
            </span>
          </div>

          <div tabIndex={0} role="region" aria-label="Device list" className="warehouse-table-frame">
            <table className="warehouse-table">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="py-2.5 px-3">Device</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Last seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => {
                  const Icon = row.icon;
                  return (
                    <tr
                      key={row.deviceId}
                      className="hover:bg-slate-50"
                    >
                      <td className="py-3 px-3 font-medium text-slate-900 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <Icon className="w-4 h-4 text-slate-600 shrink-0" />
                          <span>{row.name}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {row.online ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Online
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                            <XCircle className="size-3.5" /> {row.waiting ? 'Waiting for reads' : 'Offline'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600 whitespace-nowrap">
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
        <div className="2xl:col-span-4 min-w-0 warehouse-panel warehouse-card flex flex-col justify-between gap-4">
          <h2 className="warehouse-section-title">{isLive ? 'Live hardware layout' : 'Dock-door topology'}</h2>
          <div className="flex-1">
            <Warehouse3DScene
              key={snapshot.operatingMode}
              liveLayout={isLive}
              showTopologyLabels={true}
              cartProgressPct={isLive ? undefined : snapshot.simulationState?.activeCartProgressPct}
              rfidActive={isLive ? Boolean(rfidEp?.ok && rfidEp.serviceStatus === 'CONNECTED') : true}
              irActive={isLive ? irDevice?.status === 'CONNECTED' : Boolean(snapshot.simulationState?.irSensorsOperational)}
              bleOnline={isLive ? Boolean(bleEp?.ok && bleEp.serviceStatus === 'CONNECTED') : Boolean(snapshot.simulationState?.gw1Connected)}
              compactHeightPx={340}
            />
          </div>
        </div>
      </div>

      {/* Add / Configure Device Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <div className="warehouse-panel max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="warehouse-subsection-title">Device settings</h3>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddDevice} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Device type</label>
                <select
                  value={deviceType}
                  onChange={(e) => {
                    const v = e.target.value as 'RFID' | 'BLE';
                    setDeviceType(v);
                    if (v === 'RFID') {
                      setIpAddress(snapshot.hardwareConfig.rfidReader.ipAddress);
                      setPort(String(snapshot.hardwareConfig.rfidReader.port));
                    } else {
                      setIpAddress(snapshot.hardwareConfig.bleGateways[0]?.ipAddress ?? '');
                      setPort(String(snapshot.hardwareConfig.bleGateways[0]?.port ?? ''));
                    }
                  }}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="RFID">RFID reader</option>
                  <option value="BLE" disabled={!snapshot.hardwareConfig.bleGateways.length}>BLE gateway</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">IP address or host</label>
                <input
                  required
                  type="text"
                  value={ipAddress}
                  onChange={(e) => setIpAddress(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Port</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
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
                  className="px-4 py-2 rounded-lg bg-action text-white font-medium hover:bg-action-hover"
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
