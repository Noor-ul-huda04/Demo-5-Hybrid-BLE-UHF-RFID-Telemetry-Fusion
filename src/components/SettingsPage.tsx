import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  ChevronDown,
  Lock,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  ShieldCheck,
  Wifi,
  Zap,
} from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import type {
  DashboardSnapshot,
  GatewayApisConfig,
  GatewayConnectionTest,
  HardwareConfig,
  MlOperatorRole,
  NotificationRuleConfig,
  OperatingMode,
} from '../types/telemetry.ts';
import type { NavSection } from './DashboardPage.tsx';
import { ConnectionReadings } from './ConnectionReadings.tsx';
import { ConnectionOverview } from './ConnectionOverview.tsx';

export type SettingsTab = 'SYSTEM' | 'AI_MODEL' | 'RULES' | 'ALERTS' | 'INTEGRATION' | 'USERS';

const settingsSections = [
  { id: 'SYSTEM', label: 'System' },
  { id: 'AI_MODEL', label: 'Decisions' },
  { id: 'RULES', label: 'Rules' },
  { id: 'ALERTS', label: 'Alerts' },
  { id: 'INTEGRATION', label: 'Connections' },
  { id: 'USERS', label: 'Users' },
] as const;

const gatewayFeedGroups = [
  { id: 'rfid', title: 'UHF RFID reader', icon: Radio, tone: 'bg-accent-tint text-accent',
    fields: [['rfidLatestUrl', 'latest'], ['rfidHistoryUrl', 'history']] },
  { id: 'ble', title: 'BLE gateway', icon: Bluetooth, tone: 'bg-emerald-50 text-emerald-700',
    fields: [['bleLatestUrl', 'latest'], ['bleHistoryUrl', 'history']] },
] as const;

const refreshFields = [
  { field: 'pollIntervalMs', id: 'gateway-poll-interval', label: 'Latest readings', min: 2000, max: 60000, step: 500 },
  { field: 'historyPollIntervalMs', id: 'gateway-history-poll-interval', label: 'History', min: 5000, max: 300000, step: 1000 },
] as const;

interface OperatorRow {
  operatorId: string;
  email: string | null;
  operatorName: string;
  role: MlOperatorRole;
  createdAt: string;
}

