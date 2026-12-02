import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Download,
  Menu,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { BleView } from './components/BleView.tsx';
import { FusionView } from './components/FusionView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { RfidView } from './components/RfidView.tsx';
import type { DashboardSnapshot } from './types/telemetry.ts';

type PageId = 'overview' | 'rfid' | 'ble' | 'fusion';

const NAV_LINKS: Array<{ id: PageId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'rfid', label: 'RFID' },
  { id: 'ble', label: 'BLE' },
  { id: 'fusion', label: 'AI Fusion' },
];

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('overview');
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [refreshingLive, setRefreshingLive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/snapshot');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as DashboardSnapshot;
      setSnapshot(data);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach server');
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();

    let closedByEffect = false;
    let reconnectTimer: number | undefined;

    const connectWs = () => {
      if (closedByEffect) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => setErrorMsg(null);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type: string; data: DashboardSnapshot };
          if (msg.type === 'snapshot' && msg.data) {
            setSnapshot(msg.data);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!closedByEffect) {
          reconnectTimer = window.setTimeout(connectWs, 2500);
        }
      };
    };

    connectWs();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [fetchSnapshot]);

  const handleSwitchMode = async (mode: 'SIMULATION' | 'LIVE_HARDWARE') => {
    setBusyAction('switch_mode');
    setErrorMsg(null);
    try {
      const res = await fetch('/api/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operatingMode: mode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Mode switch failed');
      if (json.snapshot) setSnapshot(json.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Mode switch failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDemoAction = async (payload: Record<string, unknown>) => {
    setBusyAction(String(payload.action ?? 'action'));
    setErrorMsg(null);
    try {
      const res = await fetch('/api/demo/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Action failed');
      if (json.snapshot) setSnapshot(json.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshLive = async () => {
    setRefreshingLive(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/gateway/refresh', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Failed to fetch live APIs');
      if (json.snapshot) setSnapshot(json.snapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Refresh failed');
    } finally {
      setRefreshingLive(false);
    }
  };

  const isDemo = snapshot?.operatingMode === 'SIMULATION';
  const simRunning = snapshot?.simulationState.running ?? false;
  const liveSyncTime = snapshot?.liveGateway.lastSyncAt
    ? new Date(snapshot.liveGateway.lastSyncAt).toLocaleTimeString('en-US', { hour12: false })
    : 'Pending';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar: Brand — Nav Links — Primary CTA */}
      <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-8 sticky top-0 z-30">
        <span className="font-display font-bold text-base tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Telemetry Fusion
        </span>

        <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
          {NAV_LINKS.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`py-1 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-blue-700 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href="/api/export?format=csv&dataset=predictions"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>

          <button
            type="button"
            aria-label="Toggle menu"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden p-1.5 rounded border border-slate-200 text-slate-700"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Mobile Nav */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-4 overflow-x-auto">
          {NAV_LINKS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActivePage(item.id);
                setMobileMenuOpen(false);
              }}
              className={`py-1.5 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 ${
                activePage === item.id ? 'border-blue-700 text-slate-900' : 'border-transparent text-slate-500'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 lg:px-8 py-5 space-y-5">
        {/* Mode Switch & Controls Bar */}
        {snapshot && (
          <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-md">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleSwitchMode('LIVE_HARDWARE')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    !isDemo ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Live Mode
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleSwitchMode('SIMULATION')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    isDemo ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Demo Mode
                </button>
              </div>

              <span className="text-xs text-slate-500 hidden sm:inline">
                {isDemo
                  ? 'Using simulated demo data'
                  : `Live APIs synced ${liveSyncTime}`}
              </span>
            </div>

            {/* Mode-Specific Quick Controls */}
            {!isDemo ? (
              <button
                type="button"
                disabled={refreshingLive}
                onClick={handleRefreshLive}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingLive ? 'animate-spin' : ''}`} />
                {refreshingLive ? 'Refreshing...' : 'Refresh Live Data'}
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleDemoAction({ action: simRunning ? 'stop' : 'start' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {simRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {simRunning ? 'Pause' : 'Start'}
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleDemoAction({ action: 'move_cart', direction: 'INBOUND' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Move Cart
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleDemoAction({ action: 'rack_burst' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Radio className="w-3.5 h-3.5" />
                  Rack Stray
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleDemoAction({ action: 'reset' })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-700" />
            <span>{errorMsg}</span>
          </div>
        )}

        {!snapshot ? (
          <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
            Loading telemetry...
          </div>
        ) : (
          <>
            {activePage === 'overview' && (
              <OverviewView snapshot={snapshot} onNavigate={(tab) => setActivePage(tab)} />
            )}
            {activePage === 'rfid' && <RfidView snapshot={snapshot} />}
            {activePage === 'ble' && <BleView snapshot={snapshot} />}
            {activePage === 'fusion' && <FusionView snapshot={snapshot} />}
          </>
        )}
      </main>
    </div>
  );
}
