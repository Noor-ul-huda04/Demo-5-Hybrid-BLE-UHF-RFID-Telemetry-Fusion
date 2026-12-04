import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  Box,
  BrainCircuit,
  Cpu,
  LayoutGrid,
  ListTodo,
  Menu,
  Settings,
  User,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { AnalyticsPage } from './components/AnalyticsPage.tsx';
import { DashboardPage, type NavSection } from './components/DashboardPage.tsx';
import { DevicesPage, type GatewayApiKey } from './components/DevicesPage.tsx';
import { EventsPage } from './components/EventsPage.tsx';
import { InventoryPage } from './components/InventoryPage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { TrainingPage } from './components/TrainingPage.tsx';
import {
  auth,
  firebaseProjectId,
  firestoreDatabaseId,
  signInOperatorWithGoogle,
  signOutOperator,
} from './lib/firebase.ts';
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
  OperatingMode,
  ToteRecord,
} from './types/telemetry.ts';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
  { id: 'events', label: 'Events', icon: ListTodo },
  { id: 'inventory', label: 'Inventory', icon: Box },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'devices', label: 'Devices', icon: Cpu },
  { id: 'training', label: 'AI Model Training', icon: BrainCircuit },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const PAGE_HEADERS: Record<NavSection, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Hybrid BLE + UHF RFID Telemetry Fusion',
  },
  events: {
    title: 'Events',
    subtitle: 'View, filter and verify all movement events with AI results',
  },
  inventory: {
    title: 'Inventory',
    subtitle: 'Tote / Product Management',
  },
  analytics: {
    title: 'Analytics',
    subtitle: 'Movement, Performance and AI Insights',
  },
  devices: {
    title: 'Devices',
    subtitle: 'Hardware Management & Health',
  },
  training: {
    title: 'AI Model Training',
    subtitle: 'Sensor Dataset Management, Ground-Truth Labelling, GBDT Training & Model Deployment',
  },
  settings: {
    title: 'Settings',
    subtitle: 'System Configuration',
  },
};

