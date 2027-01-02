import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Calendar,
  CheckCircle2,
  CloudOff,
  Coins,
  FileText,
  Luggage,
  Map as MapIcon,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Wifi,
  X
} from 'lucide-react';
import type { PlaceResult } from './lib/placeSearch';
import { applyTheme, getSavedTheme, type ThemeId } from './lib/theme';
import { formatReminderTime, getActionableDocReminders } from './lib/docReminders';
import type { AssistantAction, AssistantChatMessage } from './lib/assistantService';
import type { TripSearchResult } from './lib/tripSearch';
import { getLocationPinKey } from './lib/itineraryLocations';
import type { City, ItineraryItem, TransitMode, TravelDay } from './data/types';
import { AuthGate } from './components/AuthGate';
import { ItineraryView } from './components/ItineraryView';
import type { StaysSectionTab } from './components/StaysFlightsView';
import type { DocsSectionTab } from './components/DocsView';
import type { OpenTravelDayRequest } from './components/TripOverviewView';
import { UpdateBanner } from './components/UpdateBanner';
import { useAppUpdate } from './lib/useAppUpdate';
import {
  buildArrivingAtIso,
  clampEtaMinutes,
  formatEtaMinutes,
  getCheckInState
} from './lib/checkIns';
import { useCheckInClock } from './hooks/useCheckInClock';
import { useToastNotifications } from './hooks/useToastNotifications';
import { getLocalTodayIso, useTripSessionAndSync } from './hooks/useTripSessionAndSync';
import { useTripMutations } from './hooks/useTripMutations';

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

const ASSISTANT_CHAT_STORAGE_KEY = 'asia-2027-assistant-chat-v1';
const MAX_PERSISTED_ASSISTANT_MESSAGES = 30;

