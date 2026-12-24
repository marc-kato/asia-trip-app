import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  AlertCircle,
  Bell,
  Building2,
  Calendar,
  CheckCircle2,
  CloudOff,
  Coins,
  FileText,
  Map as MapIcon,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Wifi,
  X
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { clearOfflineData, loadPendingMutations, saveCachedTrip, setOfflineOwner } from './lib/offlineStore';
import { mergeTripDataMutation } from './lib/tripMerge';
import { clearPlaceDetailsCache } from './lib/placeDetails';
import { clearPlaceSearchCache, type PlaceResult } from './lib/placeSearch';
import { applyTheme, getSavedTheme, type ThemeId } from './lib/theme';
import { formatReminderTime, getActionableDocReminders } from './lib/docReminders';
import type { AssistantAction, AssistantChatMessage } from './lib/assistantService';
import type { TripSearchResult } from './lib/tripSearch';
import {
  addCity,
  addItineraryItem,
  addShoppingItem,
  batchUpdateDayEntrySortOrder,
  batchUpdateItinerarySortOrder,
  clearCheckIn,
  deleteCity,
  deleteFlight,
  deleteItineraryItem,
  deleteShoppingItem,
  deleteStay,
  deleteTravelDay,
  fetchTripData,
  flushPendingMutations,
  moveItineraryLocation,
  saveFlight,
  saveStay,
  saveTicketDoc,
  saveTravelDay,
  toggleDocCheck,
  toggleItineraryRsvp,
  updateCheckInStatus,
  updateCity,
  updateItineraryItem,
  updateTravelerRole,
  upsertCheckIn,
  type MoveLocationRequest,
  type NewCityInput,
  type NewFlightInput,
  type NewItineraryInput,
  type NewStayInput,
  type NewTravelDayInput,
  type SaveTicketInput,
  type UpsertCheckInInput
} from './lib/tripService';
import type { DayEntrySortUpdate } from './lib/itinerarySort';
import { getItemLocations, getLocationPinKey } from './lib/itineraryLocations';
import type { TripData } from './data/fallbackSeed';
import type { City, DocItem, Flight, ItineraryItem, Stay, TransitMode, TravelDay, TravelerRole } from './data/types';
import { AuthGate } from './components/AuthGate';
import { ItineraryView } from './components/ItineraryView';
import type { StaysSectionTab } from './components/StaysFlightsView';
import type { DocsSectionTab } from './components/DocsView';
import type { OpenTravelDayRequest } from './components/TripOverviewView';
import { UpdateBanner } from './components/UpdateBanner';
import { useAppUpdate } from './lib/useAppUpdate';

const CityMapView = lazy(() =>
  import('./components/CityMapView').then((mod) => ({ default: mod.CityMapView }))
);
const TripOverviewView = lazy(() =>
  import('./components/TripOverviewView').then((mod) => ({ default: mod.TripOverviewView }))
);
const StaysFlightsView = lazy(() =>
  import('./components/StaysFlightsView').then((mod) => ({ default: mod.StaysFlightsView }))
);
const DocsView = lazy(() =>
  import('./components/DocsView').then((mod) => ({ default: mod.DocsView }))
);
const TripAssistantModal = lazy(() =>
  import('./components/TripAssistantModal').then((mod) => ({ default: mod.TripAssistantModal }))
);
const PlanModal = lazy(() =>
  import('./components/PlanModal').then((mod) => ({ default: mod.PlanModal }))
);
const MoveLocationModal = lazy(() =>
  import('./components/MoveLocationModal').then((mod) => ({ default: mod.MoveLocationModal }))
);
const AddCityModal = lazy(() =>
  import('./components/AddCityModal').then((mod) => ({ default: mod.AddCityModal }))
);
const TravelDayModal = lazy(() =>
  import('./components/TravelDayModal').then((mod) => ({ default: mod.TravelDayModal }))
);
const ThemePickerModal = lazy(() =>
  import('./components/ThemePickerModal').then((mod) => ({ default: mod.ThemePickerModal }))
);
const CurrencyModal = lazy(() =>
  import('./components/CurrencyModal').then((mod) => ({ default: mod.CurrencyModal }))
);
const AccountModal = lazy(() =>
  import('./components/AccountModal').then((mod) => ({ default: mod.AccountModal }))
);
const SearchModal = lazy(() =>
  import('./components/SearchModal').then((mod) => ({ default: mod.SearchModal }))
);

type AppTab = 'itinerary' | 'map' | 'stays' | 'docs';

const LAST_USER_EMAIL_KEY = 'asia-2027-last-email';
const SUPABASE_AUTH_STORAGE_KEY = 'asia-2027-auth';

interface StoredOfflineAuth {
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

function getLocalTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [offlineAuth, setOfflineAuth] = useState<StoredOfflineAuth | null>(() => readStoredOfflineAuth());
  const [authChecked, setAuthChecked] = useState(!isSupabaseConfigured);
  const [previewMode, setPreviewMode] = useState(false);

