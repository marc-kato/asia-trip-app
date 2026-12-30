import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { TripData } from '../data/fallbackSeed';
import type { City } from '../data/types';
import {
  clearOfflineData,
  loadPendingMutations,
  saveCachedTrip,
  setOfflineOwner
} from '../lib/offlineStore';
import { clearPlaceDetailsCache } from '../lib/placeDetails';
import { clearPlaceSearchCache } from '../lib/placeSearch';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { mergeTripDataMutation } from '../lib/tripMerge';
import { fetchTripData, flushPendingMutations } from '../lib/tripService';
import { useTripRealtime } from './useTripRealtime';

const LAST_USER_EMAIL_KEY = 'asia-2027-last-email';
const SUPABASE_AUTH_STORAGE_KEY = 'asia-2027-auth';

export interface StoredOfflineAuth {
  userId: string;
  email: string;
}

function safeGetStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeRemoveStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Reads Supabase's own persisted auth record for offline/Airplane Mode reopens.
 * Never trusts standalone editable email flags when no Supabase session record exists.
 */
function readStoredOfflineAuth(): StoredOfflineAuth | null {
  const raw = safeGetStorage(SUPABASE_AUTH_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      access_token?: unknown;
      user?: { id?: unknown; email?: unknown };
    };
    const token = typeof parsed?.access_token === 'string' ? parsed.access_token.trim() : '';
    const userId = typeof parsed?.user?.id === 'string' ? parsed.user.id.trim() : '';
    const email = typeof parsed?.user?.email === 'string' ? parsed.user.email.trim() : '';
    if (!token || !userId || !email) return null;
    return { userId, email };
  } catch {
    return null;
  }
}

export function getLocalTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface UseTripSessionAndSyncParams {
  activeTab: string;
  activeCityIdRef: MutableRefObject<number | null>;
  onSelectCityId: (cityId: number | null) => void;
  onResetUi: () => void;
  showErrorNotice: (msg: string) => void;
  clearToasts: () => void;
}

