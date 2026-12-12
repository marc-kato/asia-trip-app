import { useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  Building2,
  Calendar,
  CloudOff,
  FileText,
  LogOut,
  Map as MapIcon,
  RefreshCw,
  Wifi
} from 'lucide-react';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  addItineraryItem,
  addShoppingItem,
  deleteItineraryItem,
  fetchTripData,
  flushPendingMutations,
  saveStay,
  toggleDocCheck,
  updateItineraryItem,
  type NewItineraryInput,
  type NewStayInput
} from './lib/tripService';
import type { TripData } from './data/fallbackSeed';
import type { DocItem, ItineraryItem } from './data/types';
import { AuthGate } from './components/AuthGate';
import { ItineraryView } from './components/ItineraryView';
import { PlanModal } from './components/PlanModal';
import { CityMapView } from './components/CityMapView';
import { StaysFlightsView } from './components/StaysFlightsView';
import { DocsView } from './components/DocsView';

type AppTab = 'itinerary' | 'map' | 'stays' | 'docs';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authChecked, setAuthChecked] = useState(!isSupabaseConfigured);
  const [previewMode, setPreviewMode] = useState(false);

  const [tripData, setTripData] = useState<TripData | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('itinerary');
  const [activeCityId, setActiveCityId] = useState<number>(2); // Default to Hong Kong or first city
  const [previewTravelerId, setPreviewTravelerId] = useState<number>(1);
  const [focusedPinKey, setFocusedPinKey] = useState<string | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ItineraryItem | null>(null);

  const useRemote = Boolean(isSupabaseConfigured && session && !previewMode);

  // Track Supabase Auth session
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthChecked(true);
    });
    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => subscription.unsubscribe();
  }, []);

  const refreshData = useCallback(async () => {
    setSyncing(true);
    const result = await fetchTripData(useRemote);
    setTripData(result.data);
    setPendingCount(result.pendingCount);
    if (result.data.cities.length > 0 && !result.data.cities.some((c) => c.id === activeCityId)) {
      setActiveCityId(result.data.cities[0].id);
    }
    setSyncing(false);
  }, [useRemote, activeCityId]);

  // Initial load once authorized or in preview mode
  useEffect(() => {
    if (session || previewMode) {
      refreshData();
    }
  }, [session, previewMode, refreshData]);

  // Listen for online/offline events & auto-flush pending writes on reconnect
  useEffect(() => {
    const onOnline = async () => {
      setIsOnline(true);
      if (useRemote) {
        await flushPendingMutations();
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
  }, [useRemote, refreshData]);

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-500">
        Loading Asia 2027…
      </div>
    );
  }

  if (!session && !previewMode) {
    return <AuthGate onEnterPreview={() => setPreviewMode(true)} />;
  }

  if (!tripData || tripData.cities.length === 0) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-center text-sm text-slate-600">
        Loading your trip data…
      </div>
    );
  }

  // Resolve signed-in traveler profile (or selected preview traveler)
  const signedInTraveler =
    session?.user.email
      ? tripData.travelers.find((t) => t.email?.toLowerCase() === session.user.email?.toLowerCase())
      : undefined;
  const currentTraveler =
    signedInTraveler ?? tripData.travelers.find((t) => t.id === previewTravelerId) ?? tripData.travelers[0];

  const activeCity = tripData.cities.find((c) => c.id === activeCityId) ?? tripData.cities[0];

  async function handleSavePlan(input: NewItineraryInput, editId: number | null) {
    if (!tripData) return;
    if (editId !== null) {
      const { nextData, queued } = await updateItineraryItem(editId, input, tripData, useRemote);
      setTripData(nextData);
      if (queued) setPendingCount((c) => c + 1);
    } else {
      const { nextData, queued } = await addItineraryItem(input, tripData, useRemote);
      setTripData(nextData);
      if (queued) setPendingCount((c) => c + 1);
    }
  }

  async function handleDeletePlan(item: ItineraryItem) {
    if (!tripData) return;
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    const { nextData, queued } = await deleteItineraryItem(item.id, tripData, useRemote);
    setTripData(nextData);
    if (queued) setPendingCount((c) => c + 1);
  }

  async function handleSaveStay(input: NewStayInput, editId: number | null) {
    if (!tripData) return;
    const { nextData, queued } = await saveStay(input, editId, tripData, useRemote);
    setTripData(nextData);
    if (queued) setPendingCount((c) => c + 1);
  }

  async function handleToggleDoc(doc: DocItem) {
    if (!tripData || !currentTraveler) return;
    const { nextData, queued } = await toggleDocCheck(doc, currentTraveler.id, tripData, useRemote);
    setTripData(nextData);
    if (queued) setPendingCount((c) => c + 1);
  }

  async function handleAddShopping(title: string) {
    if (!tripData) return;
    const { nextData, queued } = await addShoppingItem(title, tripData, useRemote);
    setTripData(nextData);
    if (queued) setPendingCount((c) => c + 1);
  }

  async function handleSignOut() {
    if (supabase && session) {
      await supabase.auth.signOut();
    }
    setPreviewMode(false);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col max-w-lg mx-auto border-x border-slate-200/70">
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 px-4 pt-3 pb-2.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900 leading-tight">Asia 2027</h1>
            <p className="text-[11px] text-slate-500">
              {previewMode ? 'Local Preview Mode' : `Signed in as ${currentTraveler?.display_name ?? 'Traveler'}`}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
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
              onClick={refreshData}
              disabled={syncing}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                !isOnline
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : pendingCount > 0
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
              title="Tap to sync latest trip data"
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
              onClick={handleSignOut}
              aria-label="Sign out"
              className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* City Switcher Pills */}
        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {tripData.cities.map((c) => {
            const active = c.id === activeCity.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setActiveCityId(c.id);
                  setFocusedPinKey(null);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                  active
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                {c.name}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-4 pt-3">
        {activeTab === 'itinerary' && currentTraveler && (
          <ItineraryView
            city={activeCity}
            items={tripData.itineraryItems}
            travelers={tripData.travelers}
            currentTravelerId={currentTraveler.id}
            onAddClick={() => {
              setEditingItem(null);
              setPlanModalOpen(true);
            }}
            onEditClick={(item) => {
              setEditingItem(item);
              setPlanModalOpen(true);
            }}
            onDeleteClick={handleDeletePlan}
            onOpenOnMap={(item) => {
              setFocusedPinKey(`item-${item.id}`);
              setActiveTab('map');
            }}
          />
        )}

        {activeTab === 'map' && (
          <CityMapView
            city={activeCity}
            stays={tripData.stays}
            items={tripData.itineraryItems}
            travelers={tripData.travelers}
            focusedPinKey={focusedPinKey}
          />
        )}

        {activeTab === 'stays' && (
          <StaysFlightsView
            city={activeCity}
            stays={tripData.stays}
            flights={tripData.flights}
            travelers={tripData.travelers}
            onSaveStay={handleSaveStay}
          />
        )}

        {activeTab === 'docs' && currentTraveler && (
          <DocsView
            city={activeCity}
            docs={tripData.docs}
            currentTravelerId={currentTraveler.id}
            onToggleDoc={handleToggleDoc}
            onAddShopping={handleAddShopping}
          />
        )}
      </main>

      {/* Bottom Tab Navigation */}
      <nav className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-lg bg-white/95 backdrop-blur border-t border-slate-200 px-2 py-2 grid grid-cols-4 z-30">
        {(
          [
            ['itinerary', 'Itinerary', Calendar],
            ['map', 'Map', MapIcon],
            ['stays', 'Stays', Building2],
            ['docs', 'Docs', FileText]
          ] as const
        ).map(([id, label, Icon]) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex flex-col items-center gap-0.5 py-1 rounded-xl text-[11px] font-semibold transition ${
                active ? 'text-teal-700 bg-teal-50/70' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Add / Edit Itinerary Plan Modal */}
      {planModalOpen && currentTraveler && (
        <PlanModal
          cities={tripData.cities}
          defaultCityId={activeCity.id}
          travelers={tripData.travelers}
          currentTravelerId={currentTraveler.id}
          editingItem={editingItem}
          onClose={() => {
            setPlanModalOpen(false);
            setEditingItem(null);
          }}
          onSave={handleSavePlan}
        />
      )}
    </div>
  );
}