  const [tripData, setTripData] = useState<TripData | null>(null);
  const tripDataRef = useRef<TripData | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('itinerary');
  const [activeCityId, setActiveCityId] = useState<number | null>(null);
  const activeCityIdRef = useRef<number | null>(null);
  const [itineraryOverview, setItineraryOverview] = useState<boolean>(false);
  const [staysOverview, setStaysOverview] = useState<boolean>(false);
  const initialCityResolvedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const lastAuthUserIdRef = useRef<string | null>(offlineAuth?.userId ?? null);
  const [previewTravelerId, setPreviewTravelerId] = useState<number>(1);
  const [focusedPinKey, setFocusedPinKey] = useState<string | null>(null);
  const [focusedPlanRequest, setFocusedPlanRequest] = useState<{
    itemId: number;
    nonce: number;
  } | null>(null);
  const [staysSectionRequest, setStaysSectionRequest] = useState<{
    section: StaysSectionTab;
    nonce: number;
  } | null>(null);
  const [docsSectionRequest, setDocsSectionRequest] = useState<{
    section: DocsSectionTab;
    nonce: number;
  } | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [toastError, setToastError] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ItineraryItem | null>(null);
  const [planDefaultCityId, setPlanDefaultCityId] = useState<number | null>(null);
  const [planDefaultDate, setPlanDefaultDate] = useState<string | null>(null);
  const [movingLocationTarget, setMovingLocationTarget] = useState<{
    itemId: number;
    locationIndex: number;
  } | null>(null);
  const [addCityModalOpen, setAddCityModalOpen] = useState(false);
  const [editingCity, setEditingCity] = useState<City | null>(null);
  const [travelDayModalOpen, setTravelDayModalOpen] = useState(false);
  const [editingTravelDay, setEditingTravelDay] = useState<TravelDay | null>(null);
  const [travelDayInitialDate, setTravelDayInitialDate] = useState<string | null>(null);
  const [travelDaySuggestedTitle, setTravelDaySuggestedTitle] = useState('');
  const [travelDaySuggestedIcon, setTravelDaySuggestedIcon] = useState<TransitMode | null>(null);
  const [showAllSideCities, setShowAllSideCities] = useState(false);
  const [dismissedReminderKey, setDismissedReminderKey] = useState<string | null>(null);
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [currencyModalOpen, setCurrencyModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<AssistantChatMessage[]>([]);
  const [returnToAssistantAfterModal, setReturnToAssistantAfterModal] = useState<
    'plan' | 'travel_day' | null
  >(null);
  const [themeId, setThemeId] = useState<ThemeId>(() => getSavedTheme());
  const lastAutoSyncRef = useRef<number>(0);
  const appUpdate = useAppUpdate();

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

  const showErrorNotice = useCallback((msg: string) => {
    setToastError(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastError(null);
      toastTimerRef.current = null;
    }, 6000);
  }, []);

