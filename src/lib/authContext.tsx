import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, signInOperatorWithGoogle, signOutOperator } from './firebase.ts';
import type { MlAuthSessionInfo, MlOperatorRole, UserRole } from '../types/telemetry.ts';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  authReady: boolean;
  localToken: string | null;
  session: MlAuthSessionInfo;
  hasLocalOperators: boolean;
  effectiveRole: UserRole;
  previewRole: UserRole | null;
  setPreviewRole: (role: UserRole | null) => void;
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  signInGoogle: () => Promise<void>;
  signInLocal: (params: {
    email: string;
    password: string;
    operatorName?: string;
    role?: MlOperatorRole;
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

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  // In-memory only: never persisted to localStorage or sessionStorage
  const [localToken, setLocalToken] = useState<string | null>(null);
  const localTokenRef = useRef<string | null>(null);
  localTokenRef.current = localToken;

  const [session, setSession] = useState<MlAuthSessionInfo>(DEFAULT_SESSION);
  const [hasLocalOperators, setHasLocalOperators] = useState(false);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const activeLocal = localTokenRef.current;
    if (activeLocal) {
      return { Authorization: `Bearer ${activeLocal}` };
    }
    if (firebaseUser) {
      try {
        const idToken = await firebaseUser.getIdToken();
        return { Authorization: `Bearer ${idToken}` };
      } catch {
        return {};
      }
    }
    return {};
  }, [firebaseUser]);

  const refreshSession = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/auth/me', { headers });
      if (!res.ok) return;
      const data = (await res.json()) as {
        session: MlAuthSessionInfo;
        hasLocalOperators: boolean;
      };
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
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady) return;
    void refreshSession();
  }, [authReady, firebaseUser, localToken, refreshSession]);

  const signInGoogle = useCallback(async () => {
    await signInOperatorWithGoogle();
    setAuthModalOpen(false);
  }, []);

  const signInLocal = useCallback(
    async (params: {
      email: string;
      password: string;
      operatorName?: string;
      role?: MlOperatorRole;
    }): Promise<MlAuthSessionInfo> => {
      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = (await res.json()) as {
        token?: string;
        session?: MlAuthSessionInfo;
        error?: string;
      };
      if (!res.ok || !data.token || !data.session) {
        throw new Error(data.error || `Sign-in failed (${res.status})`);
      }
      localTokenRef.current = data.token;
      setLocalToken(data.token);
      setSession(data.session);
      setHasLocalOperators(true);
      setAuthModalOpen(false);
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
    if (firebaseUser) {
      await signOutOperator();
    }
    setPreviewRole(null);
    setSession(DEFAULT_SESSION);
  }, [firebaseUser]);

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
          setAuthModalOpen(true);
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
    [authFetch]
  );

  const effectiveRole: UserRole = useMemo(() => {
    if (session.authenticated && session.role === 'ADMIN' && previewRole) {
      return previewRole;
    }
    return session.effectiveViewRole ?? normalizeUiRole(session.role);
  }, [session, previewRole]);

  const value: AuthContextValue = {
    firebaseUser,
    authReady,
    localToken,
    session,
    hasLocalOperators,
    effectiveRole,
    previewRole,
    setPreviewRole,
    authModalOpen,
    openAuthModal: () => setAuthModalOpen(true),
    closeAuthModal: () => setAuthModalOpen(false),
    signInGoogle,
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