export function App() {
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
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudCounts, setCloudCounts] = useState<CloudSyncCounts | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const hydratedUidRef = useRef<string | null>(null);
  const lastCloudSyncMsRef = useRef<number>(0);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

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
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        hydratedUidRef.current = null;
        clearSyncCache();
        setCloudCounts(null);
      }
    });
    return () => unsub();
  }, []);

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
        if (savedSettings) {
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
          await fetch('/api/hardware/config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(mergedConfig),
          });
        }

        const savedTotes = await loadTotesFromFirestore(firebaseUser);
        const existingIds = new Set(snapshot.totes.map((t) => t.toteId));
        for (const ct of savedTotes) {
          if (!existingIds.has(ct.toteId)) {
            await fetch('/api/components', {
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
        await fetchSnapshot();
        await syncAllToCloud(firebaseUser, snapshot, savedSettings?.warehouseName ?? warehouseName);
      } catch (err) {
        setErrorBanner(formatCloudError(err));
      }
    })();
  }, [authReady, firebaseUser, snapshot, warehouseName, fetchSnapshot, syncAllToCloud, formatCloudError]);

  useEffect(() => {
    if (!authReady || !firebaseUser || !snapshot) return;
    if (hydratedUidRef.current !== firebaseUser.uid) return;
    if (Date.now() - lastCloudSyncMsRef.current < 15_000) return;
    void syncAllToCloud(firebaseUser, snapshot, warehouseName);
  }, [authReady, firebaseUser, snapshot, warehouseName, syncAllToCloud]);

  const postJson = async (url: string, body?: unknown, method: 'POST' | 'PUT' = 'POST') => {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = (await res.json()) as { error?: string; snapshot?: DashboardSnapshot };
    if (!res.ok) {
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
    await postJson(`/api/anomalies/${encodeURIComponent(id)}/ack`);
  };

  const handleResolveException = async (
    id: string,
    action: 'VERIFIED_CROSSING' | 'CONFIRMED_STRAY' | 'RESCAN_DISPATCHED'
  ) => {
    await postJson(`/api/exceptions/${encodeURIComponent(id)}/resolve`, { action });
  };

  const handleSaveConfig = async (config: HardwareConfig) => {
    lastCloudSyncMsRef.current = 0;
    await postJson('/api/hardware/config', config, 'PUT');
    await fetchSnapshot();
  };

  const handleProbeHardware = async () => {
    await postJson('/api/hardware/probe');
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

  const handleSignInCloud = async () => {
    try {
      await signInOperatorWithGoogle();
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Google Sign-In failed');
    }
  };

  const handleSignOutCloud = async () => {
    try {
      await signOutOperator();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Sign-Out failed');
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

  const openReviewsCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.exceptions.filter((e) => e.status === 'OPEN').length;
  }, [snapshot]);

  const totalNotifs = activeAlerts.length + openReviewsCount;

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-[#f3f6fb] flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-center space-y-2 max-w-sm w-full">
          <div className="text-sm font-semibold text-slate-900">Loading GAO RFID Warehouse AIoT</div>
          <p className="text-xs text-slate-500">
            {errorBanner ? `Connection notice: ${errorBanner}` : 'Connecting to UHF RFID & BLE fusion server...'}
          </p>
        </div>
      </div>
    );
  }

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const header = PAGE_HEADERS[section];

  return (
    <div className="min-h-screen bg-[#f3f6fb] text-slate-900 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Dark Navy Left Sidebar (#0D2144) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-[#0D2144] text-white flex flex-col transition-transform duration-150 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="px-4 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-white flex items-center justify-center shrink-0">
              <svg viewBox="0 0 28 28" className="w-6 h-6" fill="none" aria-hidden="true">
                <circle cx="14" cy="14" r="10" stroke="#0D2144" strokeWidth="2.4" strokeDasharray="46 16" />
                <path d="M14 14 L22 14" stroke="#1D6FE8" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="14" cy="14" r="3" fill="#1D6FE8" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-base font-bold tracking-tight text-white leading-tight truncate">GAO RFID</div>
              <div className="text-[11px] text-slate-300 leading-tight truncate">Warehouse AIoT</div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-3 py-2 space-y-1.5" aria-label="Sidebar Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1D6FE8] text-white shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Mode Quick Switcher */}
        <div className="p-3.5 m-3 rounded-lg bg-white/5 border border-white/10 text-xs space-y-2">
          <div className="flex items-center justify-between text-slate-300">
            <span>Telemetry Mode</span>
            <span className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
          </div>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#091833] rounded-md text-[11px]">
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => handleSwitchMode('LIVE_HARDWARE')}
              className={`py-1 rounded font-medium transition-colors ${
                isLive ? 'bg-[#1D6FE8] text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              Live API
            </button>
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => handleSwitchMode('SIMULATION')}
              className={`py-1 rounded font-medium transition-colors ${
                !isLive ? 'bg-slate-200 text-slate-900' : 'text-slate-300 hover:text-white'
              }`}
            >
              Demo
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 min-w-0 flex flex-col">
        {/* Top Workspace Header matching Image */}
        <header className="sticky top-0 z-20 bg-[#f3f6fb]/95 backdrop-blur-xs border-b border-slate-200/80 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-300 bg-white text-slate-700"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-slate-900 leading-tight truncate">{header.title}</h1>
              <p className="text-xs text-slate-500 truncate">{header.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {/* Live / Demo Mode Status Switcher */}
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => handleSwitchMode(isLive ? 'SIMULATION' : 'LIVE_HARDWARE')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              title="Click to switch between Live API and Demo Mode"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isLive ? 'bg-emerald-500' : 'bg-[#1D6FE8]'
                }`}
              />
              <span>{isLive ? 'Live' : 'Demo'}</span>
            </button>

            {/* Warehouse Selector */}
            <select
              aria-label="Select Warehouse"
              value={warehouseName}
              onChange={(e) => setWarehouseName(e.target.value)}
              className="hidden sm:block text-xs font-medium border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-slate-800"
            >
              <option value="Warehouse A">Warehouse A</option>
              <option value="Warehouse B">Warehouse B</option>
              <option value="Dock Portal 01">Dock Portal 01</option>
            </select>

            {/* Notifications Bell */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                aria-label="Notifications"
                onClick={() => {
                  setShowNotifications((p) => !p);
                  setShowProfile(false);
                }}
                className="relative p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
              >
                <Bell className="w-4 h-4" />
                {totalNotifs > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                    {totalNotifs > 9 ? '9+' : totalNotifs}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">Alerts &amp; Exceptions ({totalNotifs})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSection('events');
                        setShowNotifications(false);
                      }}
                      className="text-[#1D6FE8] font-medium hover:underline"
                    >
                      View Events
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {activeAlerts.slice(0, 5).map((a) => (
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
                          onClick={() => handleAckAnomaly(a.id)}
                          className="text-[11px] font-medium text-[#1D6FE8] hover:underline"
                        >
                          Acknowledge
                        </button>
                      </div>
                    ))}
                    {activeAlerts.length === 0 && (
                      <div className="px-3 py-6 text-center text-slate-500">No active shock or thermal alerts.</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Button */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                aria-label="User profile"
                onClick={() => {
                  setShowProfile((p) => !p);
                  setShowNotifications(false);
                }}
                className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
              >
                <User className="w-4 h-4" />
              </button>

              {showProfile && (
                <div className="absolute right-0 mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-3.5 text-xs space-y-2.5">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {firebaseUser?.displayName || 'Operations Supervisor'}
                    </div>
                    <div className="text-slate-500 truncate">
                      {firebaseUser?.email || warehouseName}
                    </div>
                  </div>
                  <div className="border-t border-slate-100 pt-2 space-y-1 font-mono text-[11px] text-slate-600">
                    <div>Mode: {snapshot.operatingMode}</div>
                    <div>Stream: {wsConnected ? 'Live WS' : 'Reconnecting'}</div>
                    <div>
                      Cloud DB:{' '}
                      {firebaseUser
                        ? `Firestore (${cloudCounts ? cloudCounts.totes : 0} totes, ${cloudCounts ? cloudCounts.bleReadings : 0} BLE)`
                        : 'Not signed in'}
                    </div>
                  </div>
                  <div className="border-t border-slate-100 pt-2 flex flex-col gap-1.5">
                    {firebaseUser ? (
                      <>
                        <button
                          type="button"
                          disabled={cloudSyncing}
                          onClick={() => void handleSyncCloudNow()}
                          className="w-full py-1.5 px-2.5 rounded-md bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-50"
                        >
                          {cloudSyncing ? 'Syncing Cloud DB...' : 'Sync to Cloud DB'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSignOutCloud()}
                          className="w-full py-1.5 px-2.5 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50"
                        >
                          Sign Out
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleSignInCloud()}
                        className="w-full py-1.5 px-2.5 rounded-md bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0]"
                      >
                        Sign in with Google (Cloud DB)
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-5">
          {errorBanner && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center justify-between">
              <span>{errorBanner}</span>
              <button type="button" onClick={() => setErrorBanner(null)} className="font-medium underline">
                Dismiss
              </button>
            </div>
          )}

          {isLive && snapshot.liveGateway.liveUnavailable && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-900">
                  Live telemetry is currently unavailable. The gateway API is not responding or has no available sensor data. Please check the API connection and gateway status.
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
                  className="px-3 py-1.5 rounded-lg bg-[#1D6FE8] text-white font-medium hover:bg-[#175AC0] disabled:opacity-50"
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
                  className="font-medium text-[#1D6FE8] hover:underline"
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

          {section === 'analytics' && <AnalyticsPage snapshot={snapshot} />}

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

          {section === 'training' && (
            <TrainingPage
              snapshot={snapshot}
              firebaseUser={firebaseUser}
              onSignInGoogle={handleSignInCloud}
              onRefreshSnapshot={fetchSnapshot}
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
              onDemoAction={handleDemoAction}
              onInspectApi={handleInspectApi}
              cloudUserEmail={firebaseUser?.email ?? null}
              cloudUserName={firebaseUser?.displayName ?? null}
              cloudCounts={cloudCounts}
              cloudSyncing={cloudSyncing}
              onSignInCloud={handleSignInCloud}
              onSignOutCloud={handleSignOutCloud}
              onSyncCloudNow={handleSyncCloudNow}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