  const showSuccessNotice = useCallback((msg: string) => {
    setToastNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setToastNotice(null);
      noticeTimerRef.current = null;
    }, 4000);
  }, []);

  const resetLocalUserState = useCallback(async (opts?: { preserveOwnerId?: string | null }) => {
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
    setToastError(null);
    setToastNotice(null);
    setPlanModalOpen(false);
    setEditingItem(null);
    setMovingLocationTarget(null);
    setAddCityModalOpen(false);
    setEditingCity(null);
    setTravelDayModalOpen(false);
    setEditingTravelDay(null);
    setAccountModalOpen(false);
    setCurrencyModalOpen(false);
    setThemeModalOpen(false);
    setSearchOpen(false);
    setAssistantOpen(false);
    setAssistantMessages([]);
    initialCityResolvedRef.current = false;
    setActiveCityId(null);
    setItineraryOverview(false);
    setStaysOverview(false);
    setPreviewMode(false);
  }, [commitTripData]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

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

  useEffect(() => {
    activeCityIdRef.current = activeCityId;
  }, [activeCityId]);

  const refreshData = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    setSyncing(true);
    try {
      const result = await fetchTripData(hasLiveSession || hasOfflineCachedAuth, effectiveOwnerUserId);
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
        if (result.data.cities.length > 0) {
          const currentCityId = activeCityIdRef.current;
          if (!initialCityResolvedRef.current) {
            const today = getLocalTodayIso();
            const todayCity = result.data.cities.find((c) => today >= c.start_date && today <= c.end_date);
            if (todayCity) {
              setActiveCityId(todayCity.id);
            } else if (currentCityId === null || !result.data.cities.some((c) => c.id === currentCityId)) {
              setActiveCityId(result.data.cities[0].id);
            }
            initialCityResolvedRef.current = true;
          } else if (currentCityId === null || !result.data.cities.some((c) => c.id === currentCityId)) {
            setActiveCityId(result.data.cities[0].id);
          }
        }
      } else if (result.error) {
        setLoadError(result.error);
      }
      setPendingCount(result.pendingCount);
      setLoadedOnce(true);
    } finally {
      if (seq === refreshSeqRef.current) {
        setSyncing(false);
      }
    }
  }, [hasLiveSession, hasOfflineCachedAuth, effectiveOwnerUserId, commitTripData, showErrorNotice]);

  // Initial load once authorized, offline-cached, or in preview mode (keyed on user ID, not session object ref)
  useEffect(() => {
    if (sessionUserId || hasOfflineCachedAuth || previewMode) {
      refreshData();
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
        refreshData();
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
      refreshData();
    }
  }, [activeTab, hasLiveSession, refreshData]);

  // Reset scroll to the top when switching tabs (unless jumping to a specific plan)
  useLayoutEffect(() => {
    if (activeTab === 'itinerary' && focusedPlanRequest) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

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

  // Quick Cmd+K / Ctrl+K shortcut to open offline search on desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleManualSync = useCallback(() => {
    void refreshData();
    void appUpdate.checkForUpdate({ force: true });
  }, [refreshData, appUpdate]);

  async function handleSignOut() {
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
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Loading Asia 2027…
      </div>
    );
  }

  if (!session && !hasOfflineCachedAuth && !previewMode) {
    return (
      <>
        {appUpdate.updateAvailable && (
          <UpdateBanner
            floating
            updating={appUpdate.updating}
            onUpdate={appUpdate.applyUpdate}
            onDismiss={appUpdate.dismissUpdate}
          />
        )}
        <AuthGate onEnterPreview={() => setPreviewMode(true)} />
      </>
    );
  }

  if (!tripData && loadedOnce && loadError) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-3xl p-6 space-y-4 text-center">
          <h1 className="text-lg font-bold text-slate-900">Unable to Load Trip</h1>
          <p className="text-xs text-slate-600 leading-relaxed">{loadError}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={refreshData}
              className="flex-1 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-semibold"
            >
              Retry Sync
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
            >
              Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!tripData || !loadedOnce) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-center text-sm text-slate-600">
        Loading your trip data…
      </div>
    );
  }

  // Resolve signed-in traveler profile (auth_user_id first, then email)
  const activeAuthUserId = session?.user.id ?? (!isOnline ? offlineAuth?.userId ?? null : null);
  const activeEmail = session?.user.email ?? (!isOnline ? offlineAuth?.email ?? null : null);
  const signedInTraveler =
    (activeAuthUserId ? tripData.travelers.find((t) => t.auth_user_id === activeAuthUserId) : undefined) ??
    (activeEmail
      ? tripData.travelers.find((t) => t.email?.toLowerCase() === activeEmail.trim().toLowerCase())
      : undefined);

  const currentTraveler = previewMode
    ? (tripData.travelers.find((t) => t.id === previewTravelerId) ?? tripData.travelers[0])
    : signedInTraveler;

  if (tripData.cities.length === 0 || !currentTraveler) {
    return (
      <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-3xl p-6 space-y-4 text-center">
          <h1 className="text-lg font-bold text-slate-900">Access Pending</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            You're signed in as <strong>{activeEmail}</strong>, but no matching traveler profile was found for this trip yet. Ask your trip admin to verify your email on the traveler roster, then tap Retry Sync.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={refreshData}
              className="flex-1 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-semibold"
            >
              Retry Sync
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
            >
              Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  const activeCity =
    (activeCityId !== null ? tripData.cities.find((c) => c.id === activeCityId) : undefined) ??
    tripData.cities[0];

  async function handleSavePlan(input: NewItineraryInput, editId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    if (editId !== null) {
      const { nextData, error } = await updateItineraryItem(editId, input, latest, useRemote);
      if (error) return error;
      commitMutation(latest, nextData);
      void syncPendingCount();
      return null;
    }
    const { nextData, error } = await addItineraryItem(input, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeletePlan(item: ItineraryItem): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete "${item.title}"?`)) return false;
    const { nextData, error } = await deleteItineraryItem(item.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleMoveLocation(req: MoveLocationRequest): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';

    const sourceItem = latest.itineraryItems.find((it) => it.id === req.sourceItemId);
    const movingSpotName =
      (sourceItem ? getItemLocations(sourceItem)[req.locationIndex]?.name : null) || 'Location';
    const destination = req.destination;
    const destinationLabel =
      destination.kind === 'existing'
        ? (latest.itineraryItems.find((it) => it.id === destination.targetItemId)?.title ?? 'destination plan')
        : destination.title.trim();

    const { nextData, error } = await moveItineraryLocation(req, latest, useRemote);
    if (nextData !== latest) {
      commitMutation(latest, nextData);
      void syncPendingCount();
    }
    if (error) return error;

    showSuccessNotice(
      req.destination.kind === 'existing'
        ? `Moved "${movingSpotName}" to "${destinationLabel}".`
        : `Moved "${movingSpotName}" into new plan "${destinationLabel}".`
    );
    return null;
  }

  async function handleReorderItinerary(updates: Array<{ id: number; sort_order: number }>) {
    const latest = tripDataRef.current;
    if (!latest || updates.length === 0) return;
    const { nextData, error } = await batchUpdateItinerarySortOrder(updates, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleReorderDayEntries(updates: DayEntrySortUpdate[]) {
    const latest = tripDataRef.current;
    if (!latest || updates.length === 0) return;
    const { nextData, error } = await batchUpdateDayEntrySortOrder(updates, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleSaveStay(input: NewStayInput, editId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveStay(input, editId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteStay(stay: Stay): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete "${stay.name}"?`)) return false;
    const { nextData, error } = await deleteStay(stay.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleSaveFlight(input: NewFlightInput, editId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveFlight(input, editId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteFlight(flight: Flight): Promise<boolean> {
    const latest = tripDataRef.current;
    if (!latest) return false;
    if (!window.confirm(`Delete flight "${flight.route}"?`)) return false;
    const { nextData, error } = await deleteFlight(flight.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return false;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
    return true;
  }

  async function handleToggleRsvp(item: ItineraryItem) {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return;
    const { nextData, error } = await toggleItineraryRsvp(item, currentTraveler.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleToggleDoc(doc: DocItem, targetTravelerId: number) {
    const latest = tripDataRef.current;
    if (!latest) return;
    const { nextData, error } = await toggleDocCheck(doc, targetTravelerId, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleAddShopping(title: string, targetTravelerId: number) {
    const latest = tripDataRef.current;
    if (!latest) return;
    const { nextData, error } = await addShoppingItem(title, targetTravelerId, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleDeleteShopping(doc: DocItem) {
    const latest = tripDataRef.current;
    if (!latest) return;
    const { nextData, error } = await deleteShoppingItem(doc.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleSaveTicket(input: SaveTicketInput, editingId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return 'Trip data not loaded.';
    const { nextData, error } = await saveTicketDoc(
      input,
      editingId,
      currentTraveler.id,
      latest,
      useRemote
    );
    if (error) return error;
    commitMutation(latest, nextData);
    void syncPendingCount();
    return null;
  }

  async function handleDeleteTicket(doc: DocItem) {
    const latest = tripDataRef.current;
    if (!latest) return;
    if (!window.confirm(`Delete "${doc.title}"?`)) return;
    const { nextData, error } = await deleteShoppingItem(doc.id, latest, useRemote);
    if (error) {
      showErrorNotice(error);
      return;
    }
    commitMutation(latest, nextData);
    void syncPendingCount();
  }

  async function handleChangeTravelerRole(travelerId: number, role: TravelerRole): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await updateTravelerRole(travelerId, role, latest, useRemote);
    if (!error) {
      commitMutation(latest, nextData);
    }
    return error;
  }

  async function handleSaveCity(input: NewCityInput, editingCityId: number | null): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    if (editingCityId !== null) {
      const { nextData, error } = await updateCity(editingCityId, input, latest, useRemote);
      if (error) return error;
      commitMutation(latest, nextData);
      return null;
    }
    const { nextData, newCity, error } = await addCity(input, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    if (newCity) {
      setActiveCityId(newCity.id);
      if (activeTab === 'stays') {
        setStaysOverview(false);
      } else {
        setItineraryOverview(false);
      }
    }
    return null;
  }

  async function handleDeleteCity(city: City): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await deleteCity(city.id, latest, useRemote);
    if (error) return error;
    const merged = commitMutation(latest, nextData);
    if (activeCityId === city.id && merged.cities.length > 0) {
      setActiveCityId(merged.cities[0].id);
    }
    return null;
  }

  async function handleSaveTravelDay(
    input: NewTravelDayInput,
    editingId: number | null
  ): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await saveTravelDay(input, editingId, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleDeleteTravelDay(day: TravelDay): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await deleteTravelDay(day.id, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  function handleOpenTravelDay(req: OpenTravelDayRequest) {
    setEditingTravelDay(req.travelDay);
    setTravelDayInitialDate(req.dateIso);
    setTravelDaySuggestedTitle(req.suggestedTitle);
    setTravelDaySuggestedIcon(req.suggestedIcon);
    setTravelDayModalOpen(true);
  }

  async function handleSaveCheckIn(input: UpsertCheckInInput): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest) return 'Trip data not loaded.';
    const { nextData, error } = await upsertCheckIn(input, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleMarkCheckInLeft(): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return 'Trip data not loaded.';
    const { nextData, error } = await updateCheckInStatus(
      currentTraveler.id,
      'left',
      null,
      latest,
      useRemote
    );
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleClearCheckIn(): Promise<string | null> {
    const latest = tripDataRef.current;
    if (!latest || !currentTraveler) return 'Trip data not loaded.';
    const { nextData, error } = await clearCheckIn(currentTraveler.id, latest, useRemote);
    if (error) return error;
    commitMutation(latest, nextData);
    return null;
  }

  async function handleExecuteAssistantAction(
    action: AssistantAction,
    preResolvedPlace?: PlaceResult | null,
    preResolvedPlaces?: Record<string, PlaceResult>
  ) {
    if (!currentTraveler) {
      return { error: 'Traveler profile not loaded.' };
    }
    const { executeAssistantAction } = await import('./lib/assistantExecutor');
    return executeAssistantAction(
      action,
      {
        getLatestData: () => tripDataRef.current,
        commitTripData,
        commitMutation,
        syncPendingCount,
        currentTraveler,
        activeCity,
        useRemote,
        onNavigate: ({ tab, cityId, itemId, showOverview: nextOverview }) => {
          const targetTab = tab ?? activeTab;
          if (cityId !== undefined) {
            if (!myCities.some((c) => c.id === cityId)) {
              setShowAllSideCities(true);
            }
            setActiveCityId(cityId);
            if (targetTab === 'stays') {
              setStaysOverview(false);
            } else {
              setItineraryOverview(false);
            }
          }
          if (nextOverview !== undefined) {
            if (targetTab === 'stays') {
              setStaysOverview(nextOverview);
            } else {
              setItineraryOverview(nextOverview);
            }
          }
          if (itemId !== undefined) {
            const latest = tripDataRef.current;
            const targetItem = latest?.itineraryItems.find((it) => it.id === itemId);
            if (targetItem) {
              if (targetItem.city_id !== null) {
                setActiveCityId(targetItem.city_id);
                setItineraryOverview(false);
              }
              if (tab === 'map') {
                setFocusedPinKey(getLocationPinKey(targetItem.id, 0));
              } else {
                setFocusedPlanRequest({ itemId: targetItem.id, nonce: Date.now() });
              }
            }
          }
          if (tab) {
            setActiveTab(tab);
          }
        },
        onNotify: showSuccessNotice
      },
      preResolvedPlace,
      preResolvedPlaces
    );
  }

  function handleSelectSearchResult(result: TripSearchResult) {
    if (result.kind === 'plan' && result.plan) {
      const item = result.plan;
      if (item.city_id !== null) {
        if (!myCities.some((c) => c.id === item.city_id)) {
          setShowAllSideCities(true);
        }
        setActiveCityId(item.city_id);
        setItineraryOverview(false);
        setFocusedPinKey(null);
        setFocusedPlanRequest({ itemId: item.id, nonce: Date.now() });
      } else {
        setItineraryOverview(true);
        setFocusedPlanRequest(null);
      }
      setActiveTab('itinerary');
      return;
    }

    if (result.kind === 'stay' && result.stay) {
      if (!myCities.some((c) => c.id === result.stay!.city_id)) {
        setShowAllSideCities(true);
      }
      setActiveCityId(result.stay.city_id);
      setStaysOverview(false);
      setStaysSectionRequest({ section: 'stays', nonce: Date.now() });
      setActiveTab('stays');
      return;
    }

    if (result.kind === 'flight') {
      setStaysOverview(true);
      setStaysSectionRequest({ section: 'flights', nonce: Date.now() });
      setActiveTab('stays');
      return;
    }

    if (result.kind === 'doc') {
      const section: DocsSectionTab =
        result.doc?.kind === 'shopping'
          ? 'shopping'
          : result.doc?.kind === 'ticket'
            ? 'tickets'
            : 'visa';
      setDocsSectionRequest({ section, nonce: Date.now() });
      setActiveTab('docs');
      return;
    }

    if (result.kind === 'travel_day') {
      setItineraryOverview(true);
      setFocusedPlanRequest(null);
      setActiveTab('itinerary');
    }
  }

  function handleEditSavedAssistantItem(itemId: number) {
    const latest = tripDataRef.current;
    const item = latest?.itineraryItems.find((it) => it.id === itemId) ?? null;
    if (!item) {
      showErrorNotice('That plan no longer exists.');
      return;
    }
    setReturnToAssistantAfterModal('plan');
    setAssistantOpen(false);
    setEditingItem(item);
    setPlanDefaultCityId(item.city_id);
    setPlanDefaultDate(item.item_date);
    setPlanModalOpen(true);
  }

  function handleEditSavedAssistantTravelDay(travelDayId: number) {
    const latest = tripDataRef.current;
    const day = (latest?.travelDays ?? []).find((td) => td.id === travelDayId) ?? null;
    if (!day) {
      showErrorNotice('That travel day card no longer exists.');
      return;
    }
    setReturnToAssistantAfterModal('travel_day');
    setAssistantOpen(false);
    setEditingTravelDay(day);
    setTravelDayInitialDate(day.day_date);
    setTravelDaySuggestedTitle(day.title);
    setTravelDaySuggestedIcon(day.icon);
    setTravelDayModalOpen(true);
  }

  const todayIso = getLocalTodayIso();
  const todayCity = tripData.cities.find((c) => todayIso >= c.start_date && todayIso <= c.end_date) ?? null;

  const actionableReminders = currentTraveler
    ? getActionableDocReminders(tripData.docs, currentTraveler.id, todayIso)
    : [];
  const hasUrgentReminder = actionableReminders.some(
    (r) => r.urgency === 'overdue' || r.urgency === 'today'
  );
  const topReminder = actionableReminders[0] ?? null;
  const reminderBannerKey =
    actionableReminders.length > 0
      ? `${currentTraveler?.id ?? 0}:${actionableReminders.map((r) => `${r.doc.id}-${r.urgency}`).join(',')}`
      : null;
  const showReminderBanner =
    Boolean(topReminder) &&
    activeTab !== 'docs' &&
    reminderBannerKey !== null &&
    dismissedReminderKey !== reminderBannerKey;

  // Show group cities + current traveler's side-trip cities (and allow toggling other travelers' side trips)
  const myCities = tripData.cities.filter(
    (c) =>
      (c.scope ?? 'all') === 'all' ||
      (currentTraveler ? (c.traveler_ids ?? []).includes(currentTraveler.id) : false)
  );
  const otherSideCityCount = tripData.cities.length - myCities.length;
  const barCities = showAllSideCities ? tripData.cities : myCities;
  const canAddCity = currentTraveler?.role === 'admin' || currentTraveler?.role === 'editor';
  const showOverviewForActiveTab =
    activeTab === 'itinerary' ? itineraryOverview : activeTab === 'stays' ? staysOverview : false;

  // Count recent active "here" check-ins in the active city (within last 24h) to badge the Map tab
  const activeHereCheckInCount = (tripData.checkIns ?? []).filter((ci) => {
    if (ci.status !== 'here') return false;
    if (ci.city_id !== null && ci.city_id !== activeCity.id) return false;
    const ageMs = Date.now() - new Date(ci.updated_at).getTime();
    return Number.isFinite(ageMs) && ageMs <= 24 * 60 * 60 * 1000;
  }).length;

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 flex flex-col max-w-lg mx-auto border-x border-slate-200/70 overflow-x-clip">
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-30 w-full min-w-0 bg-white/95 backdrop-blur border-b border-slate-200 px-4 pt-3 pb-2.5 space-y-2.5">
        {appUpdate.updateAvailable && (
          <UpdateBanner
            updating={appUpdate.updating}
            onUpdate={appUpdate.applyUpdate}
            onDismiss={appUpdate.dismissUpdate}
          />
        )}
        {showReminderBanner && topReminder && (
          <div
            role="status"
            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
              hasUrgentReminder
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-teal-50 border-teal-200 text-teal-950'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                const section: DocsSectionTab = topReminder.doc.kind === 'ticket' ? 'tickets' : 'visa';
                setDocsSectionRequest({ section, nonce: Date.now() });
                setActiveTab('docs');
              }}
              className="flex items-center gap-2 min-w-0 flex-1 text-left"
            >
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                  topReminder.urgency === 'overdue'
                    ? 'bg-red-600 text-white'
                    : hasUrgentReminder
                      ? 'bg-amber-600 text-white'
                      : 'bg-teal-700 text-white'
                }`}
              >
                <Bell className="w-3 h-3" />
                {topReminder.urgency === 'overdue'
                  ? 'Overdue'
                  : topReminder.urgency === 'today'
                    ? topReminder.doc.kind === 'visa'
                      ? 'Due Today'
                      : 'Buy Today'
                    : `In ${topReminder.daysUntil}d`}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold truncate">{topReminder.doc.title}</span>
                <span className="block text-[11px] opacity-80 truncate">
                  {formatReminderTime(topReminder.remindTime)
                    ? `${formatReminderTime(topReminder.remindTime)} · `
                    : ''}
                  {actionableReminders.length > 1
                    ? `+${actionableReminders.length - 1} more due soon · Tap to open Docs`
                    : 'Tap to open in Docs & Tickets'}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDismissedReminderKey(reminderBannerKey)}
              aria-label="Dismiss reminder banner"
              className="p-1 rounded-lg opacity-65 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {toastError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700"
          >
            <span className="flex items-start gap-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="leading-snug break-words">{toastError}</span>
            </span>
            <button
              type="button"
              onClick={() => setToastError(null)}
              aria-label="Dismiss error"
              className="p-0.5 rounded hover:bg-red-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {toastNotice && (
          <div
            role="status"
            className="flex items-start justify-between gap-2 rounded-xl bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-800"
          >
            <span className="flex items-start gap-1.5 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-teal-700" />
              <span className="leading-snug break-words">{toastNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setToastNotice(null)}
              aria-label="Dismiss notice"
              className="p-0.5 rounded hover:bg-teal-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900 leading-tight truncate">Asia 2027</h1>
            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              className="block max-w-full text-left text-[11px] text-slate-500 hover:text-teal-700 truncate transition"
              title="Open account settings"
            >
              {previewMode ? 'Local Preview Mode' : `Signed in as ${currentTraveler?.display_name ?? 'Traveler'}`}
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {previewMode && (
              <select
                aria-label="Acting as traveler"
                value={currentTraveler?.id ?? 1}
                onChange={(e) => setPreviewTravelerId(Number(e.target.value))}
                className="text-[11px] rounded-full border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-700"
              >
                {tripData.travelers.map((t) => (
                  <option key={t.id} value={t.id}>
                    As {t.display_name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncing}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold border transition ${
                !isOnline
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : pendingCount > 0
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
              title="Tap to sync latest trip data and check for app updates"
            >
              {syncing ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : isOnline ? (
                <Wifi className="w-3 h-3" />
              ) : (
                <CloudOff className="w-3 h-3" />
              )}
              {!isOnline ? 'Offline' : pendingCount > 0 ? `${pendingCount} pending` : 'Offline Ready'}
            </button>

            <button
              type="button"
              onClick={() => setCurrencyModalOpen(true)}
              aria-label="Open currency converter"
              title={`Currency converter (${activeCity.name})`}
              className="p-1.5 rounded-full text-slate-500 hover:text-teal-700 hover:bg-slate-100"
            >
              <Coins className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search trip"
              title="Search plans, hotels, flights & docs (offline)"
              className="p-1.5 rounded-full text-slate-500 hover:text-teal-700 hover:bg-slate-100"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setThemeModalOpen(true)}
              aria-label="Choose app theme"
              title="Change theme / Dark Mode"
              className="p-1.5 rounded-full text-slate-500 hover:text-teal-700 hover:bg-slate-100"
            >
              <Palette className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              aria-label="Account and password settings"
              title="Account, change password, or sign out"
              style={{ backgroundColor: currentTraveler.color || '#0f766e' }}
              className="w-7 h-7 rounded-full text-[11px] font-bold text-white flex items-center justify-center shadow-2xs hover:opacity-90 active:scale-95 transition shrink-0"
            >
              {currentTraveler.initials}
            </button>
          </div>
        </div>

        {/* City Switcher Pills (hidden on Docs since checklists & admin tools are trip-wide) */}
        {activeTab !== 'docs' && (
          <div className="flex gap-1.5 overflow-x-auto max-w-full pb-0.5">
            {(activeTab === 'itinerary' || activeTab === 'stays') && (
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'stays') {
                    setStaysOverview(true);
                  } else {
                    setItineraryOverview(true);
                    setFocusedPlanRequest(null);
                  }
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                  showOverviewForActiveTab
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                All Trip
              </button>
            )}
            {barCities.map((c) => {
              const active = !showOverviewForActiveTab && c.id === activeCity.id;
              const isSideTrip = c.scope === 'individual';
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    if (activeTab === 'stays') {
                      setStaysOverview(false);
                    } else if (activeTab === 'itinerary') {
                      setItineraryOverview(false);
                    }
                    setActiveCityId(c.id);
                    setFocusedPinKey(null);
                    setFocusedPlanRequest(null);
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700'
                      : isSideTrip
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:border-indigo-300'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {c.name}
                </button>
              );
            })}
            {otherSideCityCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAllSideCities((v) => !v)}
                className="px-2.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border border-indigo-200 bg-indigo-50 text-indigo-700 transition"
              >
                {showAllSideCities ? 'Hide side trips' : `+${otherSideCityCount} side trip${otherSideCityCount > 1 ? 's' : ''}`}
              </button>
            )}
            {canAddCity && (
              <button
                type="button"
                onClick={() => {
                  setEditingCity(null);
                  setAddCityModalOpen(true);
                }}
                className="px-2.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border border-dashed border-slate-300 bg-white text-slate-600 hover:border-teal-600 hover:text-teal-700 inline-flex items-center gap-1 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                City
              </button>
            )}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main
        className="flex-1 w-full min-w-0 px-4 pt-3"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {activeTab === 'itinerary' && currentTraveler && (
          itineraryOverview ? (
            <Suspense
              fallback={
                <div className="py-12 text-center text-xs text-slate-500">
                  Loading trip overview…
                </div>
              }
            >
              <TripOverviewView
                cities={tripData.cities}
                stays={tripData.stays}
                items={tripData.itineraryItems}
                flights={tripData.flights}
                travelDays={tripData.travelDays ?? []}
                travelers={tripData.travelers}
                currentTravelerId={currentTraveler.id}
                todayIso={todayIso}
                canEdit={canAddCity}
                onOpenCity={(cityId) => {
                  setActiveCityId(cityId);
                  setItineraryOverview(false);
                  setFocusedPlanRequest(null);
                }}
                onOpenPlan={(item) => {
                  if (item.city_id !== null) {
                    if (!myCities.some((c) => c.id === item.city_id)) {
                      setShowAllSideCities(true);
                    }
                    setActiveCityId(item.city_id);
                    setItineraryOverview(false);
                    setFocusedPinKey(null);
                    setFocusedPlanRequest({ itemId: item.id, nonce: Date.now() });
                  } else if (canAddCity) {
                    setEditingItem(item);
                    setPlanDefaultCityId(item.city_id);
                    setPlanDefaultDate(item.item_date);
                    setPlanModalOpen(true);
                  }
                }}
                onEditPlan={(item) => {
                  setEditingItem(item);
                  setPlanDefaultCityId(item.city_id);
                  setPlanDefaultDate(item.item_date);
                  setPlanModalOpen(true);
                }}
                onOpenFlights={() => {
                  setStaysOverview(true);
                  setStaysSectionRequest({ section: 'flights', nonce: Date.now() });
                  setActiveTab('stays');
                }}
                onAddTravelDay={(suggestedDate) => {
                  setEditingTravelDay(null);
                  setTravelDayInitialDate(suggestedDate);
                  setTravelDaySuggestedTitle('');
                  setTravelDaySuggestedIcon(null);
                  setTravelDayModalOpen(true);
                }}
                onOpenTravelDay={handleOpenTravelDay}
                onReorderDayEntries={handleReorderDayEntries}
              />
            </Suspense>
          ) : (
            <ItineraryView
              city={activeCity}
              cities={tripData.cities}
              items={tripData.itineraryItems}
              travelers={tripData.travelers}
              currentTravelerId={currentTraveler.id}
              todayIso={todayIso}
              todayCityName={todayCity?.name ?? null}
              canEditCity={canAddCity}
              focusedPlanRequest={focusedPlanRequest}
              onFocusedPlanHandled={() => setFocusedPlanRequest(null)}
              onJumpToToday={() => {
                if (todayCity) {
                  setActiveCityId(todayCity.id);
                  setFocusedPlanRequest(null);
                }
              }}
              onSwitchCity={(cityId) => {
                setActiveCityId(cityId);
                setItineraryOverview(false);
                setFocusedPinKey(null);
                setFocusedPlanRequest(null);
              }}
              onEditCity={(cityToEdit) => {
                setEditingCity(cityToEdit);
                setAddCityModalOpen(true);
              }}
              onAddClick={() => {
                setEditingItem(null);
                setPlanDefaultCityId(activeCity.id);
                setPlanDefaultDate(null);
                setPlanModalOpen(true);
              }}
              onEditClick={(item) => {
                setEditingItem(item);
                setPlanDefaultCityId(item.city_id);
                setPlanDefaultDate(item.item_date);
                setPlanModalOpen(true);
              }}
              onDeleteClick={(item) => {
                void handleDeletePlan(item);
              }}
              onToggleRsvp={handleToggleRsvp}
              onOpenOnMap={(item, locationIndex = 0) => {
                if (item.city_id !== null) {
                  setActiveCityId(item.city_id);
                }
                setFocusedPinKey(getLocationPinKey(item.id, locationIndex));
                setActiveTab('map');
              }}
              onMoveLocation={(item, locationIndex) => {
                setMovingLocationTarget({ itemId: item.id, locationIndex });
              }}
              onReorderItems={handleReorderItinerary}
            />
          )
        )}

        {activeTab === 'map' && currentTraveler && (
          <Suspense
            fallback={
              <div className="h-[420px] rounded-3xl bg-white border border-slate-200 flex items-center justify-center text-xs text-slate-500">
                Loading interactive map…
              </div>
            }
          >
            <CityMapView
              city={activeCity}
              stays={tripData.stays}
              items={tripData.itineraryItems}
              travelers={tripData.travelers}
              checkIns={tripData.checkIns ?? []}
              currentTravelerId={currentTraveler.id}
              focusedPinKey={focusedPinKey}
              onSaveCheckIn={handleSaveCheckIn}
              onMarkCheckInLeft={handleMarkCheckInLeft}
              onClearCheckIn={handleClearCheckIn}
            />
          </Suspense>
        )}

        {activeTab === 'stays' && currentTraveler && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-xs text-slate-500">
                Loading stays &amp; flights…
              </div>
            }
          >
            <StaysFlightsView
              city={activeCity}
              cities={barCities}
              allCities={tripData.cities}
              showAllTrip={staysOverview}
              stays={tripData.stays}
              flights={tripData.flights}
              travelers={tripData.travelers}
              currentTravelerId={currentTraveler.id}
              canEdit={canAddCity}
              sectionRequest={staysSectionRequest}
              onSelectCity={(cityId) => {
                setActiveCityId(cityId);
                setStaysOverview(false);
              }}
              onOpenStayOnMap={(stay) => {
                setActiveCityId(stay.city_id);
                setStaysOverview(false);
                setFocusedPinKey(`stay-${stay.id}`);
                setActiveTab('map');
              }}
              onSaveStay={handleSaveStay}
              onDeleteStay={handleDeleteStay}
              onSaveFlight={handleSaveFlight}
              onDeleteFlight={handleDeleteFlight}
            />
          </Suspense>
        )}

        {activeTab === 'docs' && currentTraveler && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-xs text-slate-500">
                Loading docs &amp; checklists…
              </div>
            }
          >
            <DocsView
              docs={tripData.docs}
              travelers={tripData.travelers}
              currentTraveler={currentTraveler}
              todayIso={todayIso}
              sectionRequest={docsSectionRequest}
              onNotify={showSuccessNotice}
              onToggleDoc={handleToggleDoc}
              onSaveTicket={handleSaveTicket}
              onDeleteTicket={handleDeleteTicket}
              onAddShopping={handleAddShopping}
              onDeleteShopping={handleDeleteShopping}
            />
          </Suspense>
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <nav
        aria-label="Primary navigation"
        className={`fixed bottom-0 inset-x-0 mx-auto w-full max-w-lg bg-white/95 backdrop-blur border-t border-slate-200 px-2 pt-2 grid gap-1 z-30 ${
          currentTraveler ? 'grid-cols-5' : 'grid-cols-4'
        }`}
        style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
      >
        {(
          [
            ['itinerary', 'Itinerary', Calendar],
            ['map', 'Map', MapIcon],
            ['stays', 'Stays', Building2],
            ['docs', 'Docs', FileText]
          ] as const
        ).map(([id, label, Icon]) => {
          const active = activeTab === id;
          const reminderBadgeCount = id === 'docs' ? actionableReminders.length : 0;
          const checkInBadgeCount = id === 'map' ? activeHereCheckInCount : 0;
          const badgeCount = reminderBadgeCount || checkInBadgeCount;
          const badgeColorClass =
            id === 'map'
              ? 'bg-emerald-600'
              : hasUrgentReminder
                ? 'bg-red-600'
                : 'bg-amber-600';
          const ariaLabel =
            reminderBadgeCount > 0
              ? `${label} (${reminderBadgeCount} due reminders)`
              : checkInBadgeCount > 0
                ? `${label} (${checkInBadgeCount} active check-${checkInBadgeCount === 1 ? 'in' : 'ins'} in ${activeCity.name})`
                : label;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-label={ariaLabel}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center gap-0.5 py-1 rounded-xl text-[11px] font-semibold transition ${
                active ? 'text-teal-700 bg-teal-50/70' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <span className="relative inline-flex">
                <Icon className="w-5 h-5" />
                {badgeCount > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full text-[10px] font-bold leading-none flex items-center justify-center text-white shadow-xs ${badgeColorClass}`}
                  >
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </span>
              <span>{label}</span>
            </button>
          );
        })}
        {currentTraveler && (
          <button
            type="button"
            onClick={() => setAssistantOpen(true)}
            aria-label="Open AI Trip Assistant"
            title="Talk to Trip Assistant (Gemini)"
            className="flex flex-col items-center gap-0.5 py-1 rounded-xl text-[11px] font-semibold bg-teal-700 hover:bg-teal-800 active:scale-95 text-white shadow-xs transition"
          >
            <Sparkles className="w-5 h-5" />
            <span>Assistant</span>
          </button>
        )}
      </nav>

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {/* Offline Global Search Modal */}
        {searchOpen && (
          <SearchModal
            tripData={tripData}
            onSelectResult={handleSelectSearchResult}
            onClose={() => setSearchOpen(false)}
          />
        )}

        {/* Add / Edit Itinerary Plan Modal */}
        {planModalOpen && currentTraveler && (
          <PlanModal
            cities={tripData.cities}
            defaultCityId={planDefaultCityId}
            defaultDate={planDefaultDate}
            travelers={tripData.travelers}
            currentTravelerId={currentTraveler.id}
            editingItem={editingItem}
            onClose={() => {
              const shouldReturnToAssistant = returnToAssistantAfterModal === 'plan';
              setPlanModalOpen(false);
              setEditingItem(null);
              setPlanDefaultDate(null);
              if (shouldReturnToAssistant) {
                setReturnToAssistantAfterModal(null);
                setAssistantOpen(true);
              }
            }}
            onSave={handleSavePlan}
            onDelete={handleDeletePlan}
          />
        )}

        {/* Move Location to Existing or New Plan Modal */}
        {movingLocationTarget && currentTraveler && (() => {
          const sourceItem = tripData.itineraryItems.find((it) => it.id === movingLocationTarget.itemId);
          if (!sourceItem) return null;
          return (
            <MoveLocationModal
              key={`${sourceItem.id}-${movingLocationTarget.locationIndex}`}
              sourceItem={sourceItem}
              locationIndex={movingLocationTarget.locationIndex}
              cities={tripData.cities}
              items={tripData.itineraryItems}
              travelers={tripData.travelers}
              currentTravelerId={currentTraveler.id}
              onClose={() => setMovingLocationTarget(null)}
              onConfirm={handleMoveLocation}
            />
          );
        })()}

        {/* Add / Edit City Modal */}
        {addCityModalOpen && currentTraveler && (
          <AddCityModal
            existingCities={tripData.cities}
            travelers={tripData.travelers}
            currentTravelerId={currentTraveler.id}
            editingCity={editingCity}
            canDelete={canAddCity}
            cityStayCount={
              editingCity ? tripData.stays.filter((s) => s.city_id === editingCity.id).length : 0
            }
            cityPlanCount={
              editingCity
                ? tripData.itineraryItems.filter((it) => it.city_id === editingCity.id).length
                : 0
            }
            onClose={() => {
              setAddCityModalOpen(false);
              setEditingCity(null);
            }}
            onSave={handleSaveCity}
            onDelete={handleDeleteCity}
          />
        )}

        {/* Add / Edit Travel Day Card Modal */}
        {travelDayModalOpen && currentTraveler && (
          <TravelDayModal
            cities={tripData.cities}
            existingTravelDays={tripData.travelDays ?? []}
            travelers={tripData.travelers}
            currentTravelerId={currentTraveler.id}
            editingTravelDay={editingTravelDay}
            initialDate={travelDayInitialDate}
            suggestedTitle={travelDaySuggestedTitle}
            suggestedIcon={travelDaySuggestedIcon}
            items={tripData.itineraryItems}
            onClose={() => {
              const shouldReturnToAssistant = returnToAssistantAfterModal === 'travel_day';
              setTravelDayModalOpen(false);
              setEditingTravelDay(null);
              setTravelDayInitialDate(null);
              setTravelDaySuggestedTitle('');
              setTravelDaySuggestedIcon(null);
              if (shouldReturnToAssistant) {
                setReturnToAssistantAfterModal(null);
                setAssistantOpen(true);
              }
            }}
            onSave={handleSaveTravelDay}
            onDelete={handleDeleteTravelDay}
            onAddPlanForDate={(dateIso) => {
              setTravelDayModalOpen(false);
              setReturnToAssistantAfterModal(null);
              setEditingItem(null);
              setPlanDefaultCityId(null);
              setPlanDefaultDate(dateIso);
              setPlanModalOpen(true);
            }}
            onEditPlan={(item) => {
              setTravelDayModalOpen(false);
              setReturnToAssistantAfterModal(null);
              setEditingItem(item);
              setPlanDefaultCityId(item.city_id);
              setPlanDefaultDate(item.item_date);
              setPlanModalOpen(true);
            }}
          />
        )}

        {/* AI Trip Assistant Modal */}
        {assistantOpen && currentTraveler && (
          <TripAssistantModal
            tripData={tripData}
            currentTraveler={currentTraveler}
            activeCity={activeCity}
            activeTab={activeTab}
            todayIso={todayIso}
            isOnline={isOnline}
            previewMode={previewMode}
            messages={assistantMessages}
            setMessages={setAssistantMessages}
            onExecuteAction={handleExecuteAssistantAction}
            onEditSavedItem={handleEditSavedAssistantItem}
            onEditSavedTravelDay={handleEditSavedAssistantTravelDay}
            onClose={() => setAssistantOpen(false)}
          />
        )}

        {/* Theme Picker Modal */}
        {themeModalOpen && (
          <ThemePickerModal
            currentTheme={themeId}
            onSelectTheme={(next) => {
              setThemeId(next);
              applyTheme(next);
            }}
            onClose={() => setThemeModalOpen(false)}
          />
        )}

        {/* Offline Currency Converter Modal */}
        {currencyModalOpen && (
          <CurrencyModal
            city={activeCity}
            onClose={() => setCurrencyModalOpen(false)}
          />
        )}

        {/* Account & Password Modal */}
        {accountModalOpen && currentTraveler && (
          <AccountModal
            traveler={currentTraveler}
            travelers={tripData.travelers}
            accountEmail={activeEmail}
            previewMode={previewMode}
            useRemote={useRemote}
            hasLiveSession={hasLiveSession}
            isOnline={isOnline}
            pendingCount={pendingCount}
            onChangeTravelerRole={handleChangeTravelerRole}
            onSignOut={handleSignOut}
            onPasswordUpdated={() => showSuccessNotice('Password updated!')}
            onClose={() => setAccountModalOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
}
