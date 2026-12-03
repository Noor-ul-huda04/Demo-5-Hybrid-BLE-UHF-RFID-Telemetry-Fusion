import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Zap,
} from 'lucide-react';
import type { DashboardSnapshot, HardwareConfig, OperatingMode } from '../types/telemetry.ts';

type SettingsTab = 'SYSTEM' | 'AI_MODEL' | 'RULES' | 'ALERTS' | 'INTEGRATION' | 'USERS';

export const SettingsPage: React.FC<{
  snapshot: DashboardSnapshot;
  warehouseName: string;
  onChangeWarehouseName: (name: string) => void;
  switchingMode: boolean;
  refreshingLive: boolean;
  onSwitchMode: (mode: OperatingMode) => Promise<void>;
  onRefreshLive: () => Promise<void>;
  onSaveConfig: (config: HardwareConfig) => Promise<void>;
  onProbeHardware: () => Promise<void>;
  onAckAnomaly: (id: string) => Promise<void>;
  onDemoAction: (action: string, params?: Record<string, unknown>) => Promise<void>;
  onInspectApi?: (key: 'rfid_latest' | 'rfid_history' | 'ble_latest' | 'ble_history') => void;
  cloudUserEmail?: string | null;
  cloudUserName?: string | null;
  cloudCounts?: { totes: number; bleReadings: number; rfidSnapshots: number; telemetryEvents: number } | null;
  cloudSyncing?: boolean;
  onSignInCloud?: () => Promise<void>;
  onSignOutCloud?: () => Promise<void>;
  onSyncCloudNow?: () => Promise<void>;
}> = ({
  snapshot,
  warehouseName,
  onChangeWarehouseName,
  switchingMode,
  refreshingLive,
  onSwitchMode,
  onRefreshLive,
  onSaveConfig,
  onProbeHardware,
  onAckAnomaly,
  onDemoAction,
  onInspectApi,
  cloudUserEmail = null,
  cloudUserName = null,
  cloudCounts = null,
  cloudSyncing = false,
  onSignInCloud,
  onSignOutCloud,
  onSyncCloudNow,
}) => {
  const [tab, setTab] = useState<SettingsTab>('SYSTEM');
  const [config, setConfig] = useState<HardwareConfig>(snapshot.hardwareConfig);
  const [timeZone, setTimeZone] = useState('(UTC+00:00) UTC');
  const [retention, setRetention] = useState('90 Days');
  const [autoProcess, setAutoProcess] = useState(true);
  const [wmsIntegration, setWmsIntegration] = useState(true);
  const [detectionMode, setDetectionMode] = useState('RFID + BLE + IR (Fusion)');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setConfig(snapshot.hardwareConfig);
  }, [snapshot.hardwareConfig]);

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';

  const safeNum = (raw: string, fallback: number) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSaveConfig(config);
      setSavedMsg('System configuration saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-6 border-b border-slate-200 text-xs font-medium">
        {(
          [
            { id: 'SYSTEM', label: 'System' },
            { id: 'AI_MODEL', label: 'AI Model' },
            { id: 'RULES', label: 'Rules' },
            { id: 'ALERTS', label: 'Alerts' },
            { id: 'INTEGRATION', label: 'Integration' },
            { id: 'USERS', label: 'Users' },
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

      {savedMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{savedMsg}</span>
        </div>
      )}

      {/* TAB 1: SYSTEM */}
      {tab === 'SYSTEM' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 text-xs">
          {/* Left Column */}
          <div className="lg:col-span-6 space-y-4">
            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Operating Mode</label>
              <div className="col-span-2 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={() => onSwitchMode('LIVE_HARDWARE')}
                  className={`flex-1 py-1.5 rounded-md font-medium transition-colors ${
                    isLive ? 'bg-[#1D6FE8] text-white shadow-xs' : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  Live API Mode
                </button>
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={() => onSwitchMode('SIMULATION')}
                  className={`flex-1 py-1.5 rounded-md font-medium transition-colors ${
                    !isLive ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  Demo Mode
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Warehouse Name</label>
              <input
                type="text"
                value={warehouseName}
                onChange={(e) => onChangeWarehouseName(e.target.value)}
                className="col-span-2 border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>

            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Time Zone</label>
              <select
                value={timeZone}
                onChange={(e) => setTimeZone(e.target.value)}
                className="col-span-2 border border-slate-300 rounded-lg px-3 py-2 bg-white"
              >
                <option value="(UTC+00:00) UTC">(UTC+00:00) UTC</option>
                <option value="(UTC-05:00) Eastern Time">(UTC-05:00) Eastern Time</option>
                <option value="(UTC+05:30) Chennai">(UTC+05:30) Chennai</option>
              </select>
            </div>

            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Data Retention</label>
              <select
                value={retention}
                onChange={(e) => setRetention(e.target.value)}
                className="col-span-2 border border-slate-300 rounded-lg px-3 py-2 bg-white"
              >
                <option value="30 Days">30 Days</option>
                <option value="90 Days">90 Days</option>
                <option value="365 Days">365 Days</option>
              </select>
            </div>

            <div className="grid grid-cols-3 items-center gap-3 pt-1">
              <span className="font-medium text-slate-700">Auto Event Processing</span>
              <div className="col-span-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoProcess}
                  onClick={() => setAutoProcess((p) => !p)}
                  className={`w-10 h-5 rounded-full transition-colors p-0.5 ${
                    autoProcess ? 'bg-[#1D6FE8]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      autoProcess ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 items-center gap-3">
              <span className="font-medium text-slate-700">WMS Integration</span>
              <div className="col-span-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={wmsIntegration}
                  onClick={() => setWmsIntegration((p) => !p)}
                  className={`w-10 h-5 rounded-full transition-colors p-0.5 ${
                    wmsIntegration ? 'bg-[#1D6FE8]' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                      wmsIntegration ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800">Cloud Database (Firestore)</span>
                <span
                  className={`font-mono text-[11px] ${
                    cloudUserEmail ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {cloudUserEmail ? 'Connected' : 'Local SQLite Only'}
                </span>
              </div>
              {cloudUserEmail ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                  <div className="text-slate-700">
                    Signed in as <strong className="text-slate-900">{cloudUserName || cloudUserEmail}</strong>
                  </div>
                  {cloudCounts && (
                    <div className="font-mono text-[11px] text-slate-600">
                      Totes: {cloudCounts.totes} · BLE: {cloudCounts.bleReadings} · RFID: {cloudCounts.rfidSnapshots} · Events: {cloudCounts.telemetryEvents}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {onSyncCloudNow && (
                      <button
                        type="button"
                        disabled={cloudSyncing}
                        onClick={() => void onSyncCloudNow()}
                        className="px-3 py-1.5 rounded-md bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-50"
                      >
                        {cloudSyncing ? 'Syncing...' : 'Sync Now'}
                      </button>
                    )}
                    {onSignOutCloud && (
                      <button
                        type="button"
                        onClick={() => void onSignOutCloud()}
                        className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      >
                        Sign Out
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between gap-3">
                  <span className="text-slate-600">Sign in with Google to persist totes, BLE/RFID telemetry, events, and settings to Firestore.</span>
                  {onSignInCloud && (
                    <button
                      type="button"
                      onClick={() => void onSignInCloud()}
                      className="shrink-0 px-3 py-1.5 rounded-md bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0]"
                    >
                      Sign In
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: AI Configuration */}
          <div className="lg:col-span-6 space-y-4">
            <div className="text-sm font-semibold text-slate-900">AI Configuration</div>

            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Model Version</label>
              <input
                readOnly
                value={snapshot.modelVersion}
                className="col-span-2 border border-slate-200 bg-slate-50 rounded-lg px-3 py-2 font-mono text-slate-700"
              />
            </div>

            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Confidence Threshold</label>
              <input
                type="number"
                step="0.02"
                min="0.5"
                max="0.99"
                value={Number.isFinite(config.systemSettings.confidenceAcceptThreshold) ? config.systemSettings.confidenceAcceptThreshold : 0.72}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      confidenceAcceptThreshold: safeNum(e.target.value, config.systemSettings.confidenceAcceptThreshold),
                    },
                  })
                }
                className="col-span-2 border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>

            <div className="grid grid-cols-3 items-center gap-3">
              <label className="font-medium text-slate-700">Detection Mode</label>
              <select
                value={detectionMode}
                onChange={(e) => setDetectionMode(e.target.value)}
                className="col-span-2 border border-slate-300 rounded-lg px-3 py-2 bg-white"
              >
                <option value="RFID + BLE + IR (Fusion)">RFID + BLE + IR (Fusion)</option>
                <option value="RFID + BLE Hybrid">RFID + BLE Hybrid</option>
              </select>
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium rounded-lg bg-[#1D6FE8] text-white hover:bg-[#175AC0] disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AI MODEL & DEMO SCENARIOS */}
      {tab === 'AI_MODEL' && (
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Accept Confidence Gate</label>
              <input
                type="number"
                step="0.02"
                value={Number.isFinite(config.systemSettings.confidenceAcceptThreshold) ? config.systemSettings.confidenceAcceptThreshold : 0.72}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      confidenceAcceptThreshold: safeNum(e.target.value, config.systemSettings.confidenceAcceptThreshold),
                    },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Reject Confidence Gate</label>
              <input
                type="number"
                step="0.02"
                value={Number.isFinite(config.systemSettings.confidenceRejectThreshold) ? config.systemSettings.confidenceRejectThreshold : 0.35}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      confidenceRejectThreshold: safeNum(e.target.value, config.systemSettings.confidenceRejectThreshold),
                    },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium"
          >
            <Save className="w-3.5 h-3.5" /> Save AI Thresholds
          </button>

          {!isLive && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Demo Simulation Controls</div>
                  <div className="text-slate-500">Last action: {snapshot.simulationState.lastActionLabel}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onDemoAction(snapshot.simulationState.running ? 'stop' : 'start')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-800 hover:bg-slate-50"
                  >
                    {snapshot.simulationState.running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {snapshot.simulationState.running ? 'Pause' : 'Resume'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDemoAction('reset')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset Demo
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onDemoAction('move_cart', { direction: 'INBOUND' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1D6FE8] text-white"
                >
                  <Zap className="w-3.5 h-3.5" /> Trigger Inbound Crossing
                </button>
                <button
                  type="button"
                  onClick={() => onDemoAction('rack_burst')}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                >
                  Trigger Stationary Stray Burst
                </button>
                <button
                  type="button"
                  onClick={() => onDemoAction('shock_event', { toteId: snapshot.totes[0]?.toteId ?? 'TOTE-01', peakG: 3.5 })}
                  className="px-3 py-1.5 rounded-lg border border-red-300 bg-red-50 text-red-800"
                >
                  Simulate Shock Impact (3.5 G)
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: RULES */}
      {tab === 'RULES' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Shock Threshold (G)</label>
              <input
                type="number"
                step="0.1"
                value={Number.isFinite(config.systemSettings.shockThresholdG) ? config.systemSettings.shockThresholdG : 2.5}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      shockThresholdG: safeNum(e.target.value, config.systemSettings.shockThresholdG),
                    },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Temp Deviation (°C)</label>
              <input
                type="number"
                step="0.5"
                value={Number.isFinite(config.systemSettings.tempDeviationThresholdC) ? config.systemSettings.tempDeviationThresholdC : 6}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      tempDeviationThresholdC: safeNum(e.target.value, config.systemSettings.tempDeviationThresholdC),
                    },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">BLE Stale Window (s)</label>
              <input
                type="number"
                value={Number.isFinite(config.systemSettings.bleStaleThresholdSec) ? config.systemSettings.bleStaleThresholdSec : 6}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      bleStaleThresholdSec: safeNum(e.target.value, config.systemSettings.bleStaleThresholdSec),
                    },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">RF Noise Floor (dBm)</label>
              <input
                type="number"
                value={Number.isFinite(config.systemSettings.rfNoiseFloorDbm) ? config.systemSettings.rfNoiseFloorDbm : -82}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      rfNoiseFloorDbm: safeNum(e.target.value, config.systemSettings.rfNoiseFloorDbm),
                    },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium"
          >
            <Save className="w-3.5 h-3.5" /> Save Rules
          </button>
        </div>
      )}

      {/* TAB 4: ALERTS */}
      {tab === 'ALERTS' && (
        <div className="space-y-3 text-xs">
          {snapshot.anomalies.length > 0 ? (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {snapshot.anomalies.slice(0, 15).map((a) => (
                <div key={a.id} className="p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {a.toteId} · {a.anomalyType.replace('_', ' ')} ({a.measuredValue} {a.unit})
                    </div>
                    <div className="text-slate-500">{a.description}</div>
                  </div>
                  {!a.acknowledged ? (
                    <button
                      type="button"
                      onClick={() => onAckAnomaly(a.id)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
                    >
                      Acknowledge
                    </button>
                  ) : (
                    <span className="text-emerald-700 font-medium">Acknowledged</span>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center text-slate-500 border border-dashed border-slate-200 rounded-lg">
              No active shock or thermal alerts recorded.
            </div>
          )}
        </div>
      )}

      {/* TAB 5: INTEGRATION */}
      {tab === 'INTEGRATION' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">UHF RFID Latest URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('rfid_latest')}
                    className="text-[11px] font-medium text-[#1D6FE8] hover:underline"
                  >
                    View Live Data
                  </button>
                )}
              </div>
              <input
                type="text"
                value={config.gatewayApis.rfidLatestUrl}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    gatewayApis: { ...config.gatewayApis, rfidLatestUrl: e.target.value },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">UHF RFID History URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('rfid_history')}
                    className="text-[11px] font-medium text-[#1D6FE8] hover:underline"
                  >
                    View Live Data
                  </button>
                )}
              </div>
              <input
                type="text"
                value={config.gatewayApis.rfidHistoryUrl}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    gatewayApis: { ...config.gatewayApis, rfidHistoryUrl: e.target.value },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">BLE Latest URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('ble_latest')}
                    className="text-[11px] font-medium text-[#1D6FE8] hover:underline"
                  >
                    View Live Data
                  </button>
                )}
              </div>
              <input
                type="text"
                value={config.gatewayApis.bleLatestUrl}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    gatewayApis: { ...config.gatewayApis, bleLatestUrl: e.target.value },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">BLE History URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('ble_history')}
                    className="text-[11px] font-medium text-[#1D6FE8] hover:underline"
                  >
                    View Live Data
                  </button>
                )}
              </div>
              <input
                type="text"
                value={config.gatewayApis.bleHistoryUrl}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    gatewayApis: { ...config.gatewayApis, bleHistoryUrl: e.target.value },
                  })
                }
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1D6FE8] text-white font-medium"
            >
              <Save className="w-3.5 h-3.5" /> Save Gateway URLs
            </button>
            <button
              type="button"
              disabled={refreshingLive}
              onClick={onRefreshLive}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
              Sync Live APIs
            </button>
            <button
              type="button"
              onClick={onProbeHardware}
              className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              Probe Hardware
            </button>
          </div>
        </div>
      )}

      {/* TAB 6: USERS */}
      {tab === 'USERS' && (
        <div className="space-y-4 text-xs">
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-2.5 px-4">Operator</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Assigned Zone</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="py-2.5 px-4 font-medium text-slate-900">Warehouse Supervisor</td>
                  <td className="py-2.5 px-3 text-slate-600">Administrator</td>
                  <td className="py-2.5 px-3 text-slate-600">{warehouseName}</td>
                  <td className="py-2.5 px-4 text-right text-emerald-700 font-medium">Active</td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 font-medium text-slate-900">Portal Verification Operator</td>
                  <td className="py-2.5 px-3 text-slate-600">Operator</td>
                  <td className="py-2.5 px-3 text-slate-600">Dock Portal</td>
                  <td className="py-2.5 px-4 text-right text-emerald-700 font-medium">Active</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