function loadPersistedAssistantMessages(ownerKey: string): AssistantChatMessage[] {
  try {
    const raw = sessionStorage.getItem(ASSISTANT_CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { ownerKey?: unknown; messages?: unknown };
    if (parsed.ownerKey !== ownerKey || !Array.isArray(parsed.messages)) return [];
    return (parsed.messages as AssistantChatMessage[]).map((msg) =>
      msg.actions
        ? {
            ...msg,
            actions: msg.actions.map((card) => ({
              ...card,
              status: card.status === 'applying' ? 'pending' : card.status,
              undoFn: undefined,
              undoLabel: undefined
            }))
          }
        : msg
    );
  } catch {
    return [];
  }
}

function savePersistedAssistantMessages(ownerKey: string, messages: AssistantChatMessage[]): void {
  try {
    if (messages.length === 0) {
      sessionStorage.removeItem(ASSISTANT_CHAT_STORAGE_KEY);
      return;
    }
    const trimmed = messages.slice(-MAX_PERSISTED_ASSISTANT_MESSAGES).map((msg) =>
      msg.actions
        ? {
            ...msg,
            actions: msg.actions.map((card) => {
              const { undoFn: _fn, undoLabel: _label, ...serializableCard } = card;
              void _fn;
              void _label;
              return {
                ...serializableCard,
                status: serializableCard.status === 'applying' ? 'pending' : serializableCard.status
              };
            })
          }
        : msg
    );
    sessionStorage.setItem(
      ASSISTANT_CHAT_STORAGE_KEY,
      JSON.stringify({ ownerKey, messages: trimmed })
    );
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

function clearPersistedAssistantMessages(): void {
  try {
    sessionStorage.removeItem(ASSISTANT_CHAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('itinerary');
  const [mapEverOpened, setMapEverOpened] = useState(false);
  const [activeCityId, setActiveCityId] = useState<number | null>(null);
  const activeCityIdRef = useRef<number | null>(null);
  const [allTripOverview, setAllTripOverview] = useState<boolean>(false);
  const [previewTravelerId, setPreviewTravelerId] = useState<number>(1);
  const [focusedPinKey, setFocusedPinKey] = useState<string | null>(null);
  const [focusedPlanRequest, setFocusedPlanRequest] = useState<{
    itemId: number;
    nonce: number;
  } | null>(null);
  const [jumpToTodayNonce, setJumpToTodayNonce] = useState<number>(0);
  const [staysSectionRequest, setStaysSectionRequest] = useState<{
    section: StaysSectionTab;
    nonce: number;
  } | null>(null);
  const [docsSectionRequest, setDocsSectionRequest] = useState<{
    section: DocsSectionTab;
    nonce: number;
  } | null>(null);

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
  const [currencyModalOpen, setCurrencyModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<AssistantChatMessage[]>([]);
  const restoredAssistantOwnerRef = useRef<string | null>(null);
  const [returnToAssistantAfterModal, setReturnToAssistantAfterModal] = useState<
    'plan' | 'travel_day' | null
  >(null);
  const [themeId, setThemeId] = useState<ThemeId>(() => getSavedTheme());
  const appUpdate = useAppUpdate();

  const {
    toastError,
    toastNotice,
    setToastError,
    setToastNotice,
    showErrorNotice,
    showSuccessNotice,
    clearToasts
  } = useToastNotifications();

  const handleResetUiState = useCallback(() => {
    setMapEverOpened(false);
    setPlanModalOpen(false);
    setEditingItem(null);
    setMovingLocationTarget(null);
    setAddCityModalOpen(false);
    setEditingCity(null);
    setTravelDayModalOpen(false);
    setEditingTravelDay(null);
    setAccountModalOpen(false);
    setCurrencyModalOpen(false);
    setSearchOpen(false);
    setAssistantOpen(false);
    setAssistantMessages([]);
    restoredAssistantOwnerRef.current = null;
    clearPersistedAssistantMessages();
    setActiveCityId(null);
    setAllTripOverview(false);
  }, []);

  const {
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
  } = useTripSessionAndSync({
    activeTab,
    activeCityIdRef,
    onSelectCityId: setActiveCityId,
    onResetUi: handleResetUiState,
    showErrorNotice,
    clearToasts
  });

  useEffect(() => {
    if (activeTab === 'map') {
      setMapEverOpened(true);
    }
  }, [activeTab]);

  useEffect(() => {
    activeCityIdRef.current = activeCityId;
  }, [activeCityId]);

  // Reset scroll to the top when switching tabs, cities, or All Trip overview
  // (unless jumping to a specific plan in a city itinerary)
  useLayoutEffect(() => {
    if (activeTab === 'itinerary' && !allTripOverview && focusedPlanRequest) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, activeCityId, allTripOverview]);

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

  // Resolve signed-in traveler profile (auth_user_id first, then email)
  const activeAuthUserId = session?.user.id ?? (!isOnline ? offlineAuth?.userId ?? null : null);
  const activeEmail = session?.user.email ?? (!isOnline ? offlineAuth?.email ?? null : null);
  const signedInTraveler = tripData
    ? (activeAuthUserId ? tripData.travelers.find((t) => t.auth_user_id === activeAuthUserId) : undefined) ??
      (activeEmail
        ? tripData.travelers.find((t) => t.email?.toLowerCase() === activeEmail.trim().toLowerCase())
        : undefined)
    : undefined;

  const currentTraveler = tripData
    ? previewMode
      ? (tripData.travelers.find((t) => t.id === previewTravelerId) ?? tripData.travelers[0])
      : signedInTraveler
    : undefined;

  const assistantOwnerKey = currentTraveler
    ? previewMode
      ? `preview:${currentTraveler.id}`
      : `user:${activeAuthUserId ?? currentTraveler.id}`
    : null;

  useEffect(() => {
    if (!assistantOwnerKey) return;
    if (restoredAssistantOwnerRef.current === assistantOwnerKey) return;
    restoredAssistantOwnerRef.current = assistantOwnerKey;
    setAssistantMessages(loadPersistedAssistantMessages(assistantOwnerKey));
  }, [assistantOwnerKey]);

  useEffect(() => {
    if (!assistantOwnerKey || restoredAssistantOwnerRef.current !== assistantOwnerKey) return;
    savePersistedAssistantMessages(assistantOwnerKey, assistantMessages);
  }, [assistantOwnerKey, assistantMessages]);

  const {
    handleSavePlan,
    handleDeletePlan,
    handleMoveLocation,
    handleReorderItinerary,
    handleReorderDayEntries,
    handleSaveStay,
    handleDeleteStay,
    handleSaveFlight,
    handleDeleteFlight,
    handleSaveTransportBooking,
    handleDeleteTransportBooking,
    handleToggleRsvp,
    handleToggleDoc,
    handleAddShopping,
    handleDeleteShopping,
    handleSaveTicket,
    handleDeleteTicket,
    handleChangeTravelerRole,
    handleAddTraveler,
    handleSaveCity,
    handleDeleteCity,
    handleSaveTravelDay,
    handleDeleteTravelDay,
    handleSaveCheckIn,
    handleClearCheckIn
  } = useTripMutations({
    tripDataRef,
    useRemote,
    currentTraveler,
    activeCityId,
    commitMutation,
    syncPendingCount,
    showErrorNotice,
    showSuccessNotice,
    onCityCreated: (newCity) => {
      setActiveCityId(newCity.id);
      setAllTripOverview(false);
    },
    onActiveCityDeleted: (fallbackCityId) => {
      setActiveCityId(fallbackCityId);
    }
  });

  const checkInNowMs = useCheckInClock(tripData?.checkIns ?? []);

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
              onClick={handleSignOut}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
            >
              Sign Out
            </button>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition"
            >
              Retry Sync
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
              onClick={handleSignOut}
              className="flex-1 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
            >
              Sign Out
            </button>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition"
            >
              Retry Sync
            </button>
          </div>
        </div>
      </main>
    );
  }

  const activeCity =
    (activeCityId !== null ? tripData.cities.find((c) => c.id === activeCityId) : undefined) ??
    tripData.cities[0];

  function handleOpenTravelDay(req: OpenTravelDayRequest) {
    setEditingTravelDay(req.travelDay);
    setTravelDayInitialDate(req.dateIso);
    setTravelDaySuggestedTitle(req.suggestedTitle);
    setTravelDaySuggestedIcon(req.suggestedIcon);
    setTravelDayModalOpen(true);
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
        onNavigate: ({ tab, section, cityId, itemId, showOverview: nextOverview }) => {
          const targetTab = tab ?? activeTab;
          if (cityId !== undefined) {
            if (!myCities.some((c) => c.id === cityId)) {
              setShowAllSideCities(true);
            }
            setActiveCityId(cityId);
            setAllTripOverview(false);
          }
          if (nextOverview !== undefined) {
            setAllTripOverview(nextOverview);
          }
          if (section && targetTab === 'stays') {
            setStaysSectionRequest({ section, nonce: Date.now() });
          }
          if (itemId !== undefined) {
            const latest = tripDataRef.current;
            const targetItem = latest?.itineraryItems.find((it) => it.id === itemId);
            if (targetItem) {
              if (targetItem.city_id !== null) {
                setActiveCityId(targetItem.city_id);
                setAllTripOverview(false);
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
        setAllTripOverview(false);
        setFocusedPinKey(null);
        setFocusedPlanRequest({ itemId: item.id, nonce: Date.now() });
      } else {
        setAllTripOverview(true);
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
      setAllTripOverview(false);
      setStaysSectionRequest({ section: 'stays', nonce: Date.now() });
      setActiveTab('stays');
      return;
    }

    if (result.kind === 'flight') {
      setAllTripOverview(true);
      setStaysSectionRequest({ section: 'flights', nonce: Date.now() });
      setActiveTab('stays');
      return;
    }

    if (result.kind === 'transport' && result.transport) {
      handleOpenTransportBooking(result.transport);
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
      setAllTripOverview(true);
      setFocusedPlanRequest(null);
      setActiveTab('itinerary');
    }
  }

  function handleOpenTransportBooking(booking: { city_id: number | null }) {
    if (booking.city_id !== null) {
      if (!myCities.some((c) => c.id === booking.city_id)) {
        setShowAllSideCities(true);
      }
      setActiveCityId(booking.city_id);
      setAllTripOverview(false);
    } else {
      setAllTripOverview(true);
    }
    setStaysSectionRequest({ section: 'transport', nonce: Date.now() });
    setActiveTab('stays');
  }

  async function handleQuickCheckIn(input: {
    city_id: number;
    place_name: string;
    lat: number;
    lng: number;
    etaMinutes?: number | null;
  }) {
    if (!currentTraveler) return;
    const eta =
      typeof input.etaMinutes === 'number' && input.etaMinutes > 0
        ? clampEtaMinutes(input.etaMinutes)
        : null;
    const err = await handleSaveCheckIn({
      traveler_id: currentTraveler.id,
      city_id: input.city_id,
      place_name: input.place_name,
      lat: input.lat,
      lng: input.lng,
      status: 'here',
      arriving_at: eta !== null ? buildArrivingAtIso(eta) : null,
      expires_at: null,
      note: null
    });
    if (err) {
      showErrorNotice(err);
    } else if (eta !== null) {
      showSuccessNotice(`On the way to ${input.place_name} (~${formatEtaMinutes(eta)})`);
    } else {
      showSuccessNotice(`Checked in at ${input.place_name}!`);
    }
  }

  async function handleQuickClearCheckIn() {
    const err = await handleClearCheckIn();
    if (err) {
      showErrorNotice(err);
    } else {
      showSuccessNotice('Check-in cleared.');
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

  function handleOpenSavedAssistantTransportBooking(bookingId: number) {
    const latest = tripDataRef.current;
    const booking = (latest?.transportBookings ?? []).find((tb) => tb.id === bookingId) ?? null;
    if (!booking) {
      showErrorNotice('That transit booking no longer exists.');
      return;
    }
    setAssistantOpen(false);
    handleOpenTransportBooking(booking);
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
    (activeTab === 'itinerary' || activeTab === 'stays') && allTripOverview;

  // Count active (On the way or Here) check-ins in the active city to badge the Map tab
  const activeHereCheckInCount = (tripData.checkIns ?? []).filter((ci) => {
    if (ci.city_id !== null && ci.city_id !== activeCity.id) return false;
    return getCheckInState(ci, checkInNowMs).isActive;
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
              title="Open account & theme settings"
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
              aria-label={
                !isOnline
                  ? 'Offline — tap to retry sync'
                  : pendingCount > 0
                    ? `${pendingCount} changes pending sync — tap to sync now`
                    : syncing
                      ? 'Syncing trip data'
                      : 'Offline ready — live sync active. Tap to refresh or check for updates'
              }
              className={`inline-flex items-center gap-1 rounded-full text-[11px] font-semibold border transition ${
                !isOnline || pendingCount > 0
                  ? 'px-2 py-1 bg-amber-50 text-amber-800 border-amber-200'
                  : syncing
                    ? 'px-2 py-1 bg-teal-50 text-teal-800 border-teal-200'
                    : 'p-1.5 bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/80'
              }`}
              title={
                !isOnline
                  ? 'Offline · Tap to retry sync'
                  : pendingCount > 0
                    ? `${pendingCount} pending · Tap to sync`
                    : realtimeStatus === 'connected'
                      ? 'Offline Ready · Live sync active · Tap to refresh or check for app updates'
                      : 'Offline Ready · Tap to sync latest trip data and check for app updates'
              }
            >
              {syncing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : isOnline ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <CloudOff className="w-3.5 h-3.5" />
              )}
              {!isOnline
                ? 'Offline'
                : pendingCount > 0
                  ? `${pendingCount} pending`
                  : syncing
                    ? 'Syncing'
                    : null}
            </button>

            <button
              type="button"
              onClick={() => setCurrencyModalOpen(true)}
              aria-label="Open travel converter (currency, weight, length)"
              title={`Travel converter: currency, lb/kg, in/cm (${activeCity.name})`}
              className="p-1.5 rounded-full text-slate-500 hover:text-teal-700 hover:bg-slate-100"
            >
              <Coins className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search trip"
              title="Search plans, hotels, flights, transit & docs (offline)"
              className="p-1.5 rounded-full text-slate-500 hover:text-teal-700 hover:bg-slate-100"
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setAccountModalOpen(true)}
              aria-label="Account, theme, and password settings"
              title="Account, theme, password, or sign out"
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
                  if (showOverviewForActiveTab) {
                    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                    return;
                  }
                  setAllTripOverview(true);
                  setFocusedPlanRequest(null);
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
                    if (active) {
                      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                      return;
                    }
                    if (activeTab === 'stays' || activeTab === 'itinerary') {
                      setAllTripOverview(false);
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
          allTripOverview ? (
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
                transportBookings={tripData.transportBookings ?? []}
                travelDays={tripData.travelDays ?? []}
                travelers={tripData.travelers}
                currentTravelerId={currentTraveler.id}
                todayIso={todayIso}
                canEdit={canAddCity}
                onOpenCity={(cityId) => {
                  setActiveCityId(cityId);
                  setAllTripOverview(false);
                  setFocusedPlanRequest(null);
                }}
                onOpenPlan={(item) => {
                  if (item.city_id !== null) {
                    if (!myCities.some((c) => c.id === item.city_id)) {
                      setShowAllSideCities(true);
                    }
                    setActiveCityId(item.city_id);
                    setAllTripOverview(false);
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
                  setAllTripOverview(true);
                  setStaysSectionRequest({ section: 'flights', nonce: Date.now() });
                  setActiveTab('stays');
                }}
                onOpenTransport={handleOpenTransportBooking}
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
              stays={tripData.stays}
              flights={tripData.flights}
              transportBookings={tripData.transportBookings ?? []}
              checkIns={tripData.checkIns ?? []}
              travelers={tripData.travelers}
              currentTravelerId={currentTraveler.id}
              todayIso={todayIso}
              todayCityName={todayCity?.name ?? null}
              canEditCity={canAddCity}
              focusedPlanRequest={focusedPlanRequest}
              jumpToTodayNonce={jumpToTodayNonce}
              onFocusedPlanHandled={() => setFocusedPlanRequest(null)}
              onJumpToToday={() => {
                if (todayCity) {
                  setActiveCityId(todayCity.id);
                  setAllTripOverview(false);
                  setFocusedPlanRequest(null);
                  setJumpToTodayNonce((n) => n + 1);
                }
              }}
              onSwitchCity={(cityId) => {
                setActiveCityId(cityId);
                setAllTripOverview(false);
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
              onOpenFlights={() => {
                setAllTripOverview(false);
                setStaysSectionRequest({ section: 'flights', nonce: Date.now() });
                setActiveTab('stays');
              }}
              onOpenTransport={handleOpenTransportBooking}
              onOpenMapCheckIns={() => {
                setFocusedPinKey(null);
                setActiveTab('map');
              }}
              onQuickCheckIn={handleQuickCheckIn}
              onClearCheckIn={handleQuickClearCheckIn}
              onMoveLocation={(item, locationIndex) => {
                setMovingLocationTarget({ itemId: item.id, locationIndex });
              }}
              onReorderItems={handleReorderItinerary}
            />
          )
        )}

        {(activeTab === 'map' || mapEverOpened) && currentTraveler && (
          <div
            className={activeTab === 'map' ? undefined : 'hidden'}
            aria-hidden={activeTab !== 'map'}
          >
            <Suspense
              fallback={
                <div className="h-[420px] rounded-3xl bg-white border border-slate-200 flex items-center justify-center text-xs text-slate-500">
                  Loading interactive map…
                </div>
              }
            >
              <CityMapView
                isActive={activeTab === 'map'}
                city={activeCity}
                cities={barCities}
                stays={tripData.stays}
                items={tripData.itineraryItems}
                travelers={tripData.travelers}
                checkIns={tripData.checkIns ?? []}
                currentTravelerId={currentTraveler.id}
                todayIso={todayIso}
                focusedPinKey={focusedPinKey}
                onSaveCheckIn={handleSaveCheckIn}
                onClearCheckIn={handleClearCheckIn}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'stays' && currentTraveler && (
          <Suspense
            fallback={
              <div className="py-12 text-center text-xs text-slate-500">
                Loading travel &amp; stays…
              </div>
            }
          >
            <StaysFlightsView
              city={activeCity}
              cities={barCities}
              allCities={tripData.cities}
              showAllTrip={allTripOverview}
              stays={tripData.stays}
              flights={tripData.flights}
              transportBookings={tripData.transportBookings ?? []}
              travelers={tripData.travelers}
              currentTravelerId={currentTraveler.id}
              canEdit={canAddCity}
              sectionRequest={staysSectionRequest}
              onSelectCity={(cityId) => {
                setActiveCityId(cityId);
                setAllTripOverview(false);
              }}
              onOpenStayOnMap={(stay) => {
                setActiveCityId(stay.city_id);
                setAllTripOverview(false);
                setFocusedPinKey(`stay-${stay.id}`);
                setActiveTab('map');
              }}
              onSaveStay={handleSaveStay}
              onDeleteStay={handleDeleteStay}
              onSaveFlight={handleSaveFlight}
              onDeleteFlight={handleDeleteFlight}
              onSaveTransportBooking={handleSaveTransportBooking}
              onDeleteTransportBooking={handleDeleteTransportBooking}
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
            ['stays', 'Travel', Luggage],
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
              onClick={() => {
                if (active) {
                  window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
                } else {
                  setActiveTab(id);
                }
              }}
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
            className="flex flex-col items-center gap-0.5 py-1 rounded-xl text-[11px] font-semibold bg-teal-50/90 hover:bg-teal-100 border border-teal-200/80 active:scale-95 text-teal-800 transition"
          >
            <Sparkles className="w-5 h-5 text-teal-700" />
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
            todayIso={todayIso}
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
              todayIso={todayIso}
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
            onOpenSavedTransportBooking={handleOpenSavedAssistantTransportBooking}
            onClose={() => setAssistantOpen(false)}
          />
        )}

        {/* Offline Currency Converter Modal */}
        {currencyModalOpen && (
          <CurrencyModal
            city={activeCity}
            onClose={() => setCurrencyModalOpen(false)}
          />
        )}

        {/* Account, Theme & Password Modal */}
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
            currentTheme={themeId}
            onSelectTheme={(next) => {
              setThemeId(next);
              applyTheme(next);
            }}
            onAddTraveler={handleAddTraveler}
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
