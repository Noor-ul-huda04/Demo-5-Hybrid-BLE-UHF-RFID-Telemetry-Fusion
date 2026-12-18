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
  User,
  Warehouse,
  X,
} from 'lucide-react';
import { AlertsPage, type AlertAcknowledgement, type AlertFeedback } from './components/AlertsPage.tsx';
import { AnalyticsPage } from './components/AnalyticsPage.tsx';
import { DashboardPage, type NavSection } from './components/DashboardPage.tsx';
import { DevicesPage } from './components/DevicesPage.tsx';
import { EventsPage } from './components/EventsPage.tsx';
import { InventoryPage } from './components/InventoryPage.tsx';
import { SettingsPage, type SettingsTab } from './components/SettingsPage.tsx';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
import type {
  DashboardSnapshot,
  DemoPackageMove,
  HardwareConfig,
  NotificationRuleConfig,
  OperatingMode,
  SystemConnectivityStatus,
  ToteRecord,
  ToteEditInput,
  UserRole,
} from './types/telemetry.ts';

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ id: NavSection; label: string; icon: React.FC<{ className?: string }> }>;
}> = [
  {
    label: 'Operations',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
      { id: 'events', label: 'Events', icon: ListTodo },
      { id: 'inventory', label: 'Inventory', icon: Box },
    ],
  },
  {
    label: 'Management',
    items: [
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
      { id: 'devices', label: 'Devices', icon: Cpu },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];
const APP_LOGO_URL = '/images/app-logo.png';
const APP_BRAND_NAME = 'Aperture Venture Studio';

const warehouseBannerUrl = (section: NavSection) => `/images/warehouse-${section}.webp`;

const ROLE_NAV_ALLOWLIST: Record<UserRole, NavSection[]> = {
  OPERATOR: ['dashboard', 'events', 'inventory', 'devices', 'settings'],
  MANAGER: ['dashboard', 'events', 'inventory', 'analytics', 'devices', 'settings'],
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
    subtitle: 'Warehouse preferences and alerts',
  },
};

