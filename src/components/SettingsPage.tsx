import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import type {
  DashboardSnapshot,
  HardwareConfig,
  MlOperatorRole,
  NotificationRuleConfig,
  OperatingMode,
} from '../types/telemetry.ts';
import type { NavSection } from './DashboardPage.tsx';

type SettingsTab = 'SYSTEM' | 'AI_MODEL' | 'RULES' | 'ALERTS' | 'INTEGRATION' | 'USERS';

interface OperatorRow {
  operatorId: string;
  email: string | null;
  operatorName: string;
  role: MlOperatorRole;
  createdAt: string;
}

export const SettingsPage: React.FC<{
  snapshot: DashboardSnapshot;
  warehouseName: string;
  switchingMode: boolean;
  refreshingLive: boolean;
  onSwitchMode: (mode: OperatingMode) => Promise<void>;
  onRefreshLive: () => Promise<void>;
  onSaveConfig: (config: HardwareConfig) => Promise<void>;
  onProbeHardware: () => Promise<void>;
  onAckAnomaly: (id: string) => Promise<void>;
  onAckNotification: (id: string) => Promise<void>;
  onUpdateNotificationRule: (
    rule: Pick<NotificationRuleConfig, 'ruleId' | 'enabled' | 'thresholdValue' | 'windowMinutes' | 'severity'>
  ) => Promise<void>;
  onDemoAction: (action: string, params?: Record<string, unknown>) => Promise<void>;
  onInspectApi?: (key: 'rfid_latest' | 'rfid_history' | 'ble_latest' | 'ble_history') => void;
  onNavigate?: (section: NavSection) => void;
  onRefreshSnapshot?: () => Promise<void>;
}> = ({
  snapshot,
  warehouseName,
  switchingMode,
  refreshingLive,
  onSwitchMode,
  onRefreshLive,
  onSaveConfig,
  onProbeHardware,
  onAckAnomaly,
  onAckNotification,
  onUpdateNotificationRule,
  onDemoAction,
  onInspectApi,
  onNavigate,
  onRefreshSnapshot,
}) => {
  const { session, authFetch, openAuthModal } = useAuth();
  const [tab, setTab] = useState<SettingsTab>('SYSTEM');
  const [config, setConfig] = useState<HardwareConfig>(snapshot.hardwareConfig);
  const [warehouseDraft, setWarehouseDraft] = useState<string | null>(null);
  const [ruleDrafts, setRuleDrafts] = useState<NotificationRuleConfig[]>(snapshot.notificationRules ?? []);
  const [savingRuleId, setSavingRuleId] = useState<string | null>(null);
  const [operators, setOperators] = useState<OperatorRow[]>([]);
  const [loadingOperators, setLoadingOperators] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aiActionBusy, setAiActionBusy] = useState(false);
  const [latestTrainedModel, setLatestTrainedModel] = useState<{
    modelVersion: string;
    trainedAt: string;
    status: string;
  } | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setConfig(snapshot.hardwareConfig);
  }, [snapshot.hardwareConfig]);

  useEffect(() => {
    setRuleDrafts(snapshot.notificationRules ?? []);
  }, [snapshot.notificationRules]);

  const loadOperators = useCallback(async () => {
    if (session.role !== 'ADMIN') return;
    setLoadingOperators(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/auth/operators');
      const data = (await res.json()) as { operators?: OperatorRow[]; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setOperators(data.operators ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load operators');
    } finally {
      setLoadingOperators(false);
    }
  }, [authFetch, session.role]);

  useEffect(() => {
    if (tab === 'USERS' && session.role === 'ADMIN') {
      void loadOperators();
    }
  }, [tab, session.role, loadOperators]);

  const loadAiModelStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/models/performance');
      if (!res.ok) return;
      const data = (await res.json()) as {
        overview?: { models?: Array<{ modelVersion: string; trainedAt: string; status: string }> };
      };
      const first = data.overview?.models?.[0] ?? null;
      setLatestTrainedModel(first);
    } catch {
      // Ignore background fetch error
    }
  }, []);

  useEffect(() => {
    if (tab === 'AI_MODEL' || tab === 'SYSTEM') {
      void loadAiModelStatus();
    }
  }, [tab, snapshot.modelVersion, loadAiModelStatus]);

  const handleSetAiPolicy = async (policy: 'ACTIVE_TRAINED' | 'SAFE_ABSTENTION') => {
    if (!session.authenticated || !session.canDeploy) {
      openAuthModal();
      return;
    }
    setAiActionBusy(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      if (policy === 'SAFE_ABSTENTION') {
        const res = await authFetch('/api/training/models/undeploy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reason: 'Operator selected Manual review in Settings' }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setSavedMsg('Manual review is on.');
      } else if (latestTrainedModel?.modelVersion) {
        const res = await authFetch(
          `/api/training/models/${encodeURIComponent(latestTrainedModel.modelVersion)}/deploy`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'Enabled active trained GBDT fusion model in Settings' }),
          }
        );
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setSavedMsg('Automatic decisions are on.');
      } else {
        const res = await authFetch('/api/settings/ai-retrain', { method: 'POST' });
        const data = (await res.json()) as { modelVersion?: string; error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setSavedMsg('Automatic decisions are on.');
      }
      await loadAiModelStatus();
      if (onRefreshSnapshot) await onRefreshSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not change decision mode');
    } finally {
      setAiActionBusy(false);
    }
  };

  const handleTrainModel = async (activate: boolean) => {
    if (!session.authenticated || !(activate ? session.canDeploy : session.canTrain)) {
      openAuthModal();
      return;
    }
    setAiActionBusy(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const res = await authFetch(activate ? '/api/settings/ai-retrain' : '/api/training/train', { method: 'POST' });
      const data = (await res.json()) as { modelVersion?: string; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSavedMsg(activate
        ? 'Training complete. Changes are active.'
        : 'Training complete. Select Use latest training to apply it.');
      await loadAiModelStatus();
      if (onRefreshSnapshot) await onRefreshSnapshot();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Training failed');
    } finally {
      setAiActionBusy(false);
    }
  };

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';

  const safeNum = (raw: string, fallback: number) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      await onSaveConfig(tab === 'SYSTEM' && warehouseDraft !== null
        ? { ...config, warehouseName: warehouseDraft }
        : config);
      if (tab === 'SYSTEM') setWarehouseDraft(null);
      setSavedMsg('System configuration saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRule = async (rule: NotificationRuleConfig) => {
    setSavingRuleId(rule.ruleId);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      await onUpdateNotificationRule({
        ruleId: rule.ruleId,
        enabled: rule.enabled,
        thresholdValue: rule.thresholdValue,
        windowMinutes: rule.windowMinutes,
        severity: rule.severity,
      });
      setSavedMsg(`Updated notification trigger rule: ${rule.label}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update rule');
    } finally {
      setSavingRuleId(null);
    }
  };

  const handleUpdateRole = async (operatorId: string, role: MlOperatorRole) => {
    setErrorMsg(null);
    setSavedMsg(null);
    try {
      const res = await authFetch(`/api/auth/operators/${encodeURIComponent(operatorId)}/role`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      const data = (await res.json()) as { operators?: OperatorRow[]; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setOperators(data.operators ?? []);
      setSavedMsg(`Updated operator role to ${role}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update operator role');
    }
  };

  return (
    <div className="warehouse-panel warehouse-card warehouse-stack">
      {/* Sub-navigation Tabs */}
      <div role="group" aria-label="Settings sections" className="flex flex-wrap items-center gap-2 border-b border-outline pb-4 text-xs">
        {(
          [
            { id: 'SYSTEM', label: 'System' },
            { id: 'AI_MODEL', label: 'Decisions' },
            { id: 'RULES', label: 'Rules' },
            { id: 'ALERTS', label: 'Alerts' },
            { id: 'INTEGRATION', label: 'Connections' },
            { id: 'USERS', label: 'Users' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            aria-pressed={tab === item.id}
            className="warehouse-tab"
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

      {errorMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: SYSTEM */}
      {tab === 'SYSTEM' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-x-10 gap-y-7 text-xs">
          {/* Left Column */}
          <div className="xl:col-span-6 space-y-5">
            <div className="grid items-center gap-2 sm:grid-cols-3 sm:gap-3">
              <span className="font-medium text-slate-700">Operating mode</span>
              <div role="group" aria-label="Operating mode" className="warehouse-toggle-group flex flex-wrap items-center sm:col-span-2">
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={() => onSwitchMode('LIVE_HARDWARE')}
                  aria-pressed={isLive}
                  className="warehouse-toggle-option flex-1"
                >
                  Live readings
                </button>
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={() => onSwitchMode('SIMULATION')}
                  aria-pressed={!isLive}
                  className="warehouse-toggle-option flex-1"
                  data-tone="accent"
                >
                  Demo readings
                </button>
              </div>
            </div>

            <div className="grid items-center gap-2 sm:grid-cols-3 sm:gap-3">
              <label htmlFor="settings-warehouse-name" className="font-medium text-slate-700">Warehouse name</label>
              <input id="settings-warehouse-name"
                type="text"
                value={warehouseDraft ?? config.warehouseName ?? ''}
                onChange={(e) => setWarehouseDraft(e.target.value)}
                maxLength={100}
                className="warehouse-field sm:col-span-2"
              />
            </div>

          </div>

          {/* Right Column: Decision settings */}
          <div className="xl:col-span-6 space-y-5 border-t border-outline pt-6 xl:border-t-0 xl:border-l xl:pl-6 xl:pt-0">
            <h2 className="warehouse-subsection-title">Decision settings</h2>

            <div className="grid items-center gap-2 sm:grid-cols-3 sm:gap-3">
              <label htmlFor="settings-confidence" className="font-medium text-slate-700">Minimum confidence</label>
              <input id="settings-confidence"
                type="number"
                step="0.02"
                min="0.5"
                max="0.99"
                value={Number.isFinite(config.systemSettings.confidenceAcceptThreshold) ? config.systemSettings.confidenceAcceptThreshold : ''}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      confidenceAcceptThreshold: safeNum(e.target.value, config.systemSettings.confidenceAcceptThreshold),
                    },
                  })
                }
                className="warehouse-field sm:col-span-2"
              />
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium rounded-lg bg-action text-white hover:bg-action-hover disabled:opacity-50"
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
          {/* Decision mode & Active Backend Model Setting */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="warehouse-subsection-title">Decision mode</h3>
              </div>
              <span
                className={`px-2.5 py-1 rounded-md border text-caption font-semibold ${
                  snapshot.activeModelStatus.isTrainedModel
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-900 border-amber-200'
                }`}
              >
                {snapshot.activeModelStatus.isTrainedModel ? 'Automatic' : 'Manual review'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div role="group" aria-label="Decision mode" className="warehouse-toggle-group inline-flex flex-wrap items-center">
                <button
                  type="button"
                  disabled={aiActionBusy}
                  onClick={() => void handleSetAiPolicy('ACTIVE_TRAINED')}
                  aria-pressed={snapshot.activeModelStatus.isTrainedModel}
                  className="warehouse-toggle-option"
                >
                  {latestTrainedModel && latestTrainedModel.modelVersion !== snapshot.activeModelStatus.modelVersion
                    ? 'Use latest training'
                    : 'Automatic decisions'}
                </button>
                <button
                  type="button"
                  disabled={aiActionBusy}
                  onClick={() => void handleSetAiPolicy('SAFE_ABSTENTION')}
                  aria-pressed={!snapshot.activeModelStatus.isTrainedModel}
                  className="warehouse-toggle-option"
                  data-tone="warm"
                >
                  Manual review
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={aiActionBusy} onClick={() => void handleTrainModel(false)} className="warehouse-primary inline-flex items-center gap-1.5 px-3.5 py-2">
                  <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${aiActionBusy ? 'animate-spin' : ''}`} />
                  {aiActionBusy ? 'Updating…' : 'Train'}
                </button>
                <button type="button" disabled={aiActionBusy} onClick={() => void handleTrainModel(true)} className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50">
                  Train and apply
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Accept above</label>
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
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Reject above</label>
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
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-action text-white font-medium"
          >
            <Save className="w-3.5 h-3.5" /> Save decision settings
          </button>

          {!isLive && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="warehouse-subsection-title">Demo Simulation Controls</h2>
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-action text-white"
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

      {/* TAB 3: RULES & NOTIFICATION TRIGGERS */}
      {tab === 'RULES' && (
        <div className="space-y-6 text-xs">
          <div className="space-y-3">
            <h3 className="warehouse-subsection-title">Sensor limits</h3>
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
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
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
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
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
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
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
                  className="w-full border border-slate-300 rounded-lg px-3 py-2"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-action text-white font-medium hover:bg-action-hover disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> Save Safety Thresholds
            </button>
          </div>

          <div className="border-t border-slate-200 pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="warehouse-subsection-title">Alert rules</h3>
              </div>
              <span className="text-caption text-slate-500">
                {ruleDrafts.filter((r) => r.enabled).length}/{ruleDrafts.length} active rules
              </span>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
              {ruleDrafts.map((rule) => (
                <div key={rule.ruleId} className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Enable ${rule.label}`}
                        checked={rule.enabled}
                        onChange={(e) =>
                          setRuleDrafts((prev) =>
                            prev.map((item) =>
                              item.ruleId === rule.ruleId ? { ...item, enabled: e.target.checked } : item
                            )
                          )
                        }
                      />
                      <span className="font-semibold text-slate-900">{rule.label}</span>
                      <span className="text-caption px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
                        {rule.ruleType}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 pl-5 lg:pl-0">
                    <label className="flex items-center gap-1.5">
                      <span className="text-slate-500">Threshold</span>
                      <input
                        type="number"
                        step="0.1"
                        value={rule.thresholdValue}
                        onChange={(e) =>
                          setRuleDrafts((prev) =>
                            prev.map((item) =>
                              item.ruleId === rule.ruleId
                                ? { ...item, thresholdValue: safeNum(e.target.value, item.thresholdValue) }
                                : item
                            )
                          )
                        }
                        className="w-20 border border-slate-300 rounded px-2 py-1"
                      />
                    </label>

                    <label className="flex items-center gap-1.5">
                      <span className="text-slate-500">Window (m)</span>
                      <input
                        type="number"
                        min="1"
                        max="1440"
                        value={rule.windowMinutes}
                        onChange={(e) =>
                          setRuleDrafts((prev) =>
                            prev.map((item) =>
                              item.ruleId === rule.ruleId
                                ? { ...item, windowMinutes: Math.max(1, Math.round(safeNum(e.target.value, item.windowMinutes))) }
                                : item
                            )
                          )
                        }
                        className="w-16 border border-slate-300 rounded px-2 py-1"
                      />
                    </label>

                    <select
                      aria-label={`Severity for ${rule.label}`}
                      value={rule.severity}
                      onChange={(e) =>
                        setRuleDrafts((prev) =>
                          prev.map((item) =>
                            item.ruleId === rule.ruleId
                              ? { ...item, severity: e.target.value as NotificationRuleConfig['severity'] }
                              : item
                          )
                        )
                      }
                      className="border border-slate-300 rounded px-2 py-1 bg-white text-caption"
                    >
                      <option value="MEDIUM">MEDIUM</option>
                      <option value="HIGH">HIGH</option>
                      <option value="CRITICAL">CRITICAL</option>
                    </select>

                    <button
                      type="button"
                      disabled={savingRuleId === rule.ruleId}
                      onClick={() => void handleSaveRule(rule)}
                      className="px-3 py-1.5 rounded-lg bg-ink text-white font-medium hover:bg-slate-800 disabled:opacity-50"
                    >
                      {savingRuleId === rule.ruleId ? 'Saving...' : 'Save Rule'}
                    </button>
                  </div>
                </div>
              ))}
              {ruleDrafts.length === 0 && (
                <div className="p-6 text-center text-slate-500">No alert rules yet.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ALERTS & AI MONITORING */}
      {tab === 'ALERTS' && (
        <div className="space-y-5 text-xs">
          {/* AI Validation & Drift Monitoring Summary */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-accent" />
                <span>Sensor status</span>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('analytics')}
                  className="text-accent font-medium hover:underline"
                >
                  View analytics
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-caption">
              <div className="p-2.5 rounded border border-slate-200 bg-white">
                <div className="text-slate-500 font-sans">Decision mode</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {snapshot.activeModelStatus.isTrainedModel
                    ? 'Automatic'
                    : 'Manual review'}
                </div>
              </div>
              <div className="p-2.5 rounded border border-slate-200 bg-white">
                <div className="text-slate-500 font-sans">RFID signal</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {snapshot.driftSummary.rssiDrift.status}
                </div>
              </div>
              <div className="p-2.5 rounded border border-slate-200 bg-white">
                <div className="text-slate-500 font-sans">Manual changes</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {snapshot.driftSummary.overrides.overrideRatePct !== null
                    ? `${snapshot.driftSummary.overrides.overrideRatePct.toFixed(1)}% (${snapshot.driftSummary.overrides.disagreementCount}/${snapshot.driftSummary.overrides.totalResolutions})`
                    : 'No resolutions yet'}
                </div>
              </div>
            </div>
          </div>

          {/* Configurable Notification Alerts */}
          <div className="space-y-2">
            <div className="font-semibold text-slate-900 flex items-center gap-2">
              <Bell className="w-4 h-4 text-slate-600" />
              <span>Triggered Rule Notifications ({snapshot.notifications.filter((n) => !n.acknowledged).length} open)</span>
            </div>
            {snapshot.notifications.length > 0 ? (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {snapshot.notifications.slice(0, 15).map((n) => (
                  <div key={n.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-caption font-semibold border ${
                            n.severity === 'CRITICAL'
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : n.severity === 'HIGH'
                                ? 'bg-amber-50 text-amber-900 border-amber-200'
                                : 'bg-accent-tint text-accent border-accent/25'
                          }`}
                        >
                          {n.severity}
                        </span>
                        <span className="font-semibold text-slate-900">{n.title}</span>
                        <span className="text-caption text-slate-500">{n.sourceMode}</span>
                      </div>
                      <div className="text-slate-600">{n.message}</div>
                      <div className="text-caption text-slate-500">
                        Measured {n.measuredValue} (Threshold {n.thresholdValue}) · {new Date(n.createdAt).toLocaleString('en-US', { hour12: false })}
                      </div>
                    </div>
                    {!n.acknowledged ? (
                      <button
                        type="button"
                        onClick={() => void onAckNotification(n.id)}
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
              <div className="py-6 text-center text-slate-500 border border-dashed border-slate-200 rounded-lg">
                No triggered rule notifications recorded.
              </div>
            )}
          </div>

          {/* Physical Handling Shock & Thermal Anomalies */}
          <div className="space-y-2">
            <div className="font-semibold text-slate-900">Physical Shock &amp; Thermal Excursions</div>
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
              <div className="py-6 text-center text-slate-500 border border-dashed border-slate-200 rounded-lg">
                No active shock or thermal alerts recorded.
              </div>
            )}
          </div>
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
                    className="text-caption font-medium text-accent hover:underline"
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
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">UHF RFID History URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('rfid_history')}
                    className="text-caption font-medium text-accent hover:underline"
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
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">BLE Latest URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('ble_latest')}
                    className="text-caption font-medium text-accent hover:underline"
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
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">BLE History URL</label>
                {onInspectApi && (
                  <button
                    type="button"
                    onClick={() => onInspectApi('ble_history')}
                    className="text-caption font-medium text-accent hover:underline"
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
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-action text-white font-medium"
            >
              <Save className="w-3.5 h-3.5" /> Save connections
            </button>
            <button
              type="button"
              disabled={refreshingLive}
              onClick={onRefreshLive}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
              Refresh readings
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

      {/* TAB 6: USERS & ROLE MANAGEMENT */}
      {tab === 'USERS' && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50">
            <div>
              <div className="font-semibold text-slate-900">
                Active Session: {session.authenticated ? session.operatorName || session.email : 'Not Signed In'}
              </div>
              <div className="text-caption text-slate-600 mt-0.5">
                Role: {session.role} · Warehouse: {warehouseName}
              </div>
            </div>
            <button
              type="button"
              onClick={openAuthModal}
              className="px-3.5 py-1.5 rounded-lg bg-action text-white font-medium hover:bg-action-hover"
            >
              {session.authenticated ? 'Switch Account' : 'Sign In'}
            </button>
          </div>

          {session.role === 'ADMIN' ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="warehouse-subsection-title">Warehouse users</h3>
                <button
                  type="button"
                  disabled={loadingOperators}
                  onClick={() => void loadOperators()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingOperators ? 'animate-spin' : ''}`} />
                  Refresh List
                </button>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-2.5 px-4">Operator</th>
                      <th className="py-2.5 px-3">Email / ID</th>
                      <th className="py-2.5 px-3">Created</th>
                      <th className="py-2.5 px-4 text-right">Assigned Role</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {operators.map((op) => (
                      <tr key={op.operatorId}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{op.operatorName}</td>
                        <td className="py-2.5 px-3 text-caption text-slate-600">{op.email || op.operatorId}</td>
                        <td className="py-2.5 px-3 text-caption text-slate-500">
                          {new Date(op.createdAt).toLocaleDateString('en-US')}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <select
                            aria-label={`Role for ${op.operatorName}`}
                            value={op.role}
                            onChange={(e) => void handleUpdateRole(op.operatorId, e.target.value as MlOperatorRole)}
                            className="px-2.5 py-1 rounded border border-slate-300 bg-white text-caption"
                          >
                            <option value="OPERATOR">OPERATOR</option>
                            <option value="MANAGER">MANAGER</option>
                            <option value="ADMIN">ADMIN</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                    {operators.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          {loadingOperators ? 'Loading registered operators...' : 'No local operator accounts registered yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
              Admin sign-in is required to view and modify warehouse operator role assignments.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
