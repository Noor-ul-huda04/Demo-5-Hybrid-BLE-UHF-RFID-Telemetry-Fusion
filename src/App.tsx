import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Box,
  Cpu,
  LayoutGrid,
  ListTodo,
  Lock,
  Menu,
  Settings,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import type { User as FirebaseUser } from 'firebase/auth';
import { AnalyticsPage } from './components/AnalyticsPage.tsx';
import { DashboardPage, type NavSection } from './components/DashboardPage.tsx';
import { DevicesPage, type GatewayApiKey } from './components/DevicesPage.tsx';
import { EventsPage } from './components/EventsPage.tsx';
import { InventoryPage } from './components/InventoryPage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
import { firebaseProjectId, firestoreDatabaseId } from './lib/firebase.ts';
import {
  clearSyncCache,
  ensureOperatorProfile,
  loadTotesFromFirestore,
  loadWarehouseSettingsFromFirestore,
  subscribeCloudSummary,
  syncBleReadingsToFirestore,
  syncEventsToFirestore,
  syncRfidSnapshotsToFirestore,
  syncTotesToFirestore,
  syncWarehouseSettingsToFirestore,
  type CloudSyncCounts,
} from './lib/firestoreSync.ts';
import type {
  DashboardSnapshot,
  HardwareConfig,
  NotificationRuleConfig,
  OperatingMode,
  SystemConnectivityStatus,
  ToteRecord,
  UserRole,
} from './types/telemetry.ts';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
  { id: 'events', label: 'Events', icon: ListTodo },
  { id: 'inventory', label: 'Inventory', icon: Box },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'devices', label: 'Devices', icon: Cpu },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ROLE_NAV_ALLOWLIST: Record<UserRole, NavSection[]> = {
  OPERATOR: ['dashboard', 'events', 'inventory', 'devices'],
  MANAGER: ['dashboard', 'events', 'inventory', 'analytics', 'devices'],
  ADMIN: ['dashboard', 'events', 'inventory', 'analytics', 'devices', 'settings'],
};

const PAGE_HEADERS: Record<NavSection, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Hybrid BLE + UHF RFID Telemetry Fusion',
  },
  events: {
    title: 'Events',
    subtitle: 'View, filter and verify all movement events with AI confidence & reasons',
  },
  inventory: {
    title: 'Inventory',
    subtitle: 'Tote / Product Management',
  },
  analytics: {
    title: 'Analytics',
    subtitle: 'Movement, Operational Throughput and Sensor Comparison',
  },
  devices: {
    title: 'Devices',
    subtitle: 'Hardware Management, 3D Portal Twin & Gateway Diagnostics',
  },
  settings: {
    title: 'Settings',
    subtitle: 'System Configuration, AI Fusion Policy, Notification Rules & Operator Access',
  },
};

function systemStatusBadge(status: SystemConnectivityStatus): {
  label: string;
  pillCls: string;
  dotCls: string;
  title: string;
} {
  if (status === 'LIVE') {
    return {
      label: 'LIVE',
      pillCls: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
      dotCls: 'bg-emerald-500',
      title: 'Connected to live UHF RFID and BLE gateways. Click to switch mode.',
    };
  }
  if (status === 'DEGRADED') {
    return {
      label: 'DEGRADED',
      pillCls: 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100',
      dotCls: 'bg-amber-500',
      title: 'Partial live gateway connectivity. Missing sensors remain explicit. Click to switch mode.',
    };
  }
  if (status === 'OFFLINE') {
    return {
      label: 'OFFLINE',
      pillCls: 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100',
      dotCls: 'bg-red-500',
      title: 'Live gateways unreachable. Click to switch to Simulation mode.',
    };
  }
  return {
    label: 'SIMULATED',
    pillCls: 'border-accent/25 bg-accent-tint text-accent hover:bg-accent-tint',
    dotCls: 'bg-accent',
    title: 'Running isolated D5 physics simulation. Click to switch to Live Hardware mode.',
  };
}

