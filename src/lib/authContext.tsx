import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { MlAuthSessionInfo, MlOperatorRole, UserRole } from '../types/telemetry.ts';

interface AuthContextValue {
  session: MlAuthSessionInfo;
  hasLocalOperators: boolean;
  effectiveRole: UserRole;
  previewRole: UserRole | null;
  setPreviewRole: (role: UserRole | null) => void;
  signInOpen: boolean;
  openSignIn: () => void;
  closeSignIn: () => void;
  signInLocal: (params: {
    email: string;
    password: string;
    operatorName?: string;
  }) => Promise<MlAuthSessionInfo>;
  signOutAll: () => Promise<void>;
  refreshSession: () => Promise<void>;
  getAuthHeaders: () => Promise<Record<string, string>>;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  downloadWithAuth: (url: string, fallbackFilename: string) => Promise<void>;
}

const DEFAULT_SESSION: MlAuthSessionInfo = {
  authenticated: false,
  operatorId: null,
  operatorName: null,
  email: null,
  role: 'OPERATOR',
  effectiveViewRole: 'OPERATOR',
  authProvider: 'ANONYMOUS',
  canLabel: false,
  canManage: false,
  canTrain: false,
  canDeploy: false,
};

function normalizeUiRole(role: MlOperatorRole | undefined): UserRole {
  if (role === 'ADMIN') return 'ADMIN';
  if (role === 'MANAGER' || role === 'ML_ENGINEER') return 'MANAGER';
  return 'OPERATOR';
}

const AuthContext = createContext<AuthContextValue | null>(null);
const SIGN_IN_PATH = '/login';
const isSignInPath = () => window.location.pathname.replace(/\/$/, '') === SIGN_IN_PATH;

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // In-memory only: never persisted to localStorage or sessionStorage
  const [localToken, setLocalToken] = useState<string | null>(null);
  const localTokenRef = useRef<string | null>(null);
  localTokenRef.current = localToken;

  const [session, setSession] = useState<MlAuthSessionInfo>(DEFAULT_SESSION);
  const [hasLocalOperators, setHasLocalOperators] = useState(true);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [signInOpen, setSignInOpen] = useState(isSignInPath);

  useEffect(() => {
    const syncLocation = () => setSignInOpen(isSignInPath());
    window.addEventListener('popstate', syncLocation);
    return () => window.removeEventListener('popstate', syncLocation);
  }, []);

  const openSignIn = useCallback(() => {
    if (!isSignInPath()) window.history.pushState({ dockSenseSignIn: true }, '', SIGN_IN_PATH);
    setSignInOpen(true);
  }, []);

  const closeSignIn = useCallback(() => {
    if (!isSignInPath()) return;
    if (window.history.state?.dockSenseSignIn) {
      window.history.back();
    } else {
      window.history.replaceState(null, '', '/');
      setSignInOpen(false);
    }
  }, []);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const activeLocal = localTokenRef.current;
    if (activeLocal) {
      return { Authorization: `Bearer ${activeLocal}` };
    }
    return {};
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const token = localTokenRef.current;
      const headers = await getAuthHeaders();
      const res = await fetch('/api/auth/me', { headers });
      if (!res.ok) return;
      const data = (await res.json()) as {
        session: MlAuthSessionInfo;
        hasLocalOperators: boolean;
      };
      if (token !== localTokenRef.current) return;
      setSession(data.session);
      setHasLocalOperators(Boolean(data.hasLocalOperators));
      if (data.session.role !== 'ADMIN') {
        setPreviewRole(null);
      }
    } catch {
      // Ignore transient network errors during session check
    }
  }, [getAuthHeaders]);

  useEffect(() => {
    void refreshSession();
  }, [localToken, refreshSession]);

  const signInLocal = useCallback(
    async (params: {
      email: string;
      password: string;
      operatorName?: string;
    }): Promise<MlAuthSessionInfo> => {
      if (document.querySelector('meta[name="d5-read-only"]')) {
        throw new Error('Sign-in is unavailable in this read-only demo.');
      }
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = (await res.json().catch(() => null)) as {
        token?: string;
        session?: MlAuthSessionInfo;
        error?: string;
      } | null;
      if (!res.ok || !data?.token || !data.session) {
        throw new Error(data?.error || 'Sign-in is temporarily unavailable.');
      }
      localTokenRef.current = data.token;
      setLocalToken(data.token);
      setSession(data.session);
      setHasLocalOperators(true);
      return data.session;
    },
    []
  );

  const signOutAll = useCallback(async () => {
    const tok = localTokenRef.current;
    if (tok) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tok}` },
        });
      } catch {
        // Ignore logout request errors
      }
      localTokenRef.current = null;
      setLocalToken(null);
    }
    setPreviewRole(null);
    setSession(DEFAULT_SESSION);
  }, []);

  const authFetch = useCallback(
    async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const authHeaders = await getAuthHeaders();
      const mergedHeaders = new Headers(init.headers);
      for (const [k, v] of Object.entries(authHeaders)) {
        if (!mergedHeaders.has(k)) mergedHeaders.set(k, v);
      }
      return fetch(input, { ...init, headers: mergedHeaders });
    },
    [getAuthHeaders]
  );

  const downloadWithAuth = useCallback(
    async (url: string, fallbackFilename: string): Promise<void> => {
      const res = await authFetch(url);
      if (!res.ok) {
        let message = `Download failed (${res.status})`;
        try {
          const payload = (await res.json()) as { error?: string };
          if (payload.error) message = payload.error;
        } catch {
          // Response may not be JSON
        }
        if (res.status === 401) {
          openSignIn();
        }
        throw new Error(message);
      }

      const disposition = res.headers.get('Content-Disposition') || '';
      const match = /filename="?([^";\n]+)"?/i.exec(disposition);
      const filename = match?.[1] || fallbackFilename;
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    },
    [authFetch, openSignIn]
  );

  const effectiveRole: UserRole = useMemo(() => {
    if (session.authenticated && session.role === 'ADMIN' && previewRole) {
      return previewRole;
    }
    return session.effectiveViewRole ?? normalizeUiRole(session.role);
  }, [session, previewRole]);

  const value: AuthContextValue = {
    session,
    hasLocalOperators,
    effectiveRole,
    previewRole,
    setPreviewRole,
    signInOpen,
    openSignIn,
    closeSignIn,
    signInLocal,
    signOutAll,
    refreshSession,
    getAuthHeaders,
    authFetch,
    downloadWithAuth,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