export function useTripSessionAndSync({
  activeTab,
  activeCityIdRef,
  onSelectCityId,
  onResetUi,
  showErrorNotice,
  clearToasts
}: UseTripSessionAndSyncParams) {
  const [session, setSession] = useState<Session | null>(null);
  const [offlineAuth, setOfflineAuth] = useState<StoredOfflineAuth | null>(() => readStoredOfflineAuth());
  const [authChecked, setAuthChecked] = useState(!isSupabaseConfigured);
  const [previewMode, setPreviewMode] = useState(false);

  const [tripData, setTripData] = useState<TripData | null>(null);
  const tripDataRef = useRef<TripData | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const initialCityResolvedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const lastAuthUserIdRef = useRef<string | null>(offlineAuth?.userId ?? null);
  const lastAutoSyncRef = useRef<number>(0);

  const sessionUserId = session?.user.id ?? null;
  const effectiveOwnerUserId = sessionUserId ?? (!isOnline ? offlineAuth?.userId ?? null : null);
  const hasOfflineCachedAuth = Boolean(!isOnline && offlineAuth);
  const useRemote = Boolean(isSupabaseConfigured && !previewMode && (session || hasOfflineCachedAuth));
  const hasLiveSession = Boolean(isSupabaseConfigured && session && !previewMode);

  const commitTripData = useCallback((next: TripData | null) => {
    tripDataRef.current = next;
    setTripData(next);
  }, []);

  const commitMutation = useCallback(
    (base: TripData, mutated: TripData): TripData => {
      const current = tripDataRef.current;
      const merged = mergeTripDataMutation(base, mutated, current);
      tripDataRef.current = merged;
      setTripData(merged);
      if (current && current !== base) {
        void saveCachedTrip(merged, effectiveOwnerUserId);
      }
      return merged;
    },
    [effectiveOwnerUserId]
  );

  const resetLocalUserState = useCallback(
    async (opts?: { preserveOwnerId?: string | null }) => {
      refreshSeqRef.current += 1;
      await clearOfflineData();
      if (opts?.preserveOwnerId) {
        await setOfflineOwner(opts.preserveOwnerId);
      }
      clearPlaceDetailsCache();
      clearPlaceSearchCache();
      safeRemoveStorage(LAST_USER_EMAIL_KEY);
      safeRemoveStorage('asia-2027-route-cache-v2');
      safeRemoveStorage('asia-2027-map-origins-v1');
      safeRemoveStorage('asia-2027-cached-cities-v1');
      if (!opts?.preserveOwnerId) {
        setOfflineAuth(null);
        lastAuthUserIdRef.current = null;
      }
      commitTripData(null);
      setLoadedOnce(false);
      setLoadError(null);
      setPendingCount(0);
      clearToasts();
      initialCityResolvedRef.current = false;
      setPreviewMode(false);
      onResetUi();
    },
    [commitTripData, clearToasts, onResetUi]
  );

  const syncPendingCount = useCallback(async () => {
    if (!useRemote) {
      setPendingCount(0);
      return;
    }
    const list = await loadPendingMutations();
    setPendingCount(list.length);
  }, [useRemote]);

  // Track Supabase Auth session, enforce per-user offline ownership, and purge local state on SIGNED_OUT or user switch
  useEffect(() => {
    if (!supabase) return;
    // Clean up deprecated plaintext email key from earlier versions
    safeRemoveStorage(LAST_USER_EMAIL_KEY);

    supabase.auth.getSession().then(async ({ data }) => {
      const nextSession = data.session;
      if (nextSession?.user.id && nextSession.user.email) {
        const prevOwner = lastAuthUserIdRef.current;
        if (prevOwner && prevOwner !== nextSession.user.id) {
          await resetLocalUserState({ preserveOwnerId: nextSession.user.id });
        } else {
          await setOfflineOwner(nextSession.user.id);
        }
        lastAuthUserIdRef.current = nextSession.user.id;
        setOfflineAuth({ userId: nextSession.user.id, email: nextSession.user.email });
      } else if (!navigator.onLine) {
        setOfflineAuth(readStoredOfflineAuth());
      } else {
        setOfflineAuth(null);
      }
      setSession(nextSession);
      setAuthChecked(true);
    });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user.id && nextSession.user.email) {
        const nextUserId = nextSession.user.id;
        const nextEmail = nextSession.user.email;
        const prevUserId = lastAuthUserIdRef.current;
        lastAuthUserIdRef.current = nextUserId;
        setOfflineAuth({ userId: nextUserId, email: nextEmail });
        if (prevUserId && prevUserId !== nextUserId) {
          void resetLocalUserState({ preserveOwnerId: nextUserId });
        } else {
          void setOfflineOwner(nextUserId);
        }
      } else if (event === 'SIGNED_OUT') {
        void resetLocalUserState();
      }
    });
    return () => subscription.unsubscribe();
  }, [resetLocalUserState]);

  const resolveCityAfterFetch = useCallback(
    (cities: City[]) => {
      if (cities.length === 0) return;
      const currentCityId = activeCityIdRef.current;
      if (!initialCityResolvedRef.current) {
        const today = getLocalTodayIso();
        const todayCity = cities.find((c) => today >= c.start_date && today <= c.end_date);
        if (todayCity) {
          onSelectCityId(todayCity.id);
        } else if (currentCityId === null || !cities.some((c) => c.id === currentCityId)) {
          onSelectCityId(cities[0].id);
        }
        initialCityResolvedRef.current = true;
      } else if (currentCityId === null || !cities.some((c) => c.id === currentCityId)) {
        onSelectCityId(cities[0].id);
      }
    },
    [activeCityIdRef, onSelectCityId]
  );

  const refreshData = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++refreshSeqRef.current;
      if (!opts?.silent) {
        setSyncing(true);
      }
      try {
        const result = await fetchTripData(
          hasLiveSession || hasOfflineCachedAuth,
          effectiveOwnerUserId
        );
        if (seq !== refreshSeqRef.current) return;
        if (result.droppedCount > 0) {
          showErrorNotice(
            result.droppedCount === 1
              ? '1 offline change could not be synced (insufficient permission or item removed) and was discarded.'
              : `${result.droppedCount} offline changes could not be synced and were discarded.`
          );
        }
        if (result.data) {
          commitTripData(result.data);
          setLoadError(null);
          resolveCityAfterFetch(result.data.cities);
        } else if (result.error) {
          setLoadError(result.error);
        }
        setPendingCount(result.pendingCount);
        setLoadedOnce(true);
        lastAutoSyncRef.current = Date.now();
      } finally {
        if (seq === refreshSeqRef.current) {
          setSyncing(false);
        }
      }
    },
    [
      hasLiveSession,
      hasOfflineCachedAuth,
      effectiveOwnerUserId,
      commitTripData,
      resolveCityAfterFetch,
      showErrorNotice
    ]
  );

  const realtimeStatus = useTripRealtime({
    enabled: hasLiveSession,
    isOnline,
    onRemoteChange: () => {
      void refreshData({ silent: true });
    }
  });

  // Initial load once authorized, offline-cached, or in preview mode (keyed on user ID, not session object ref)
  useEffect(() => {
    if (sessionUserId || hasOfflineCachedAuth || previewMode) {
      void refreshData();
    }
  }, [sessionUserId, hasOfflineCachedAuth, previewMode, refreshData]);

  // Auto-refresh when returning to the app/tab so updates from other travelers appear automatically
  useEffect(() => {
    if (!hasLiveSession) return;
    const maybeRefresh = () => {
      if (document.visibilityState === 'hidden' || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastAutoSyncRef.current > 10000) {
        lastAutoSyncRef.current = now;
        void refreshData();
      }
    };
    document.addEventListener('visibilitychange', maybeRefresh);
    window.addEventListener('focus', maybeRefresh);
    return () => {
      document.removeEventListener('visibilitychange', maybeRefresh);
      window.removeEventListener('focus', maybeRefresh);
    };
  }, [hasLiveSession, refreshData]);

  // Also refresh when switching tabs (throttled to 10s)
  useEffect(() => {
    if (!hasLiveSession || !navigator.onLine) return;
    const now = Date.now();
    if (now - lastAutoSyncRef.current > 10000) {
      lastAutoSyncRef.current = now;
      void refreshData();
    }
  }, [activeTab, hasLiveSession, refreshData]);

  // Listen for online/offline events & auto-flush pending writes on reconnect
  useEffect(() => {
    const onOnline = async () => {
      setIsOnline(true);
      if (hasLiveSession) {
        const flushRes = await flushPendingMutations();
        if (flushRes.droppedCount > 0) {
          showErrorNotice(
            flushRes.droppedCount === 1
              ? '1 offline change could not be synced and was discarded.'
              : `${flushRes.droppedCount} offline changes could not be synced and were discarded.`
          );
        }
        await refreshData();
      }
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [hasLiveSession, refreshData, showErrorNotice]);

  const handleSignOut = useCallback(async () => {
    try {
      if (supabase && session) {
        await supabase.auth.signOut({ scope: navigator.onLine ? 'global' : 'local' });
      }
    } catch {
      // Proceed with local cleanup even if network sign-out fails offline
      try {
        await supabase?.auth.signOut({ scope: 'local' });
      } catch {
        // ignore
      }
    } finally {
      setSession(null);
      await resetLocalUserState();
    }
  }, [session, resetLocalUserState]);

  return {
    session,
    offlineAuth,
    authChecked,
    previewMode,
    setPreviewMode,
    tripData,
    tripDataRef,
    loadedOnce,
    loadError,
    isOnline,
    syncing,
    pendingCount,
    realtimeStatus,
    hasOfflineCachedAuth,
    useRemote,
    hasLiveSession,
    commitTripData,
    commitMutation,
    syncPendingCount,
    refreshData,
    handleSignOut
  };
}