export const SettingsPage: React.FC<{
  tab: SettingsTab;
  canManageSettings: boolean;
  onChangeTab: (tab: SettingsTab) => void;
  alerts: React.ReactNode;
  snapshot: DashboardSnapshot;
  warehouseName: string;
  switchingMode: boolean;
  onSwitchMode: (mode: OperatingMode) => Promise<void>;
  onSaveConfig: (config: HardwareConfig) => Promise<void>;
  onUpdateNotificationRule: (
    rule: Pick<NotificationRuleConfig, 'ruleId' | 'enabled' | 'thresholdValue' | 'windowMinutes' | 'severity'>
  ) => Promise<void>;
  onDemoAction: (action: string, params?: Record<string, unknown>) => Promise<void>;
  onNavigate?: (section: NavSection) => void;
  onRefreshSnapshot?: () => Promise<void>;
}> = ({
  tab: requestedTab,
  canManageSettings,
  onChangeTab,
  alerts,
  snapshot,
  warehouseName,
  switchingMode,
  onSwitchMode,
  onSaveConfig,
  onUpdateNotificationRule,
  onDemoAction,
  onNavigate,
  onRefreshSnapshot,
}) => {
  const { session, authFetch, openSignIn, previewRole, setPreviewRole } = useAuth();
  const tab = canManageSettings || requestedTab === 'ALERTS' ? requestedTab : null;
  const [config, setConfig] = useState<HardwareConfig>(snapshot.hardwareConfig);
  const [warehouseDraft, setWarehouseDraft] = useState<string | null>(null);
  const [gatewayDraft, setGatewayDraft] = useState<GatewayApisConfig | null>(null);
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
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionTest, setConnectionTest] = useState<GatewayConnectionTest | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const testConnection = async () => {
    setTestingConnection(true);
    setConnectionTest(null);
    setConnectionError(null);
    try {
      const response = await authFetch('/api/gateway/test', { method: 'POST' });
      if (response.status === 401) openSignIn();
      if (!response.ok) {
        setConnectionError(response.status === 403
          ? 'An administrator account is required to test connections.'
          : 'Could not test the connection. Check that Live mode is active and try again.');
        return;
      }
      setConnectionTest(await response.json() as GatewayConnectionTest);
    } catch {
      setConnectionError('Could not test the connection. Please try again.');
    } finally {
      setTestingConnection(false);
    }
  };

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
      openSignIn();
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
      openSignIn();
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
  const simulationState = snapshot.simulationState;
  const gatewayApis = gatewayDraft ?? config.gatewayApis;

  const updateGatewayApis = (patch: Partial<GatewayApisConfig>) => {
    setGatewayDraft((current) => ({ ...(current ?? config.gatewayApis), ...patch }));
  };

  const safeNum = (raw: string, fallback: number) => {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const payload =
        tab === 'SYSTEM' && warehouseDraft !== null
          ? { ...config, warehouseName: warehouseDraft }
          : tab === 'INTEGRATION' && gatewayDraft !== null
            ? { ...config, gatewayApis: gatewayDraft }
            : config;
      await onSaveConfig(payload);
      if (tab === 'SYSTEM') setWarehouseDraft(null);
      if (tab === 'INTEGRATION') {
        setGatewayDraft(null);
        setConnectionTest(null);
        setConnectionError(null);
      }
      setSavedMsg(tab === 'INTEGRATION' ? 'Gateway connection settings saved.' : 'System configuration saved.');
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
    <div className={tab === 'ALERTS' ? 'warehouse-stack' : 'warehouse-panel warehouse-card warehouse-stack'}>
      <div role="group" aria-label="Settings sections" className="warehouse-toggle-group flex max-w-full flex-wrap items-center text-xs">
        {settingsSections.map((item) => {
          const locked = !canManageSettings && item.id !== 'ALERTS';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeTab(item.id)}
              aria-pressed={requestedTab === item.id}
              className="warehouse-tab inline-flex min-w-0 flex-auto items-center justify-center gap-1.5 whitespace-normal sm:flex-none"
            >
              {item.label}
              {locked && (
                <>
                  <Lock className="size-3.5" aria-hidden="true" />
                  <span className="sr-only"> (administrator access)</span>
                </>
              )}
            </button>
          );
        })}
      </div>

      {tab === null && (
        <section className="space-y-3" aria-labelledby="settings-access-title">
          <h2 id="settings-access-title" className="warehouse-subsection-title">
            {settingsSections.find((item) => item.id === requestedTab)?.label} access
          </h2>
          <p className="text-sm text-slate-600">This section requires an administrator account.</p>
          {session.authenticated && session.role === 'ADMIN' && previewRole ? (
            <button type="button" className="warehouse-secondary" onClick={() => setPreviewRole(null)}>Exit role preview</button>
          ) : (
            <button type="button" className="warehouse-secondary" onClick={openSignIn}>
              {session.authenticated ? 'Switch account' : 'Sign in'}
            </button>
          )}
        </section>
      )}

      {canManageSettings && savedMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{savedMsg}</span>
        </div>
      )}

      {canManageSettings && errorMsg && (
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
                  data-tone="green"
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

          {!isLive && simulationState && (
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="warehouse-subsection-title">Demo controls</h2>
                  <div className="text-slate-500">Last action: {simulationState.lastActionLabel}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onDemoAction(simulationState.running ? 'stop' : 'start')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-800 hover:bg-slate-50"
                  >
                    {simulationState.running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {simulationState.running ? 'Pause' : 'Resume'}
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
                <label className="block font-medium text-slate-700 mb-1">Shock threshold (g)</label>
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
                <label className="block font-medium text-slate-700 mb-1">Temperature deviation (°C)</label>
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
                <label htmlFor="temperature-warning-limit" className="block font-medium text-slate-700 mb-1">Maximum tote temperature (°C)</label>
                <input
                  id="temperature-warning-limit"
                  type="number"
                  step="0.5"
                  min={-80}
                  max={100}
                  value={config.systemSettings.temperatureWarningLimitC ?? ''}
                  onChange={(e) => setConfig({
                    ...config,
                    systemSettings: {
                      ...config.systemSettings,
                      temperatureWarningLimitC: e.target.value === '' ? null : e.target.valueAsNumber,
                    },
                  })}
                  placeholder="Use the tote’s usual range"
                  className="warehouse-field w-full"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">BLE reading age limit (s)</label>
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
                <label className="block font-medium text-slate-700 mb-1">RF noise floor (dBm)</label>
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

      {tab === 'ALERTS' && alerts}

      {tab === 'ALERTS' && canManageSettings && (
          <section className="warehouse-panel warehouse-card space-y-3 text-xs">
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
          </section>
      )}

      {/* TAB 5: INTEGRATION */}
      {tab === 'INTEGRATION' && (
        <section className="min-w-0 space-y-6 text-xs" aria-labelledby="connection-test-title">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-outline bg-linear-to-br from-accent-tint to-white px-4 py-4 sm:px-5 sm:py-5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-accent">
                <Wifi className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2 id="connection-test-title" className="warehouse-section-title">Sensor connections</h2>
                <p className="mt-0.5 text-slate-600">
                  {!isLive ? 'Switch to Live mode to see and test your sensor feeds.'
                    : gatewayDraft !== null ? 'Save your connection changes before testing.'
                    : !config.gatewayApis.enabled ? 'Sensor updates are paused. Enable them in Gateway settings.'
                    : 'Check whether the RFID reader and BLE gateway are sending data.'}
                </p>
              </div>
            </div>
            {isLive ? (
              <button
                type="button"
                disabled={testingConnection || saving || !config.gatewayApis.enabled || gatewayDraft !== null}
                onClick={() => void testConnection()}
                className="warehouse-primary inline-flex min-h-10 items-center gap-2 px-4 text-xs"
              >
                <RefreshCw aria-hidden="true" className={`size-4 ${testingConnection ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                {testingConnection ? 'Testing connection…' : 'Test connection'}
              </button>
            ) : (
              <button type="button" disabled={switchingMode} onClick={() => {
                setConnectionTest(null);
                setConnectionError(null);
                void onSwitchMode('LIVE_HARDWARE');
              }} className="warehouse-primary inline-flex min-h-10 items-center px-4 text-xs">
                {switchingMode ? 'Switching…' : 'Switch to Live'}
              </button>
            )}
          </div>

          {isLive && (
            <>
              {connectionError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">{connectionError}</p>}
              <ConnectionOverview gateway={snapshot.liveGateway} test={connectionTest} enabled={config.gatewayApis.enabled} />
              <ConnectionReadings snapshot={snapshot} />
            </>
          )}

          <details className="group rounded-2xl border border-outline bg-white">
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-xl px-4 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action [&::-webkit-details-marker]:hidden">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-inset text-accent">
                <Settings2 className="size-4" aria-hidden="true" />
              </span>
              <span className="grow text-sm font-semibold text-ink">Gateway settings</span>
              {gatewayDraft !== null && <span className="text-caption font-medium text-amber-700">Unsaved changes</span>}
              <ChevronDown className="size-4 shrink-0 text-slate-600 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSave();
              }}
              className="@container rounded-b-2xl border-t border-outline bg-canvas/60"
            >
              <div className="space-y-5 p-4 sm:p-5">
                <div className="flex items-center justify-between gap-4 rounded-xl border border-outline bg-white px-4 py-2.5">
                  <div>
                    <h3 id="gateway-updates-label" className="font-semibold text-ink">Sensor updates</h3>
                    <p className="text-caption text-slate-600">Automatically fetch readings in Live mode.</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-labelledby="gateway-updates-label"
                    aria-checked={gatewayApis.enabled}
                    disabled={saving}
                    onClick={() => updateGatewayApis({ enabled: !gatewayApis.enabled })}
                    className="warehouse-switch rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
                  >
                    <span className="warehouse-switch-track" aria-hidden="true"><span className="warehouse-switch-thumb" /></span>
                  </button>
                </div>
                <section className="space-y-2.5" aria-labelledby="gateway-addresses-title">
                  <h3 id="gateway-addresses-title" className="warehouse-subsection-title">Feed addresses</h3>
                  <div className="grid gap-3 @min-[40rem]:grid-cols-2">
                    {gatewayFeedGroups.map(({ id, title, icon: Icon, tone, fields }) => (
                      <section key={id} aria-labelledby={`gateway-${id}-heading`} className="min-w-0 space-y-3 rounded-xl border border-outline bg-white p-4">
                        <div className="flex items-center gap-2.5">
                          <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${tone}`}>
                            <Icon className="size-4" aria-hidden="true" />
                          </span>
                          <h4 id={`gateway-${id}-heading`} className="font-semibold text-ink">{title}</h4>
                        </div>
                        {fields.map(([field, kind]) => {
                          const inputId = `gateway-${id}-${kind}-url`;
                          return (
                            <div key={field} className="space-y-1">
                              <label htmlFor={inputId} className="block font-medium text-slate-700">
                                <span className="sr-only">{id === 'rfid' ? 'UHF RFID' : 'BLE'} </span>
                                {kind === 'latest' ? 'Latest readings URL' : 'History URL'}
                              </label>
                              <input
                                id={inputId}
                                type="url"
                                required
                                disabled={saving}
                                spellCheck={false}
                                placeholder="https://"
                                value={gatewayApis[field]}
                                onChange={(e) => updateGatewayApis({ [field]: e.target.value })}
                                className="warehouse-field block w-full"
                              />
                            </div>
                          );
                        })}
                      </section>
                    ))}
                  </div>
                </section>
                <section className="space-y-3 rounded-xl border border-outline bg-white p-4" aria-labelledby="gateway-refresh-title">
                  <h3 id="gateway-refresh-title" className="warehouse-subsection-title">Refresh intervals</h3>
                  <div className="grid gap-3 @min-[24rem]:grid-cols-2">
                    {refreshFields.map(({ field, id, label, min, max, step }) => (
                      <div key={id} className="space-y-1">
                        <label htmlFor={id} className="block font-medium text-slate-700">
                          {label}<span className="sr-only"> refresh in milliseconds</span>
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            id={id}
                            type="number"
                            min={min}
                            max={max}
                            step={step}
                            required
                            disabled={saving}
                            value={Number.isFinite(gatewayApis[field]) ? gatewayApis[field] : ''}
                            onChange={(e) => updateGatewayApis({ [field]: safeNum(e.target.value, gatewayApis[field]) })}
                            className="warehouse-field w-28 tabular-nums"
                          />
                          <span className="text-caption text-slate-600" aria-hidden="true">ms</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 rounded-b-2xl border-t border-outline bg-white px-4 py-3 sm:px-5">
                {gatewayDraft !== null && (
                  <button
                    type="button"
                    disabled={saving || testingConnection}
                    onClick={() => setGatewayDraft(null)}
                    className="warehouse-secondary min-h-10 px-4 text-xs"
                  >
                    Discard
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || testingConnection || gatewayDraft === null}
                  className="warehouse-primary inline-flex min-h-10 items-center gap-2 px-4 text-xs"
                >
                  <Save className="size-3.5" aria-hidden="true" />
                  {saving ? 'Saving…' : 'Save settings'}
                </button>
              </div>
            </form>
          </details>
        </section>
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
              onClick={openSignIn}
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
              <div tabIndex={0} role="region" aria-label="Operator accounts" className="warehouse-table-frame">
                <table className="warehouse-table">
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
