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
import { AnalyticsPage } from './components/AnalyticsPage.tsx';
import { DashboardPage, type NavSection } from './components/DashboardPage.tsx';
import { DevicesPage, type GatewayApiKey } from './components/DevicesPage.tsx';
import { EventsPage } from './components/EventsPage.tsx';
import { InventoryPage } from './components/InventoryPage.tsx';
import { SettingsPage } from './components/SettingsPage.tsx';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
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
    subtitle: 'Warehouse activity',
  },
  events: {
    title: 'Events',
    subtitle: 'Review warehouse movements',
  },
  inventory: {
    title: 'Inventory',
    subtitle: 'Find and manage totes',
  },
  analytics: {
    title: 'Analytics',
    subtitle: 'Track decisions and response times',
  },
  devices: {
    title: 'Devices',
    subtitle: 'Check connections and sensor readings',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Manage warehouse preferences',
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
      title: 'Receiving live readings. Select to switch mode.',
    };
  }
  if (status === 'DEGRADED') {
    return {
      label: 'DEGRADED',
      pillCls: 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100',
      dotCls: 'bg-amber-500',
      title: 'Some devices are offline. Select to switch mode.',
    };
  }
  if (status === 'OFFLINE') {
    return {
      label: 'OFFLINE',
      pillCls: 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100',
      dotCls: 'bg-red-500',
      title: 'Live readings are unavailable. Select to switch mode.',
    };
  }
  return {
    label: 'SIMULATED',
    pillCls: 'border-accent/25 bg-accent-tint text-accent hover:bg-accent/15',
    dotCls: 'bg-accent',
    title: 'Showing demo data. Select for live readings.',
  };
}