function systemStatusBadge(status: SystemConnectivityStatus, waitingForReads: boolean): {
  label: string;
  pillCls: string;
  dotCls: string;
  title: string;
} {
  if (status === 'LIVE') {
    return {
      label: 'Live',
      pillCls: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
      dotCls: 'bg-emerald-500',
      title: 'Receiving live readings. Select to switch mode.',
    };
  }
  if (status === 'DEGRADED') {
    return {
      label: 'Partial connection',
      pillCls: 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100',
      dotCls: 'bg-amber-500',
      title: 'Some devices are offline. Select to switch mode.',
    };
  }
  if (status === 'OFFLINE') {
    if (waitingForReads) {
      return {
        label: 'Waiting for readings',
        pillCls: 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100',
        dotCls: 'bg-amber-500',
        title: 'The reader has not sent recent readings. Select to switch mode.',
      };
    }
    return {
      label: 'Offline',
      pillCls: 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100',
      dotCls: 'bg-red-500',
      title: 'Live readings are unavailable. Select to switch mode.',
    };
  }
  return {
    label: 'Demo mode',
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
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [switchingMode, setSwitchingMode] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);
  const dashboardReady = snapshot !== null;
  const pollsForUpdates = snapshot?.updateTransport === 'polling';
  const updateStatus = pollsForUpdates ? 'Polling' : wsConnected ? 'Connected' : 'Reconnecting';

  const warehouseName = snapshot?.hardwareConfig.warehouseName?.trim() ?? '';
  const [eventSearchSeed, setEventSearchSeed] = useState('');
  const [showProfile, setShowProfile] = useState(false);
  const [pendingAlertKey, setPendingAlertKey] = useState<string | null>(null);
  const [alertFeedback, setAlertFeedback] = useState<AlertFeedback | null>(null);
  const alertWaitingForSignIn = useRef<AlertAcknowledgement | null>(null);
  const acknowledgementInFlight = useRef(false);

  // Unified Sign-In Modal state
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const profileRef = useRef<HTMLDivElement | null>(null);
  const navigationTriggerRef = useRef<HTMLButtonElement>(null);
  const closeNavigationRef = useRef<HTMLButtonElement>(null);
  const pageTitleRef = useRef<HTMLHeadingElement>(null);

  const allowedSections = ROLE_NAV_ALLOWLIST[effectiveRole];
  const canViewSection = allowedSections.includes(section);
  const canManageSettings = effectiveRole === 'ADMIN';
  const activeSettingsTab = settingsTab ?? (canManageSettings ? 'SYSTEM' : 'ALERTS');

  const applySnapshot = useCallback((next: DashboardSnapshot) => {
    setSnapshot((current) => !current || next.generatedAt >= current.generatedAt ? next : current);
  }, []);

  const dismissAuthModal = useCallback(() => {
    alertWaitingForSignIn.current = null;
    closeAuthModal();
  }, [closeAuthModal]);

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

  const fetchSnapshot = useCallback(async (modeOverride?: OperatingMode) => {
    try {
      const url = modeOverride ? `/api/snapshot?mode=${encodeURIComponent(modeOverride)}` : '/api/snapshot';
      const res = await fetch(url);
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as DashboardSnapshot;
      applySnapshot(data);
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load telemetry snapshot');
    }
  }, [applySnapshot]);

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    if (wsConnected || document.querySelector('meta[name="d5-read-only"]')) return;
    const refreshVisibleSnapshot = () => {
      if (document.visibilityState === 'visible') {
        void fetchSnapshot(pollsForUpdates ? snapshot?.operatingMode : undefined);
      }
    };
    const timer = window.setInterval(refreshVisibleSnapshot, pollsForUpdates ? 4_000 : 10_000);
    document.addEventListener('visibilitychange', refreshVisibleSnapshot);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisibleSnapshot);
    };
  }, [fetchSnapshot, pollsForUpdates, snapshot?.operatingMode, wsConnected]);

  useEffect(() => {
    if (!dashboardReady || window.matchMedia('(forced-colors: active)').matches) return;
    const warmBanners = () => {
      for (const { id } of NAV_GROUPS.flatMap((group) => group.items)) {
        if (id === 'dashboard') continue;
        const image = new Image();
        image.fetchPriority = 'low';
        image.src = warehouseBannerUrl(id);
        void image.decode().catch(() => {});
      }
    };
    if (typeof requestIdleCallback === 'function') {
      const idle = requestIdleCallback(warmBanners, { timeout: 1000 });
      return () => cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(warmBanners, 200);
    return () => window.clearTimeout(timer);
  }, [dashboardReady]);

  useEffect(() => {
    if (!dashboardReady || pollsForUpdates || document.querySelector('meta[name="d5-read-only"]')) return;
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
            applySnapshot(parsed.data);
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
  }, [applySnapshot, dashboardReady, pollsForUpdates]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (profileRef.current && !profileRef.current.contains(target)) setShowProfile(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowProfile(false);
        setMobileMenuOpen(false);
        dismissAuthModal();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [dismissAuthModal]);

  const postJson = async <T extends object = object,>(url: string, body?: unknown, method: 'POST' | 'PUT' = 'POST') => {
    const res = await authFetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const payload = (await res.json().catch(() => null)) as (T & { error?: string; snapshot?: DashboardSnapshot }) | null;
    if (!res.ok || !payload) {
      if (res.status === 401) {
        openAuthModal();
      }
      throw Object.assign(new Error(payload?.error || 'This action is currently unavailable.'), { status: res.status });
    }
    if (payload.snapshot) applySnapshot(payload.snapshot);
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
    } catch {
      setErrorBanner('Could not refresh readings. Please try again.');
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
    packages?: ToteEditInput['packages'];
    sourceMode?: ToteRecord['sourceMode'];
    demoMove?: DemoPackageMove;
  }) => {
    try {
      await postJson('/api/components', payload);
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error('Could not reach the server. Reconnect and check Inventory before trying again.');
      }
      throw error;
    }
  };

  const handleUpdateTote = async (toteId: string, payload: ToteEditInput) => {
    try {
      await postJson(`/api/components/${encodeURIComponent(toteId)}`, payload, 'PUT');
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error('Could not reach the server. Reconnect and check Inventory before saving again.');
      }
      throw error;
    }
  };

  const saveAlertAcknowledgement = async (alert: AlertAcknowledgement) => {
    if (acknowledgementInFlight.current) return;
    acknowledgementInFlight.current = true;
    setPendingAlertKey(`${alert.kind}:${alert.id}`);
    setAlertFeedback(null);
    const collection = alert.kind === 'rule' ? 'notifications' : 'anomalies';
    try {
      await postJson(`/api/${collection}/${encodeURIComponent(alert.id)}/ack`);
      setAlertFeedback({ message: `“${alert.title}” moved to Acknowledged.`, error: false });
    } catch (err) {
      if (err instanceof Error && 'status' in err && err.status === 401) {
        alertWaitingForSignIn.current = alert;
        openAuthModal();
      } else {
        setAlertFeedback({ message: err instanceof Error ? err.message : 'Could not acknowledge the alert.', error: true });
      }
    } finally {
      acknowledgementInFlight.current = false;
      setPendingAlertKey(null);
    }
  };

  const handleAcknowledgeAlert = (alert: AlertAcknowledgement) => {
    if (!session.authenticated) {
      alertWaitingForSignIn.current = alert;
      openAuthModal();
      return;
    }
    void saveAlertAcknowledgement(alert);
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
    } catch {
      setErrorBanner('Could not check devices. Please try again.');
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

  const handleLocalLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const signedInSession = await signInLocal({
        email: authEmail,
        password: authPassword,
        operatorName: authName || undefined,
      });
      setAuthPassword('');
      setErrorBanner(null);
      const alert = alertWaitingForSignIn.current;
      alertWaitingForSignIn.current = null;
      if (alert) {
        if (signedInSession.canLabel) void saveAlertAcknowledgement(alert);
        else setAlertFeedback({ message: 'Your account cannot acknowledge alerts.', error: true });
      }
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
          <div className="text-sm font-semibold text-slate-900">Loading {APP_BRAND_NAME} · D5 Fusion</div>
          <p className="text-xs text-slate-600">
            {errorBanner ? `Connection notice: ${errorBanner}` : 'Connecting to UHF RFID & BLE fusion server...'}
          </p>
        </div>
      </div>
    );
  }

  const isLive = snapshot.operatingMode === 'LIVE_HARDWARE';
  const header = PAGE_HEADERS[section];
  const { rfidLatest, bleLatest, rfidServiceStatus, bleServiceStatus } = snapshot.liveGateway;
  const waitingForReads = rfidServiceStatus === 'STALE' || bleServiceStatus === 'STALE';
  const lastReadingAt = [rfidLatest.receivedAt, bleLatest.receivedAt]
    .filter((time): time is string => time !== null && Number.isFinite(Date.parse(time)))
    .sort((first, second) => Date.parse(second) - Date.parse(first))[0];
  const statusInfo = systemStatusBadge(snapshot.systemStatus, waitingForReads);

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
        className={`warehouse-sidebar fixed inset-y-0 left-0 z-40 flex w-72 max-w-[calc(100%_-_2rem)] flex-col border-r border-outline bg-white text-ink transition-transform duration-150 motion-reduce:transition-none lg:visible lg:w-60 lg:translate-x-0 ${
          mobileMenuOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="flex items-center justify-between border-b border-outline px-4 py-5">
          <div className="flex items-center gap-3 min-w-0">
            <img src={APP_LOGO_URL} width={28} height={28} alt="" className="size-9 shrink-0 rounded-lg" />
            <div className="min-w-0">
              <div className="font-display text-base font-bold leading-tight tracking-tight text-ink">{APP_BRAND_NAME}</div>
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
        <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Sidebar Navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} role="group" aria-label={group.label} className="space-y-1">
              <p aria-hidden="true" className="px-3.5 pb-1 text-caption font-semibold text-slate-600">{group.label}</p>
              {group.items.map((item) => {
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
                    className={`warehouse-nav-item relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors motion-reduce:transition-none ${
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
            </div>
          ))}
        </nav>

        {/* Bottom Mode Quick Switcher */}
        <div className="m-3 shrink-0 space-y-2.5 rounded-xl border border-outline bg-canvas p-3 text-xs">
          <div className="flex items-center justify-between font-semibold text-ink">
            <span>Data mode</span>
            <span
              title={`Updates: ${updateStatus}`}
              role="img"
              aria-label={`Updates: ${updateStatus}`}
              className={`size-2 rounded-full ${wsConnected ? 'bg-emerald-600' : 'bg-chart-review'}`}
            />
          </div>
          <div role="group" aria-label="Data mode" className="warehouse-toggle-group grid grid-cols-2 text-xs">
            <button
              type="button"
              disabled={switchingMode}
              aria-pressed={isLive}
              onClick={() => void handleSwitchMode('LIVE_HARDWARE')}
              className="warehouse-toggle-option"
              data-tone="green"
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
          style={{ '--warehouse-header-image': `url("${warehouseBannerUrl(section)}")` } as React.CSSProperties}
          className="warehouse-page-header relative z-30 border-b"
        >
          <div className="warehouse-header-inner mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-x-5 gap-y-3 px-4 py-4 sm:px-6 xl:px-8">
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

            <div className="relative flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:justify-end">
              {/* Canonical System Connectivity Status Indicator */}
              <button
                type="button"
                disabled={switchingMode}
                onClick={() => void handleSwitchMode(isLive ? 'SIMULATION' : 'LIVE_HARDWARE')}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-2.5 text-caption font-semibold whitespace-nowrap transition-colors motion-reduce:transition-none ${statusInfo.pillCls}`}
                title={statusInfo.title}
              >
                <span className={`w-2 h-2 rounded-full ${statusInfo.dotCls}`} />
                <span>{statusInfo.label}</span>
              </button>

              {warehouseName && (
                <span className="warehouse-header-control inline-flex min-w-0 max-w-full items-center gap-2 px-2.5 py-1.5 text-caption font-semibold">
                  <Warehouse className="size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 wrap-anywhere">{warehouseName}</span>
                </span>
              )}

              {!session.authenticated && (
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="warehouse-primary hidden min-h-10 items-center gap-1.5 px-3 text-xs md:inline-flex"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Sign In</span>
                </button>
              )}

              <button
                type="button"
                aria-label="Alerts"
                  aria-current={section === 'settings' && activeSettingsTab === 'ALERTS' ? 'location' : undefined}
                title={totalNotifs > 0 ? totalNotifs.toLocaleString() + ' open alerts and reviews' : 'Open alerts'}
                onClick={() => {
                  setShowProfile(false);
                    setSettingsTab('ALERTS');
                    setSection('settings');
                  window.requestAnimationFrame(() => pageTitleRef.current?.focus());
                }}
                  className="warehouse-header-control relative grid size-10 shrink-0 place-items-center hover:bg-inset hover:text-ink aria-[current=location]:border-accent aria-[current=location]:text-accent"
              >
                <Bell className="size-4" aria-hidden="true" />
                {totalNotifs > 0 && (
                  <span aria-hidden="true" className="absolute -top-1 -right-1 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-caption font-semibold text-white tabular-nums">
                    {totalNotifs > 9 ? '9+' : totalNotifs}
                  </span>
                )}
              </button>

              {/* Profile & Role View Button */}
              <div ref={profileRef}>
                <button
                  type="button"
                  aria-label="User profile and role view"
                  aria-expanded={showProfile}
                  onClick={() => {
                    setShowProfile((p) => !p);
                  }}
                  className="warehouse-header-control inline-flex items-center gap-1.5 px-2.5 hover:bg-inset hover:text-ink"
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
                        {session.operatorName || 'Guest'}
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
                        <div className="text-caption font-semibold text-slate-700">Preview a role</div>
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
                      <div>Status: {statusInfo.label}</div>
                      <div>Updates: {updateStatus}</div>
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

          {isLive && snapshot.liveGateway.liveUnavailable && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="font-semibold text-amber-900">
                  {waitingForReads ? 'Waiting for new sensor readings.' : 'Live readings are unavailable.'}
                </div>
                <div className="text-caption text-amber-800">
                  {lastReadingAt
                    ? `Last readings received ${new Date(lastReadingAt).toLocaleString()}`
                    : 'No readings received yet.'}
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
                  Some devices haven’t sent recent readings.
                </span>
                <button
                  type="button"
                  onClick={() => setSection('devices')}
                  className="font-medium text-accent hover:underline"
                >
                  Check devices
                </button>
              </div>
            )}

          {section === 'dashboard' && (
            <DashboardPage snapshot={snapshot} onNavigate={setSection} />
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
              onAssignDetected={(selection) => postJson<{ assignedToteId: string }>('/api/components/assign-detected', selection)}
              onUpdateTote={handleUpdateTote}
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
                Analytics is available to managers and administrators.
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

          {canViewSection && section === 'analytics' && <AnalyticsPage snapshot={snapshot} />}

          {section === 'devices' && (
            <DevicesPage
              snapshot={snapshot}
              refreshingLive={refreshingLive}
              onRefreshLive={handleRefreshLive}
              onProbeHardware={handleProbeHardware}
              onSaveConfig={handleSaveConfig}
            />
          )}

          {canViewSection && section === 'settings' && (
            <SettingsPage
              tab={activeSettingsTab}
              canManageSettings={canManageSettings}
              onChangeTab={setSettingsTab}
              alerts={
                <AlertsPage
                  snapshot={snapshot}
                  openReviewsCount={openReviewsCount}
                  onViewEvents={() => {
                    setEventSearchSeed('');
                    setSection('events');
                  }}
                  onAcknowledge={handleAcknowledgeAlert}
                  pendingAlertKey={pendingAlertKey}
                  feedback={alertFeedback}
                />
              }
              snapshot={snapshot}
              warehouseName={warehouseName}
              switchingMode={switchingMode}
              onSwitchMode={handleSwitchMode}
              onSaveConfig={handleSaveConfig}
              onUpdateNotificationRule={handleUpdateNotificationRule}
              onDemoAction={handleDemoAction}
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
            if (e.target === e.currentTarget) dismissAuthModal();
          }}
        >
          <div className="warehouse-panel shadow-xl max-w-md w-full p-5 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img src={APP_LOGO_URL} width={28} height={28} alt="" className="size-8 shrink-0 rounded-lg" />
                <div>
                  <h2 id="unified-auth-title" className="warehouse-section-title">
                    {APP_BRAND_NAME}
                  </h2>
                  <p className="text-slate-600">
                    {alertWaitingForSignIn.current ? 'Sign in to acknowledge the selected alert.' : 'Sign in to D5 Fusion with your local account.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close sign in dialog"
                onClick={dismissAuthModal}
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