function AppShell() {
  const {
    firebaseUser,
    authReady,
    session,
    hasLocalOperators,
    effectiveRole,
    previewRole,
    setPreviewRole,
    authModalOpen,
    openAuthModal,
    closeAuthModal,
    signInGoogle,
    signInLocal,
    signOutAll,
    authFetch,
  } = useAuth();

  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);

  const [warehouseName, setWarehouseName] = useState('Warehouse A');
  const [eventSearchSeed, setEventSearchSeed] = useState('');
  const [selectedApiKey, setSelectedApiKey] = useState<GatewayApiKey>('rfid_latest');
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  // Unified Sign-In Modal state
  const [authTab, setAuthTab] = useState<'google' | 'local'>('google');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [cloudCounts, setCloudCounts] = useState<CloudSyncCounts | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const hydratedUidRef = useRef<string | null>(null);
  const lastCloudSyncMsRef = useRef<number>(0);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const allowedSections = useMemo(() => ROLE_NAV_ALLOWLIST[effectiveRole], [effectiveRole]);
  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => allowedSections.includes(item.id)),
    [allowedSections]
  );

  useEffect(() => {
    if (!allowedSections.includes(section)) {
      setSection('dashboard');
    }
  }, [allowedSections, section]);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/snapshot');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as DashboardSnapshot;
      setSnapshot(data);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load telemetry snapshot');
    }
  }, []);

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.onopen = () => {
        if (!unmounted) setWsConnected(true);
      };
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data as string) as { type: string; data?: DashboardSnapshot };
          if (parsed.type === 'snapshot' && parsed.data && !unmounted) {
            setSnapshot(parsed.data);
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onclose = () => {
        if (!unmounted) {
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    };

    connect();
    return () => {
      unmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (notifRef.current && !notifRef.current.contains(target)) setShowNotifications(false);
      if (profileRef.current && !profileRef.current.contains(target)) setShowProfile(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowNotifications(false);
        setShowProfile(false);
        setMobileMenuOpen(false);
        closeAuthModal();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [closeAuthModal]);

  useEffect(() => {
    if (!firebaseUser) {
      hydratedUidRef.current = null;
      clearSyncCache();
      setCloudCounts(null);
    }
  }, [firebaseUser]);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    const unsub = subscribeCloudSummary(firebaseUser, (counts) => {
      setCloudCounts(counts);
    });
    return () => unsub();
  }, [authReady, firebaseUser]);

  const formatCloudError = useCallback((err: unknown): string => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Quota exceeded')) {
      return `Firestore daily quota exceeded (resets tomorrow). Upgrade console: https://console.firebase.google.com/project/${firebaseProjectId}/firestore/databases/${firestoreDatabaseId}/data?openUpgradeDialog=true`;
    }
    return msg;
  }, []);

  const syncAllToCloud = useCallback(
    async (user: FirebaseUser, activeSnap: DashboardSnapshot, whName: string) => {
      setCloudSyncing(true);
      try {
        await ensureOperatorProfile(user, whName);
        await syncWarehouseSettingsToFirestore(user, whName, activeSnap);
        await syncTotesToFirestore(user, activeSnap.totes);
        await syncBleReadingsToFirestore(user, activeSnap.bleBeacons);
        await syncRfidSnapshotsToFirestore(user, activeSnap.rfidObservations);
        await syncEventsToFirestore(user, activeSnap.predictions);
        lastCloudSyncMsRef.current = Date.now();
      } catch (err) {
        setErrorBanner(formatCloudError(err));
      } finally {
        setCloudSyncing(false);
      }
    },
    [formatCloudError]
  );

  useEffect(() => {
    if (!authReady || !firebaseUser || !snapshot) return;
    if (hydratedUidRef.current === firebaseUser.uid) return;
    hydratedUidRef.current = firebaseUser.uid;

    void (async () => {
      try {
        await ensureOperatorProfile(firebaseUser, warehouseName);
        const savedSettings = await loadWarehouseSettingsFromFirestore(firebaseUser);
        if (savedSettings && session.canDeploy) {
          setWarehouseName(savedSettings.warehouseName);
          const mergedConfig: HardwareConfig = {
            ...snapshot.hardwareConfig,
            operatingMode: savedSettings.operatingMode,
            gatewayApis: {
              ...snapshot.hardwareConfig.gatewayApis,
              rfidLatestUrl: savedSettings.rfidLatestUrl || snapshot.hardwareConfig.gatewayApis.rfidLatestUrl,
              rfidHistoryUrl: savedSettings.rfidHistoryUrl || snapshot.hardwareConfig.gatewayApis.rfidHistoryUrl,
              bleLatestUrl: savedSettings.bleLatestUrl || snapshot.hardwareConfig.gatewayApis.bleLatestUrl,
              bleHistoryUrl: savedSettings.bleHistoryUrl || snapshot.hardwareConfig.gatewayApis.bleHistoryUrl,
            },
            systemSettings: {
              ...snapshot.hardwareConfig.systemSettings,
              confidenceAcceptThreshold: savedSettings.confidenceAcceptThreshold,
              confidenceRejectThreshold: savedSettings.confidenceRejectThreshold,
              shockThresholdG: savedSettings.shockThresholdG,
              tempDeviationThresholdC: savedSettings.tempDeviationThresholdC,
              bleStaleThresholdSec: savedSettings.bleStaleThresholdSec,
              rfNoiseFloorDbm: savedSettings.rfNoiseFloorDbm,
            },
          };
          await authFetch('/api/hardware/config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(mergedConfig),
          });
        } else if (savedSettings) {
          setWarehouseName(savedSettings.warehouseName);
        }

        const savedTotes = await loadTotesFromFirestore(firebaseUser);
        if (session.canLabel) {
          const existingIds = new Set(snapshot.totes.map((t) => t.toteId));
          for (const ct of savedTotes) {
            if (!existingIds.has(ct.toteId)) {
              await authFetch('/api/components', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  componentId: ct.toteId,
                  componentName: ct.componentName,
                  epc: ct.epc,
                  barcodeQr: ct.barcodeQr,
                  bleDeviceId: ct.bleDeviceId,
                  location: ct.currentLocation,
                }),
              });
            }
          }
        }
        await fetchSnapshot();
        await syncAllToCloud(firebaseUser, snapshot, savedSettings?.warehouseName ?? warehouseName);
      } catch (err) {
        setErrorBanner(formatCloudError(err));
      }
    })();
  }, [authReady, firebaseUser, snapshot, warehouseName, session.canDeploy, session.canLabel, authFetch, fetchSnapshot, syncAllToCloud, formatCloudError]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !snapshot) return;
    if (hydratedUidRef.current !== firebaseUser.uid) return;
    if (Date.now() - lastCloudSyncMsRef.current < 15_000) return;
    void syncAllToCloud(firebaseUser, snapshot, warehouseName);
  }, [authReady, firebaseUser, snapshot, warehouseName, syncAllToCloud]);

  const postJson = async (url: string, body?: unknown, method: 'POST' | 'PUT' = 'POST') => {
    const res = await authFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = (await res.json()) as { error?: string; snapshot?: DashboardSnapshot };
    if (!res.ok) {
      if (res.status === 401) {
        openAuthModal();
      }
      throw new Error(payload.error || `Request failed (${res.status})`);
    }
    if (payload.snapshot) setSnapshot(payload.snapshot);
    setErrorBanner(null);
    return payload;
  };

  const handleSwitchMode = async (mode: OperatingMode) => {
    setSwitchingMode(true);
    try {
      await postJson('/api/mode', { operatingMode: mode });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to switch operating mode');
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleRefreshLive = async () => {
    setRefreshingLive(true);
    try {
      await postJson('/api/gateway/refresh');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to sync gateway APIs');
    } finally {
      setRefreshingLive(false);
    }
  };

  const handleAddComponent = async (payload: {
    componentId: string;
    componentName: string;
    epc: string;
    barcodeQr: string;
    bleDeviceId: string;
    location: ToteRecord['currentLocation'];
  }) => {
    lastCloudSyncMsRef.current = 0;
    await postJson('/api/components', payload);
  };

  const handleAckAnomaly = async (id: string) => {
    try {
      await postJson(`/api/anomalies/${encodeURIComponent(id)}/ack`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to acknowledge anomaly');
    }
  };

  const handleAckNotification = async (id: string) => {
    try {
      await postJson(`/api/notifications/${encodeURIComponent(id)}/ack`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to acknowledge notification');
    }
  };

  const handleUpdateNotificationRule = async (
    rule: Pick<NotificationRuleConfig, 'ruleId' | 'enabled' | 'thresholdValue' | 'windowMinutes' | 'severity'>
  ) => {
    await postJson('/api/notifications/rules', rule, 'PUT');
  };

  const handleResolveException = async (
    id: string,
    action: 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY' | 'RESCAN_DISPATCHED'
  ) => {
    try {
      await postJson(`/api/exceptions/${encodeURIComponent(id)}/resolve`, { action });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to resolve exception');
    }
  };

  const handleSaveConfig = async (config: HardwareConfig) => {
    lastCloudSyncMsRef.current = 0;
    await postJson('/api/hardware/config', config, 'PUT');
    await fetchSnapshot();
  };

  const handleProbeHardware = async () => {
    try {
      await postJson('/api/hardware/probe');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Hardware probe failed');
    }
  };

  const handleDemoAction = async (action: string, params: Record<string, unknown> = {}) => {
    try {
      await postJson('/api/demo/action', { action, ...params });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Demo action failed');
    }
  };

  const handleInspectToteEvents = (toteId: string) => {
    setEventSearchSeed(toteId);
    setSection('events');
  };

  const handleInspectApi = (key: GatewayApiKey) => {
    setSelectedApiKey(key);
    setSection('devices');
    void handleRefreshLive();
  };

  const handleSignInGoogleClick = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInGoogle();
      setErrorBanner(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLocalLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInLocal({
        email: authEmail,
        password: authPassword,
        operatorName: authName || undefined,
      });
      setAuthPassword('');
      setErrorBanner(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSyncCloudNow = async () => {
    if (!firebaseUser || !snapshot) return;
    await syncAllToCloud(firebaseUser, snapshot, warehouseName);
  };

  const activeAlerts = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.anomalies.filter((a) => !a.acknowledged);
  }, [snapshot]);

  const activeNotifications = useMemo(() => {
    if (!snapshot) return [];
    return (snapshot.notifications ?? []).filter((n) => !n.acknowledged);
  }, [snapshot]);

  const openReviewsCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.exceptions.filter((e) => e.status === 'OPEN').length;
  }, [snapshot]);

  const totalNotifs = activeNotifications.length + activeAlerts.length + openReviewsCount;

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="warehouse-panel px-6 py-5 text-center space-y-2 max-w-sm w-full">
          <div className="text-sm font-semibold text-slate-900">Loading GAO RFID · D5 Fusion</div>
          <p className="text-xs text-slate-600">
            {errorBanner ? `Connection notice: ${errorBanner}` : 'Connecting to UHF RFID & BLE fusion server...'}
          </p>
        </div>
      </div>
    );
  }

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const header = PAGE_HEADERS[section];
  const statusInfo = systemStatusBadge(snapshot.systemStatus);

  return (
    <div className="min-h-screen bg-canvas text-slate-900 flex">
      {/* Diagonal Simulated Data Watermark when running in SIMULATION mode */}
      {!isLive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 simulated-watermark-grid lg:left-60"
        />
      )}

      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Warehouse navigation */}
      <aside
        id="warehouse-navigation"
        className={`fixed inset-y-0 left-0 z-40 w-60 border-r border-outline bg-white text-ink flex flex-col transition-transform duration-150 motion-reduce:transition-none lg:visible lg:translate-x-0 ${
          mobileMenuOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="px-4 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-action flex items-center justify-center shrink-0">
              <svg viewBox="0 0 28 28" className="w-6 h-6" fill="none" aria-hidden="true">
                <circle cx="14" cy="14" r="10" stroke="white" strokeWidth="2.4" strokeDasharray="46 16" />
                <path d="M14 14 L22 14" stroke="white" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="14" cy="14" r="3" fill="white" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-ink leading-tight truncate">GAO RFID</div>
              <div className="text-[11px] text-slate-600 leading-tight truncate">D5 Fusion · Warehouse AIoT</div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden rounded-lg p-2 text-slate-600 hover:bg-inset hover:text-ink"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Role-Scoped Navigation Links */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-2 space-y-1.5" aria-label="Sidebar Navigation">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`relative min-h-11 w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-selected font-semibold text-ink before:absolute before:inset-y-2.5 before:left-0 before:w-0.5 before:rounded-full before:bg-action'
                    : 'text-slate-600 hover:bg-inset hover:text-ink'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Mode Quick Switcher */}
        <div className="m-3 shrink-0 rounded-2xl border border-outline bg-inset p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between font-semibold text-ink">
            <span>Telemetry Mode</span>
            <span
              title={wsConnected ? 'WebSocket Connected' : 'Reconnecting'}
              className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`}
            />
          </div>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-selected rounded-md text-[11px]">
            <button
              type="button"
              disabled={switchingMode}
              aria-pressed={isLive}
              onClick={() => void handleSwitchMode('LIVE_HARDWARE')}
              className={`py-1 rounded font-medium transition-colors ${
                isLive ? 'bg-white text-accent shadow-xs' : 'text-slate-600 hover:text-ink'
              }`}
            >
              Live API
            </button>
            <button
              type="button"
              disabled={switchingMode}
              aria-pressed={!isLive}
              onClick={() => void handleSwitchMode('SIMULATION')}
              className={`py-1 rounded font-medium transition-colors ${
                !isLive ? 'bg-white text-accent shadow-xs' : 'text-slate-600 hover:text-ink'
              }`}
            >
              Simulated
            </button>
          </div>
          <div className="text-[10px] font-mono text-slate-600 flex items-center justify-between">
            <span>View Role:</span>
            <span className="font-semibold text-ink">{effectiveRole}</span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 min-w-0 flex flex-col relative z-20">
        {/* Top Workspace Header */}
        <header className="sticky top-0 z-30 bg-canvas/95 backdrop-blur-xs border-b border-slate-200/80 px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              aria-expanded={mobileMenuOpen}
              aria-controls="warehouse-navigation"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight text-ink leading-tight sm:text-[28px]">{header.title}</h1>
              <p className="text-xs text-slate-600">{header.subtitle}</p>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:gap-3">
            {/* Canonical System Connectivity Status Indicator */}
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => void handleSwitchMode(isLive ? 'SIMULATION' : 'LIVE_HARDWARE')}
              className={`inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border text-xs font-semibold whitespace-nowrap ${statusInfo.pillCls}`}
              title={statusInfo.title}
            >
              <span className={`w-2 h-2 rounded-full ${statusInfo.dotCls}`} />
              <span>{statusInfo.label}</span>
            </button>

            {/* Warehouse Selector */}
            <select
              aria-label="Select Warehouse"
              value={warehouseName}
              onChange={(e) => setWarehouseName(e.target.value)}
              className="min-h-10 max-w-full rounded-xl border border-control bg-white px-2.5 text-xs font-medium text-ink"
            >
              <option value="Warehouse A">Warehouse A</option>
              <option value="Warehouse B">Warehouse B</option>
              <option value="Dock Portal 01">Dock Portal 01</option>
            </select>

            {!session.authenticated && (
              <button
                type="button"
                onClick={openAuthModal}
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-action text-white text-xs font-medium hover:bg-action-hover"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}

            {/* Notifications Bell */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                aria-label="Notifications"
                aria-expanded={showNotifications}
                onClick={() => {
                  setShowNotifications((p) => !p);
                  setShowProfile(false);
                }}
                className="relative p-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-slate-900"
              >
                <Bell className="w-4 h-4" />
                {totalNotifs > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                    {totalNotifs > 9 ? '9+' : totalNotifs}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="absolute right-0 mt-1.5 w-[min(20rem,calc(100vw-4.75rem))] warehouse-panel shadow-lg z-40 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">Alerts &amp; Exceptions ({totalNotifs})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSection('events');
                        setShowNotifications(false);
                      }}
                      className="text-accent font-medium hover:underline"
                    >
                      View Events
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {activeNotifications.slice(0, 4).map((n) => (
                      <div key={n.id} className="p-3 space-y-1 bg-amber-50/40">
                        <div className="flex items-center justify-between font-semibold text-amber-900">
                          <span>{n.title}</span>
                          <span className="font-mono text-[10px]">{n.severity}</span>
                        </div>
                        <p className="text-slate-700">{n.message}</p>
                        <button
                          type="button"
                          onClick={() => void handleAckNotification(n.id)}
                          className="text-[11px] font-medium text-accent hover:underline"
                        >
                          Acknowledge Rule Alert
                        </button>
                      </div>
                    ))}
                    {activeAlerts.slice(0, 4).map((a) => (
                      <div key={a.id} className="p-3 space-y-1">
                        <div className="flex items-center justify-between font-semibold text-red-700">
                          <span>{a.toteId}</span>
                          <span className="font-mono">
                            {a.measuredValue} {a.unit}
                          </span>
                        </div>
                        <p className="text-slate-600">{a.description}</p>
                        <button
                          type="button"
                          onClick={() => void handleAckAnomaly(a.id)}
                          className="text-[11px] font-medium text-accent hover:underline"
                        >
                          Acknowledge
                        </button>
                      </div>
                    ))}
                    {activeNotifications.length === 0 && activeAlerts.length === 0 && openReviewsCount === 0 && (
                      <div className="px-3 py-6 text-center text-slate-500">
                        No active alerts or pending reviews.
                      </div>
                    )}
                    {openReviewsCount > 0 && (
                      <div className="p-3 flex items-center justify-between bg-slate-50">
                        <span className="text-slate-700">{openReviewsCount} event(s) awaiting operator verification</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSection('events');
                            setShowNotifications(false);
                          }}
                          className="font-medium text-accent hover:underline"
                        >
                          Review
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile & Role View Button */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                aria-label="User profile and role view"
                aria-expanded={showProfile}
                onClick={() => {
                  setShowProfile((p) => !p);
                  setShowNotifications(false);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-slate-900"
              >
                <User className="w-4 h-4" />
                <span className="hidden sm:inline text-[11px] font-mono font-semibold text-slate-700">
                  {effectiveRole}
                </span>
              </button>

              {showProfile && (
                <div className="absolute right-0 mt-1.5 w-[min(18rem,calc(100vw-2rem))] warehouse-panel shadow-lg z-40 p-3.5 text-xs space-y-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {session.operatorName || firebaseUser?.displayName || 'Unauthenticated Viewer'}
                    </div>
                    <div className="text-slate-600 truncate">
                      {session.email || firebaseUser?.email || warehouseName}
                    </div>
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px]">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800">
                        Role: {session.role}
                      </span>
                      {previewRole && previewRole !== session.role && (
                        <span className="px-1.5 py-0.5 rounded bg-accent-tint border border-accent/25 text-accent">
                          Preview: {previewRole}
                        </span>
                      )}
                    </div>
                  </div>

                  {session.authenticated && session.role === 'ADMIN' && (
                    <div className="border-t border-slate-100 pt-2 space-y-1.5">
                      <div className="text-[11px] font-semibold text-slate-700">Admin View-As Preview</div>
                      <div className="grid grid-cols-3 gap-1">
                        {(['ADMIN', 'MANAGER', 'OPERATOR'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setPreviewRole(r === 'ADMIN' ? null : r)}
                            className={`py-1 rounded font-mono text-[10px] font-semibold border ${
                              effectiveRole === r
                                ? 'bg-ink text-white border-ink'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-2 space-y-1 font-mono text-[11px] text-slate-600">
                    <div>Status: {snapshot.systemStatus}</div>
                    <div>Stream: {wsConnected ? 'Live WS' : 'Reconnecting'}</div>
                    <div>
                      Cloud DB:{' '}
                      {firebaseUser
                        ? `Firestore (${cloudCounts ? cloudCounts.totes : 0} totes, ${cloudCounts ? cloudCounts.bleReadings : 0} BLE)`
                        : 'Local SQLite Only'}
                    </div>
                  </div>

                  <div className="border-t border-slate-100 pt-2 flex flex-col gap-1.5">
                    {firebaseUser && (
                      <button
                        type="button"
                        disabled={cloudSyncing}
                        onClick={() => void handleSyncCloudNow()}
                        className="w-full py-1.5 px-2.5 rounded-md border border-slate-300 text-slate-700 font-medium hover:bg-slate-50 disabled:opacity-50"
                      >
                        {cloudSyncing ? 'Syncing Cloud DB...' : 'Sync to Cloud DB'}
                      </button>
                    )}
                    {session.authenticated ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfile(false);
                            openAuthModal();
                          }}
                          className="w-full py-1.5 px-2.5 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Switch Account
                        </button>
                        <button
                          type="button"
                          onClick={() => void signOutAll()}
                          className="w-full py-1.5 px-2.5 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800"
                        >
                          Sign Out
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setShowProfile(false);
                          openAuthModal();
                        }}
                        className="w-full py-1.5 px-2.5 rounded-md bg-action text-white font-medium hover:bg-action-hover"
                      >
                        Sign In (Google / Operator)
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 min-w-0 max-w-[1440px] w-full mx-auto space-y-5">
          {errorBanner && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center justify-between">
              <span role="status" className="min-w-0 [overflow-wrap:anywhere]">{errorBanner.trimStart().startsWith("{") ? "Telemetry sync failed. Check your access and try again." : errorBanner}</span>
              <button type="button" onClick={() => setErrorBanner(null)} className="font-medium underline">
                Dismiss
              </button>
            </div>
          )}

          {/* Simulation Mode Isolation Banner */}
          {!isLive && (
            <div className="rounded-xl border border-accent/25 bg-accent-tint/90 px-4 py-2.5 text-xs text-slate-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-action text-white font-mono text-[10px] font-semibold">
                  SIMULATED DATA
                </span>
                <span>
                  Telemetry and events shown are generated by the D5 simulator and strictly excluded from real ML training datasets.
                </span>
              </div>
              {effectiveRole !== 'OPERATOR' && (
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={() => void handleSwitchMode('LIVE_HARDWARE')}
                  className="text-accent font-semibold hover:underline"
                >
                  Switch to Live Hardware →
                </button>
              )}
            </div>
          )}

          {isLive && snapshot.liveGateway.liveUnavailable && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-900">
                  Live telemetry is currently unavailable. The gateway API is not responding or has no available sensor data.
                </div>
                <div className="text-[11px] text-amber-800 font-mono">
                  UHF RFID: {snapshot.liveGateway.rfidServiceStatus} · BLE: {snapshot.liveGateway.bleServiceStatus}
                  {snapshot.liveGateway.lastSuccessAt
                    ? ` · Last successful sync: ${new Date(snapshot.liveGateway.lastSuccessAt).toLocaleTimeString('en-US', { hour12: false })}`
                    : ' · No successful sync yet'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSection('devices')}
                  className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-amber-900 font-medium hover:bg-amber-100/60"
                >
                  API Diagnostics
                </button>
                <button
                  type="button"
                  disabled={refreshingLive}
                  onClick={() => void handleRefreshLive()}
                  className="px-3 py-1.5 rounded-lg bg-action text-white font-medium hover:bg-action-hover disabled:opacity-50"
                >
                  {refreshingLive ? 'Checking...' : 'Retry Sync'}
                </button>
              </div>
            </div>
          )}

          {isLive &&
            !snapshot.liveGateway.liveUnavailable &&
            (snapshot.liveGateway.rfidServiceStatus !== 'CONNECTED' ||
              snapshot.liveGateway.bleServiceStatus !== 'CONNECTED') && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Partial gateway connectivity — UHF RFID: <strong>{snapshot.liveGateway.rfidServiceStatus}</strong> · BLE:{' '}
                  <strong>{snapshot.liveGateway.bleServiceStatus}</strong>. Missing sensor evidence is treated as unavailable.
                </span>
                <button
                  type="button"
                  onClick={() => setSection('devices')}
                  className="font-medium text-accent hover:underline"
                >
                  Inspect Endpoints
                </button>
              </div>
            )}

          {section === 'dashboard' && (
            <DashboardPage snapshot={snapshot} onNavigate={setSection} onInspectApi={handleInspectApi} />
          )}

          {section === 'events' && (
            <EventsPage
              snapshot={snapshot}
              initialSearch={eventSearchSeed}
              onResolveException={handleResolveException}
            />
          )}

          {section === 'inventory' && (
            <InventoryPage
              snapshot={snapshot}
              onAddComponent={handleAddComponent}
              onInspectEvents={handleInspectToteEvents}
            />
          )}

          {section === 'analytics' && <AnalyticsPage snapshot={snapshot} onNavigate={setSection} />}

          {section === 'devices' && (
            <DevicesPage
              snapshot={snapshot}
              selectedApiKey={selectedApiKey}
              onSelectApiKey={setSelectedApiKey}
              refreshingLive={refreshingLive}
              onRefreshLive={handleRefreshLive}
              onProbeHardware={handleProbeHardware}
              onSaveConfig={handleSaveConfig}
            />
          )}

          {section === 'settings' && (
            <SettingsPage
              snapshot={snapshot}
              warehouseName={warehouseName}
              onChangeWarehouseName={setWarehouseName}
              switchingMode={switchingMode}
              refreshingLive={refreshingLive}
              onSwitchMode={handleSwitchMode}
              onRefreshLive={handleRefreshLive}
              onSaveConfig={handleSaveConfig}
              onProbeHardware={handleProbeHardware}
              onAckAnomaly={handleAckAnomaly}
              onAckNotification={handleAckNotification}
              onUpdateNotificationRule={handleUpdateNotificationRule}
              onDemoAction={handleDemoAction}
              onInspectApi={handleInspectApi}
              onNavigate={setSection}
              onRefreshSnapshot={fetchSnapshot}
              cloudUserEmail={firebaseUser?.email ?? null}
              cloudUserName={firebaseUser?.displayName ?? null}
              cloudCounts={cloudCounts}
              cloudSyncing={cloudSyncing}
              onSignInCloud={handleSignInGoogleClick}
              onSignOutCloud={signOutAll}
              onSyncCloudNow={handleSyncCloudNow}
            />
          )}
        </main>
      </div>

      {/* Unified Authentication Modal */}
      {authModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="unified-auth-title"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeAuthModal();
          }}
        >
          <div className="warehouse-panel shadow-xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-ink text-white flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h2 id="unified-auth-title" className="text-sm font-bold text-slate-900">
                    GAO RFID · D5 Fusion Sign In
                  </h2>
                  <p className="text-slate-600">One unified session for warehouse ops, ML training &amp; exports</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close sign in dialog"
                onClick={closeAuthModal}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg font-medium">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('google');
                  setAuthError(null);
                }}
                className={`py-1.5 rounded-md ${authTab === 'google' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Google (Cloud &amp; Admin)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('local');
                  setAuthError(null);
                }}
                className={`py-1.5 rounded-md ${authTab === 'local' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Operator Email
              </button>
            </div>

            {authError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{authError}</div>
            )}

            {authTab === 'google' ? (
              <div className="space-y-3">
                <p className="text-slate-600">
                  Sign in with Firebase Google Authentication to unlock Firestore telemetry persistence, role-based views, and secure API exports.
                </p>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void handleSignInGoogleClick()}
                  className="w-full py-2.5 px-4 rounded-lg bg-action text-white font-semibold hover:bg-action-hover disabled:opacity-50"
                >
                  {authBusy ? 'Signing in...' : 'Continue with Google'}
                </button>
              </div>
            ) : (
              <form onSubmit={handleLocalLoginSubmit} className="space-y-2.5">
                {!hasLocalOperators && (
                  <div className="rounded-lg border border-accent/25 bg-accent-tint px-3 py-2 text-blue-900">
                    First local operator account created automatically receives <strong>ADMIN</strong> privileges.
                  </div>
                )}
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Email *</span>
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="operator@warehouse.local"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Password * (min 6 chars)</span>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Operator Name (optional if existing)</span>
                  <input
                    type="text"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="e.g. Shift Lead"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full py-2.5 px-4 rounded-lg bg-ink text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {authBusy ? 'Authenticating...' : hasLocalOperators ? 'Sign In' : 'Create Admin Account'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