function AppShell() {
  const {
    session,
    hasLocalOperators,
    effectiveRole,
    previewRole,
    setPreviewRole,
    authModalOpen,
    openAuthModal,
    closeAuthModal,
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

  const warehouseName = snapshot?.hardwareConfig.warehouseName?.trim() ?? '';
  const [eventSearchSeed, setEventSearchSeed] = useState('');
  const [selectedApiKey, setSelectedApiKey] = useState<GatewayApiKey>('rfid_latest');
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfile, setShowProfile] = useState(false);

  // Unified Sign-In Modal state
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const navigationTriggerRef = useRef<HTMLButtonElement>(null);
  const closeNavigationRef = useRef<HTMLButtonElement>(null);
  const pageTitleRef = useRef<HTMLHeadingElement>(null);

  const allowedSections = ROLE_NAV_ALLOWLIST[effectiveRole];
  const canViewSection = allowedSections.includes(section);

  const closeNavigation = () => {
    setMobileMenuOpen(false);
    window.requestAnimationFrame(() => navigationTriggerRef.current?.focus());
  };

  useEffect(() => {
    if (!mobileMenuOpen) return;
    if (authModalOpen) {
      setMobileMenuOpen(false);
      return;
    }

    closeNavigationRef.current?.focus();
    const desktop = window.matchMedia('(min-width: 64rem)');
    const handleResize = () => {
      if (desktop.matches) setMobileMenuOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    desktop.addEventListener('change', handleResize);
    return () => {
      desktop.removeEventListener('change', handleResize);
      document.body.style.overflow = previousOverflow;
    };
  }, [authModalOpen, mobileMenuOpen]);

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
      {!mobileMenuOpen && (
        <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:font-semibold focus:text-accent">
          Skip to content
        </a>
      )}
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          aria-hidden="true"
          onClick={closeNavigation}
        />
      )}

      {/* Warehouse navigation */}
      <aside
        id="warehouse-navigation"
        role={mobileMenuOpen ? 'dialog' : undefined}
        aria-modal={mobileMenuOpen || undefined}
        aria-label={mobileMenuOpen ? 'Warehouse navigation' : undefined}
        onKeyDown={(event) => {
          if (!mobileMenuOpen) return;
          if (event.key === 'Escape') {
            event.stopPropagation();
            closeNavigation();
          }
          if (event.key === 'Tab') {
            const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
            const first = buttons[0];
            const last = buttons[buttons.length - 1];
            if (event.shiftKey && event.target === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && event.target === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
        className={`fixed inset-y-0 left-0 z-40 w-72 max-w-[calc(100%_-_2rem)] border-r border-outline bg-white text-ink flex flex-col transition-transform duration-150 motion-reduce:transition-none lg:visible lg:w-60 lg:translate-x-0 ${
          mobileMenuOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="px-4 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-brand flex items-center justify-center shrink-0">
              <svg viewBox="0 0 28 28" className="w-6 h-6" fill="none" aria-hidden="true">
                <circle cx="14" cy="14" r="10" stroke="white" strokeWidth="2.4" strokeDasharray="46 16" />
                <path d="M14 14 L22 14" stroke="white" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="14" cy="14" r="3" fill="white" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="font-display text-lg font-bold tracking-tight text-ink leading-tight truncate">GAO RFID</div>
              <div className="text-caption text-slate-600 leading-tight truncate">Warehouse operations</div>
            </div>
          </div>
          <button
            ref={closeNavigationRef}
            type="button"
            aria-label="Close navigation"
            onClick={closeNavigation}
            className="lg:hidden grid size-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-inset hover:text-ink"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation stays visible so users can see which pages require a different role. */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-2 space-y-1.5" aria-label="Sidebar Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            const restricted = !allowedSections.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setSection(item.id);
                  if (mobileMenuOpen) {
                    setMobileMenuOpen(false);
                    window.requestAnimationFrame(() => pageTitleRef.current?.focus());
                  }
                }}
                className={`warehouse-nav-item relative min-h-11 w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'font-semibold before:absolute before:inset-y-2.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand'
                    : 'text-slate-600 hover:bg-inset hover:text-ink'
                }`}
              >
                <Icon aria-hidden="true" className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
                {restricted && (
                  <>
                    <Lock aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0 text-slate-500" />
                    <span className="sr-only"> (role required)</span>
                  </>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom Mode Quick Switcher */}
        <div className="m-3 shrink-0 rounded-2xl border border-outline bg-inset p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between font-semibold text-ink">
            <span>Data mode</span>
            <span
              title={wsConnected ? 'WebSocket Connected' : 'Reconnecting'}
              className={`w-2 h-2 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`}
            />
          </div>
          <div role="group" aria-label="Data mode" className="warehouse-toggle-group grid grid-cols-2 text-xs">
            <button
              type="button"
              disabled={switchingMode}
              aria-pressed={isLive}
              onClick={() => void handleSwitchMode('LIVE_HARDWARE')}
              className="warehouse-toggle-option"
            >
              Live
            </button>
            <button
              type="button"
              disabled={switchingMode}
              aria-pressed={!isLive}
              onClick={() => void handleSwitchMode('SIMULATION')}
              className="warehouse-toggle-option"
              data-tone="accent"
            >
              Demo
            </button>
          </div>
          <div className="text-caption text-slate-600 flex items-center justify-between">
            <span>Role</span>
            <span className="font-semibold text-ink">{effectiveRole}</span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div inert={mobileMenuOpen} className="flex-1 lg:pl-60 min-w-0 flex flex-col relative z-20">
        {/* Top Workspace Header */}
        <header
          data-section={section}
          className="warehouse-page-header relative z-30 flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b px-4 py-3 sm:px-6 sm:py-4 xl:px-8"
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              ref={navigationTriggerRef}
              type="button"
              aria-label="Open navigation"
              aria-expanded={mobileMenuOpen}
              aria-controls="warehouse-navigation"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden grid size-10 shrink-0 place-items-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-inset"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 ref={pageTitleRef} tabIndex={-1} className="warehouse-page-title">{header.title}</h1>
              <p className="warehouse-page-subtitle mt-1 text-xs sm:text-sm">{header.subtitle}</p>
            </div>
          </div>

          <div className="relative ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:gap-3">
            {/* Canonical System Connectivity Status Indicator */}
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => void handleSwitchMode(isLive ? 'SIMULATION' : 'LIVE_HARDWARE')}
              className={`inline-flex items-center gap-1.5 min-h-9 px-3 rounded-full border text-xs font-semibold whitespace-nowrap transition-colors motion-reduce:transition-none ${statusInfo.pillCls}`}
              title={statusInfo.title}
            >
              <span className={`w-2 h-2 rounded-full ${statusInfo.dotCls}`} />
              <span>{statusInfo.label}</span>
            </button>

            {warehouseName && (
              <span className="inline-flex min-h-10 max-w-full items-center rounded-xl border border-outline bg-white px-3 text-xs font-medium text-ink">
                {warehouseName}
              </span>
            )}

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
            <div ref={notifRef}>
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
                  <span className="absolute -top-1 -right-1 min-w-5 min-h-5 px-1 rounded-full bg-red-600 text-white text-caption font-semibold tabular-nums flex items-center justify-center">
                    {totalNotifs > 9 ? '9+' : totalNotifs}
                  </span>
                )}
              </button>

              {showNotifications && (
                <div className="absolute top-full right-0 z-40 mt-2 w-[min(21rem,calc(100vw-2rem))] warehouse-panel overflow-hidden shadow-lg">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline px-4 py-3 text-xs">
                    <span className="font-semibold text-ink">Alerts and exceptions ({totalNotifs})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSection('events');
                        setShowNotifications(false);
                      }}
                      className="text-accent font-medium hover:underline"
                    >
                      View events
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {activeNotifications.slice(0, 4).map((n) => (
                      <div key={n.id} className="p-3 space-y-1 bg-amber-50/40">
                        <div className="flex items-center justify-between font-semibold text-amber-900">
                          <span>{n.title}</span>
                          <span className="text-caption">{n.severity}</span>
                        </div>
                        <p className="text-slate-700">{n.message}</p>
                        <button
                          type="button"
                          onClick={() => void handleAckNotification(n.id)}
                          className="text-caption font-medium text-accent hover:underline"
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
                          className="text-caption font-medium text-accent hover:underline"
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
            <div ref={profileRef}>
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
                <span className="hidden sm:inline text-caption font-semibold text-slate-700">
                  {effectiveRole}
                </span>
              </button>

              {showProfile && (
                <div className="absolute top-full right-0 z-40 mt-2 w-[min(18rem,calc(100vw-2rem))] warehouse-panel space-y-3 p-4 text-xs shadow-lg">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {session.operatorName || 'Unauthenticated Viewer'}
                    </div>
                    <div className="text-slate-600 truncate">
                      {session.email || warehouseName}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-caption">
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
                      <div className="text-caption font-semibold text-slate-700">Admin View-As Preview</div>
                      <div role="group" aria-label="Preview role" className="warehouse-toggle-group grid grid-cols-3">
                        {(['ADMIN', 'MANAGER', 'OPERATOR'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setPreviewRole(r === 'ADMIN' ? null : r)}
                            aria-pressed={effectiveRole === r}
                            className="warehouse-toggle-option px-1.5 text-caption"
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="border-t border-slate-100 pt-2 space-y-1 text-caption text-slate-600">
                    <div>Status: {snapshot.systemStatus}</div>
                    <div>Updates: {wsConnected ? 'Connected' : 'Reconnecting'}</div>
                    <div>Storage: On this computer</div>
                  </div>

                  <div className="border-t border-slate-100 pt-2 flex flex-col gap-1.5">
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
                        Sign In
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main id="workspace-content" tabIndex={-1} className="warehouse-content warehouse-stack flex-1 min-w-0 max-w-[1440px] w-full mx-auto">
          {errorBanner && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 flex items-center justify-between">
              <span role="status" className="min-w-0 [overflow-wrap:anywhere]">{errorBanner.trimStart().startsWith("{") ? "Could not update readings. Please try again." : errorBanner}</span>
              <button type="button" onClick={() => setErrorBanner(null)} className="font-medium underline">
                Dismiss
              </button>
            </div>
          )}

          {/* Simulation Mode Isolation Banner */}
          {!isLive && (
            <div className="rounded-xl border border-accent/25 bg-accent-tint/90 px-4 py-2.5 text-xs text-slate-900 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-accent text-white text-caption font-semibold">
                  DEMO DATA
                </span>
              </div>
              {effectiveRole !== 'OPERATOR' && (
                <button
                  type="button"
                  disabled={switchingMode}
                  onClick={() => void handleSwitchMode('LIVE_HARDWARE')}
                  className="text-accent font-semibold hover:underline"
                >
                  Switch to live →
                </button>
              )}
            </div>
          )}

          {isLive && snapshot.liveGateway.liveUnavailable && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-900">
                  Live readings are unavailable.
                </div>
                <div className="text-caption text-amber-800">
                  UHF RFID: {snapshot.liveGateway.rfidServiceStatus} · BLE: {snapshot.liveGateway.bleServiceStatus}
                  {snapshot.liveGateway.lastSuccessAt
                    ? ` · Last update: ${new Date(snapshot.liveGateway.lastSuccessAt).toLocaleTimeString('en-US', { hour12: false })}`
                    : ' · Waiting for readings'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSection('devices')}
                  className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-amber-900 font-medium hover:bg-amber-100/60"
                >
                  Check devices
                </button>
                <button
                  type="button"
                  disabled={refreshingLive}
                  onClick={() => void handleRefreshLive()}
                  className="px-3 py-1.5 rounded-lg bg-action text-white font-medium hover:bg-action-hover disabled:opacity-50"
                >
                  {refreshingLive ? 'Checking...' : 'Try again'}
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
                  Some devices are unavailable. RFID: <strong>{snapshot.liveGateway.rfidServiceStatus}</strong> · BLE:{' '}
                  <strong>{snapshot.liveGateway.bleServiceStatus}</strong>.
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

          {!canViewSection && (
            <section className="warehouse-panel max-w-xl space-y-3 p-5 sm:p-6" aria-labelledby="page-access-title">
              <h2 id="page-access-title" className="warehouse-section-title flex items-center gap-2">
                <Lock aria-hidden="true" className="h-4 w-4 text-accent" />
                {header.title} access
              </h2>
              <p className="text-sm text-slate-600">
                {section === 'settings'
                  ? 'Settings is available to administrators.'
                  : 'Analytics is available to managers and administrators.'}
              </p>
              {session.authenticated && session.role === 'ADMIN' && previewRole ? (
                <button type="button" className="warehouse-primary px-4 py-2 text-sm" onClick={() => setPreviewRole(null)}>
                  Exit role preview
                </button>
              ) : !session.authenticated ? (
                <button type="button" className="warehouse-primary px-4 py-2 text-sm" onClick={openAuthModal}>
                  Sign In
                </button>
              ) : null}
            </section>
          )}

          {canViewSection && section === 'analytics' && <AnalyticsPage snapshot={snapshot} onNavigate={setSection} />}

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

          {canViewSection && section === 'settings' && (
            <SettingsPage
              snapshot={snapshot}
              warehouseName={warehouseName}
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
                  <h2 id="unified-auth-title" className="warehouse-section-title">
                    GAO RFID · D5 Fusion Sign In
                  </h2>
                  <p className="text-slate-600">Use your local account</p>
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

            {authError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{authError}</div>
            )}

            <form onSubmit={handleLocalLoginSubmit} className="space-y-2.5">
              {!hasLocalOperators && (
                <div className="rounded-lg border border-accent/25 bg-accent-tint px-3 py-2 text-accent">
                  The first account can manage settings and users.
                </div>
              )}
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Email *</span>
                <input
                  type="email"
                  autoComplete="username"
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
                  autoComplete={hasLocalOperators ? 'current-password' : 'new-password'}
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
