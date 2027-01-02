import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  Building2,
  Bus,
  Car,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Footprints,
  Lightbulb,
  MapPin,
  Pencil,
  Plane,
  Plus,
  Radio,
  RotateCcw,
  Ship,
  SlidersHorizontal,
  Sparkles,
  ThumbsUp,
  TrainFront,
  Trash2,
  User,
  Users,
  X
} from 'lucide-react';
import type {
  CheckIn,
  City,
  Flight,
  ItemStatus,
  ItineraryItem,
  Stay,
  TransportBooking,
  Traveler
} from '../data/types';
import { useCheckInClock } from '../hooks/useCheckInClock';
import {
  DEFAULT_ON_THE_WAY_MINUTES,
  formatEtaMinutes,
  getCheckInState
} from '../lib/checkIns';
import {
  compareItineraryItems,
  computeReorderedDayUpdates,
  extractShortTimeLabel,
  getEffectiveSortSlot,
  isCustomSorted
} from '../lib/itinerarySort';
import { getCategoryIcon } from '../lib/categoryIcon';
import { getCityStyle } from '../lib/cityColors';
import { getItemLocations } from '../lib/itineraryLocations';
import { filterRecentCityCheckIns } from '../lib/mapPins';
import {
  evaluatePlanHoursSummary,
  usePlaceDetails,
  type PlanHoursSummary
} from '../lib/placeDetails';
import { bookingAppliesToTraveler, TRANSPORT_KIND_META } from '../lib/transportBookings';
import { matchesTravelerSeat } from '../lib/travelerMatch';
import { safeHttpUrl } from '../lib/url';
import { PlaceInsightsBar } from './PlaceInsightsBar';
import { TaxiCardModal, type TaxiCardTarget } from './TaxiCardModal';

interface ItineraryViewProps {
  city: City;
  cities: City[];
  items: ItineraryItem[];
  stays?: Stay[];
  flights?: Flight[];
  transportBookings?: TransportBooking[];
  checkIns?: CheckIn[];
  travelers: Traveler[];
  currentTravelerId: number;
  todayIso: string;
  todayCityName: string | null;
  canEditCity: boolean;
  focusedPlanRequest?: { itemId: number; nonce: number } | null;
  jumpToTodayNonce?: number;
  onFocusedPlanHandled?: () => void;
  onJumpToToday: () => void;
  onSwitchCity: (cityId: number) => void;
  onEditCity: (city: City) => void;
  onAddClick: () => void;
  onEditClick: (item: ItineraryItem) => void;
  onDeleteClick: (item: ItineraryItem) => void;
  onToggleRsvp: (item: ItineraryItem) => void;
  onOpenOnMap: (item: ItineraryItem, locationIndex?: number) => void;
  onOpenFlights?: () => void;
  onOpenTransport?: (booking: TransportBooking) => void;
  onOpenMapCheckIns?: () => void;
  onQuickCheckIn?: (input: {
    city_id: number;
    place_name: string;
    lat: number;
    lng: number;
    etaMinutes?: number | null;
  }) => Promise<void>;
  onClearCheckIn?: () => Promise<void>;
  onMoveLocation: (item: ItineraryItem, locationIndex: number) => void;
  onReorderItems: (updates: Array<{ id: number; sort_order: number }>) => Promise<void>;
}

function formatDateHeading(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const [y, m, d] = parts;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const [y, m, d] = parts;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

function nightsBetween(startIso: string, endIso: string): number {
  const startParts = startIso.split('-').map(Number);
  const endParts = endIso.split('-').map(Number);
  if (
    startParts.length !== 3 ||
    endParts.length !== 3 ||
    startParts.some(Number.isNaN) ||
    endParts.some(Number.isNaN)
  ) {
    return 0;
  }
  const startMs = Date.UTC(startParts[0], startParts[1] - 1, startParts[2]);
  const endMs = Date.UTC(endParts[0], endParts[1] - 1, endParts[2]);
  return Math.max(0, Math.round((endMs - startMs) / 86400000));
}

function statusPill(status: ItemStatus): string {
  if (status === 'confirmed') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export function ItineraryView({
  city,
  cities,
  items,
  stays = [],
  flights = [],
  transportBookings = [],
  checkIns = [],
  travelers,
  currentTravelerId,
  todayIso,
  todayCityName,
  canEditCity,
  focusedPlanRequest = null,
  jumpToTodayNonce = 0,
  onFocusedPlanHandled,
  onJumpToToday,
  onSwitchCity,
  onEditCity,
  onAddClick,
  onEditClick,
  onDeleteClick,
  onToggleRsvp,
  onOpenOnMap,
  onOpenFlights,
  onOpenTransport,
  onOpenMapCheckIns,
  onQuickCheckIn,
  onClearCheckIn,
  onMoveLocation,
  onReorderItems
}: ItineraryViewProps) {
  const [scopeMode, setScopeMode] = useState<'mine' | 'everyone'>('mine');
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [includeGroupForPerson, setIncludeGroupForPerson] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'anytime' | ItemStatus>('all');
  const [travelerPickerOpen, setTravelerPickerOpen] = useState(false);
  const [statusFilterOpen, setStatusFilterOpen] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [expandedTipsCityId, setExpandedTipsCityId] = useState<number | null>(null);
  const [expandedLocationsIds, setExpandedLocationsIds] = useState<number[]>([]);
  const [todayStripExpanded, setTodayStripExpanded] = useState(true);
  const [conflictsExpanded, setConflictsExpanded] = useState(false);
  const [checkingInSpotKey, setCheckingInSpotKey] = useState<string | null>(null);
  const [taxiTarget, setTaxiTarget] = useState<TaxiCardTarget | null>(null);
  const [pendingScrollPlanId, setPendingScrollPlanId] = useState<number | null>(null);
  const [highlightedPlanId, setHighlightedPlanId] = useState<number | null>(null);
  const lastHandledNonceRef = useRef<number | null>(null);
  const lastHandledTodayNonceRef = useRef<number>(jumpToTodayNonce);

  function toggleLocationsExpanded(itemId: number) {
    setExpandedLocationsIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  }

  const travelerById = new Map(travelers.map((t) => [t.id, t]));
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const currentTraveler = travelerById.get(currentTravelerId) ?? null;
  const selectedPerson = selectedPersonId !== null ? travelerById.get(selectedPersonId) ?? null : null;

  function matchesTraveler(item: ItineraryItem, travelerId: number): boolean {
    if (item.traveler_ids.length > 0) {
      return item.traveler_ids.includes(travelerId);
    }
    return item.created_by === travelerId;
  }

  function matchesActiveFilters(item: ItineraryItem): boolean {
    if (statusFilter === 'anytime') {
      if (item.item_date !== null) return false;
    } else if (statusFilter !== 'all' && item.status !== statusFilter) {
      return false;
    }

    if (selectedPerson !== null) {
      if (item.scope === 'all') {
        return includeGroupForPerson;
      }
      return matchesTraveler(item, selectedPerson.id);
    }

    if (scopeMode === 'everyone') {
      return true;
    }

    // 'Me': All group plans + plans assigned to current traveler
    return item.scope === 'all' || matchesTraveler(item, currentTravelerId);
  }

  const filtered = items
    .filter((item) => item.city_id === city.id)
    .filter(matchesActiveFilters)
    .sort(compareItineraryItems);

  // When jumped to a specific plan (e.g. from All Trip), ensure filters reveal it and queue scroll
  useEffect(() => {
    if (!focusedPlanRequest || focusedPlanRequest.nonce === lastHandledNonceRef.current) return;
    const targetItem = items.find(
      (it) => it.id === focusedPlanRequest.itemId && it.city_id === city.id
    );
    if (!targetItem) return;

    lastHandledNonceRef.current = focusedPlanRequest.nonce;

    // Widen filters if the target plan would otherwise be hidden
    if (statusFilter === 'anytime') {
      if (targetItem.item_date !== null) setStatusFilter('all');
    } else if (statusFilter !== 'all' && targetItem.status !== statusFilter) {
      setStatusFilter('all');
    }
    if (targetItem.scope === 'individual' && !matchesTraveler(targetItem, currentTravelerId)) {
      const targetTravelerId =
        targetItem.traveler_ids.find((id) => travelerById.has(id)) ??
        (targetItem.created_by !== null && travelerById.has(targetItem.created_by)
          ? targetItem.created_by
          : null);
      setSelectedPersonId(targetTravelerId);
    } else if (selectedPersonId !== null) {
      setSelectedPersonId(null);
    }

    setPendingScrollPlanId(targetItem.id);
    onFocusedPlanHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedPlanRequest, city.id, items, currentTravelerId]);

  useEffect(() => {
    if (pendingScrollPlanId === null) return;
    const targetEl = document.getElementById(`itinerary-plan-${pendingScrollPlanId}`);
    if (!targetEl) return;

    const planId = pendingScrollPlanId;
    setPendingScrollPlanId(null);
    setHighlightedPlanId(planId);
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [pendingScrollPlanId, filtered]);

  useEffect(() => {
    if (highlightedPlanId === null) return;
    const timer = window.setTimeout(() => {
      setHighlightedPlanId(null);
    }, 2400);
    return () => window.clearTimeout(timer);
  }, [highlightedPlanId]);

  function scrollToTodaySection() {
    const el = document.getElementById(`itinerary-day-${todayIso}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function scrollToPlanCard(planId: number) {
    const el = document.getElementById(`itinerary-plan-${planId}`);
    if (el) {
      setHighlightedPlanId(planId);
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  useEffect(() => {
    if (jumpToTodayNonce === lastHandledTodayNonceRef.current) return;
    lastHandledTodayNonceRef.current = jumpToTodayNonce;
    const id = window.requestAnimationFrame(() => {
      scrollToTodaySection();
    });
    return () => window.cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToTodayNonce, city.id]);

  const visiblePlaceIds = useMemo(() => {
    const ids: string[] = [];
    for (const item of filtered) {
      for (const loc of getItemLocations(item)) {
        if (loc.google_place_id) ids.push(loc.google_place_id);
      }
    }
    return ids;
  }, [filtered]);

  const placeDetailsById = usePlaceDetails(visiblePlaceIds);

  const planHoursSummaryById = useMemo(() => {
    const map = new Map<number, PlanHoursSummary>();
    for (const item of filtered) {
      map.set(item.id, evaluatePlanHoursSummary(item, placeDetailsById, todayIso));
    }
    return map;
  }, [filtered, placeDetailsById, todayIso]);

  const closedDayConflictPlans = useMemo(
    () =>
      filtered.filter((item) => {
        if (!item.item_date) return false;
        const summary = planHoursSummaryById.get(item.id);
        return Boolean(summary && (summary.hasClosedDayConflict || summary.hasBusinessClosed));
      }),
    [filtered, planHoursSummaryById]
  );

  const todayClosedPlans = useMemo(
    () => closedDayConflictPlans.filter((item) => item.item_date === todayIso),
    [closedDayConflictPlans, todayIso]
  );

  // Today on-the-ground essentials for this city
  const isTodayInThisCity = todayIso >= city.start_date && todayIso <= city.end_date;
  const checkInNowMs = useCheckInClock(checkIns);
  const myCurrentCheckIn = useMemo(
    () => checkIns.find((c) => c.traveler_id === currentTravelerId) ?? null,
    [checkIns, currentTravelerId]
  );
  const myCheckInState = useMemo(
    () => (myCurrentCheckIn ? getCheckInState(myCurrentCheckIn, checkInNowMs) : null),
    [myCurrentCheckIn, checkInNowMs]
  );
  const activeCityHereCheckIns = useMemo(
    () =>
      filterRecentCityCheckIns(checkIns, city.id, checkInNowMs).filter(
        (c) => getCheckInState(c, checkInNowMs).isActive
      ),
    [checkIns, city.id, checkInNowMs]
  );
  const tonightStay = useMemo(() => {
    if (!isTodayInThisCity) return null;
    const nightStays = stays.filter(
      (s) => s.city_id === city.id && todayIso >= s.check_in && todayIso < s.check_out
    );
    const mine = nightStays.find((s) => s.traveler_ids.includes(currentTravelerId));
    return mine ?? nightStays[0] ?? null;
  }, [isTodayInThisCity, stays, city.id, todayIso, currentTravelerId]);

  const todayFlights = useMemo(() => {
    if (!isTodayInThisCity) return [];
    return flights.filter(
      (f) =>
        f.flight_date === todayIso &&
        (f.seats.length === 0 ||
          !currentTraveler ||
          f.seats.some((s) => matchesTravelerSeat(s.name, currentTraveler)))
    );
  }, [isTodayInThisCity, flights, todayIso, currentTraveler]);

  const todayTransports = useMemo(() => {
    if (!isTodayInThisCity) return [];
    return transportBookings.filter(
      (tb) => tb.start_date === todayIso && bookingAppliesToTraveler(tb, currentTravelerId)
    );
  }, [isTodayInThisCity, transportBookings, todayIso, currentTravelerId]);

  // Cross-city plans on the same date (for transition days like Breakfast in Macau + Dinner in HK)
  const crossCityByDate = new Map<string, ItineraryItem[]>();
  for (const item of items) {
    if (item.city_id === city.id || item.item_date === null) continue;
    if (!matchesActiveFilters(item)) continue;
    const list = crossCityByDate.get(item.item_date) ?? [];
    list.push(item);
    crossCityByDate.set(item.item_date, list);
  }
  for (const list of crossCityByDate.values()) {
    list.sort(compareItineraryItems);
  }

  const UNSCHEDULED_KEY = '__unscheduled__';
  const grouped = new Map<string, ItineraryItem[]>();
  for (const item of filtered) {
    const key = item.item_date ?? UNSCHEDULED_KEY;
    const list = grouped.get(key) ?? [];
    list.push(item);
    grouped.set(key, list);
  }
  const hasTodaySection = grouped.has(todayIso);
  const showTodayEssentials =
    isTodayInThisCity &&
    Boolean(
      tonightStay ||
        todayFlights.length > 0 ||
        todayTransports.length > 0 ||
        activeCityHereCheckIns.length > 0 ||
        todayClosedPlans.length > 0 ||
        hasTodaySection
    );
  const bannerClosedPlans =
    showTodayEssentials && todayStripExpanded
      ? closedDayConflictPlans.filter((item) => item.item_date !== todayIso)
      : closedDayConflictPlans;

  return (
    <div className="space-y-3 pb-24 min-w-0 max-w-full">
      {/* Jump to Today Banner (shown during the trip when viewing another city) */}
      {todayCityName && todayCityName !== city.name && (
        <button
          type="button"
          onClick={onJumpToToday}
          className="w-full py-2 px-3.5 rounded-xl bg-teal-50 border border-teal-200 text-xs font-semibold text-teal-800 flex items-center justify-between hover:bg-teal-100 transition"
        >
          <span>Today is in {todayCityName}</span>
          <span className="underline">Jump to Today →</span>
        </button>
      )}

      {/* Editorial City Hero & Controls Card */}
      {(() => {
        const transitTips = city.transit_tips?.trim() || null;
        const exchangeTips = city.exchange_tips?.trim() || null;
        const hasCityTips = Boolean(transitTips || exchangeTips);
        const cityTipsOpen = hasCityTips && expandedTipsCityId === city.id;
        const cityNights = nightsBetween(city.start_date, city.end_date);
        const dateRangeText =
          city.start_date === city.end_date
            ? formatShortDate(city.start_date)
            : `${formatShortDate(city.start_date)} – ${formatShortDate(city.end_date)}`;
        const activeStatusLabel =
          statusFilter === 'confirmed'
            ? 'Confirmed'
            : statusFilter === 'idea'
              ? 'Idea'
              : statusFilter === 'anytime'
                ? 'Anytime'
                : null;
        const showActiveFilterPills =
          (selectedPerson !== null && !travelerPickerOpen) ||
          (activeStatusLabel !== null && !statusFilterOpen);
        return (
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: getCityStyle(city.slug).dot }}
                    aria-hidden="true"
                  />
                  <h2 className="text-base font-extrabold tracking-tight text-slate-900 truncate">
                    {city.name}
                  </h2>
                  {canEditCity && (
                    <button
                      type="button"
                      onClick={() => onEditCity(city)}
                      aria-label={`Edit or remove ${city.name}`}
                      title={`Edit or remove ${city.name}`}
                      className="p-1 rounded-lg text-slate-400 hover:text-teal-700 hover:bg-slate-100 shrink-0 transition"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 flex-wrap">
                  <span>
                    {dateRangeText}
                    {cityNights > 0 ? ` · ${cityNights} ${cityNights === 1 ? 'night' : 'nights'}` : ''}
                  </span>
                  {hasCityTips && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTipsCityId((prev) => (prev === city.id ? null : city.id))
                      }
                      aria-expanded={cityTipsOpen}
                      className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline shrink-0 transition"
                    >
                      <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                      <span>{cityTipsOpen ? 'Hide Tips' : 'Tips'}</span>
                    </button>
                  )}
                </div>
              </div>
              {canEditCity && (
                <button
                  type="button"
                  onClick={onAddClick}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 shadow-2xs transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Plan
                </button>
              )}
            </div>

            {cityTipsOpen && (
              <div className="pt-2.5 border-t border-slate-100 space-y-2">
                {transitTips && (
                  <div className="flex items-start gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-2 text-xs">
                    <TrainFront className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Getting Around
                      </span>
                      <p className="text-slate-700 leading-snug whitespace-pre-line break-words">
                        {transitTips}
                      </p>
                    </div>
                  </div>
                )}
                {exchangeTips && (
                  <div className="flex items-start gap-2 rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-2 text-xs">
                    <Banknote className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Money &amp; Exchange
                      </span>
                      <p className="text-slate-700 leading-snug whitespace-pre-line break-words">
                        {exchangeTips}
                      </p>
                    </div>
                  </div>
                )}
                {canEditCity && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => onEditCity(city)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                    >
                      <Pencil className="w-3 h-3" />
                      Edit city tips
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Integrated Scope Toggle (Me | Everyone) + Compact Utility Icons */}
            <div className="space-y-2 pt-2.5 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs font-semibold min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setScopeMode('mine');
                      setSelectedPersonId(null);
                    }}
                    className={`px-3 py-1 rounded-lg transition truncate ${
                      scopeMode === 'mine' && selectedPerson === null
                        ? 'bg-white text-teal-800 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Me{currentTraveler ? ` (${currentTraveler.display_name})` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScopeMode('everyone');
                      setSelectedPersonId(null);
                    }}
                    className={`px-3 py-1 rounded-lg transition shrink-0 ${
                      scopeMode === 'everyone' && selectedPerson === null
                        ? 'bg-white text-teal-800 shadow-2xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Everyone
                  </button>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setTravelerPickerOpen((v) => !v);
                      setStatusFilterOpen(false);
                    }}
                    aria-expanded={travelerPickerOpen}
                    aria-label={
                      selectedPerson
                        ? `Traveler filter: ${selectedPerson.display_name}`
                        : 'Filter by traveler'
                    }
                    title={
                      selectedPerson
                        ? `Filtering by ${selectedPerson.display_name}`
                        : 'Filter plans by traveler'
                    }
                    className={`p-1.5 rounded-xl border transition ${
                      selectedPerson !== null
                        ? 'bg-teal-700 text-white border-teal-700'
                        : travelerPickerOpen
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilterOpen((v) => !v);
                      setTravelerPickerOpen(false);
                    }}
                    aria-expanded={statusFilterOpen}
                    aria-label={
                      activeStatusLabel ? `Status filter: ${activeStatusLabel}` : 'Filter by status'
                    }
                    title={
                      activeStatusLabel
                        ? `Status filter: ${activeStatusLabel}`
                        : 'Filter plans by Confirmed, Idea, or Anytime'
                    }
                    className={`p-1.5 rounded-xl border transition ${
                      activeStatusLabel
                        ? 'bg-teal-700 text-white border-teal-700'
                        : statusFilterOpen
                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>

                  {canEditCity && (
                    <button
                      type="button"
                      onClick={() => setReorderMode((v) => !v)}
                      aria-pressed={reorderMode}
                      aria-label={reorderMode ? 'Finish reordering plans' : 'Reorder plans'}
                      title={reorderMode ? 'Finish reordering plans' : 'Reorder plans within a day'}
                      className={`p-1.5 rounded-xl border transition ${
                        reorderMode
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                      }`}
                    >
                      <ArrowUpDown className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Active Filter Summary Pills (shown when a filter is active and its drawer is collapsed) */}
              {showActiveFilterPills && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedPerson !== null && !travelerPickerOpen && (
                    <span className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-semibold">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: selectedPerson.color }}
                      />
                      <span>{selectedPerson.display_name}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedPersonId(null)}
                        aria-label="Clear traveler filter"
                        className="p-0.5 rounded-full hover:bg-teal-100 transition"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )}
                  {activeStatusLabel !== null && !statusFilterOpen && (
                    <span className="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-semibold">
                      <span>{activeStatusLabel}</span>
                      <button
                        type="button"
                        onClick={() => setStatusFilter('all')}
                        aria-label="Clear status filter"
                        className="p-0.5 rounded-full hover:bg-teal-100 transition"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )}
                </div>
              )}

              {/* Collapsible Traveler Chips */}
              {travelerPickerOpen && (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {travelers.map((t) => {
                      const active = selectedPersonId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            setSelectedPersonId((prev) => (prev === t.id ? null : t.id))
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition whitespace-nowrap ${
                            active
                              ? 'bg-teal-700 text-white border-teal-700'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: active ? '#ffffff' : t.color }}
                          />
                          <span>
                            {t.display_name}
                            {t.id === currentTravelerId ? ' (You)' : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {selectedPerson && (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 font-medium">
                        Viewing {selectedPerson.display_name}'s plans
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeGroupForPerson}
                          onChange={(e) => setIncludeGroupForPerson(e.target.checked)}
                          className="accent-teal-700 rounded"
                        />
                        Include group plans
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* Collapsible Status Filter Chips */}
              {statusFilterOpen && (
                <div className="pt-2 border-t border-slate-100 flex gap-1.5 overflow-x-auto max-w-full pb-0.5">
                  {(['all', 'confirmed', 'idea', 'anytime'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => {
                        setStatusFilter(st);
                        if (st !== 'all') setStatusFilterOpen(false);
                      }}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium capitalize border transition whitespace-nowrap ${
                        statusFilter === st
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {st === 'all' ? 'All' : st === 'anytime' ? 'Anytime' : st}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Collapsible Today at a Glance Strip (shown when today falls in this city) */}
      {showTodayEssentials && (
        <div className="bg-teal-50/70 border border-teal-200 rounded-2xl p-3 space-y-2 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setTodayStripExpanded((v) => !v)}
              aria-expanded={todayStripExpanded}
              className="flex items-center gap-1.5 min-w-0 text-left text-xs font-bold text-teal-900"
            >
              <span className="px-1.5 py-0.5 rounded-full bg-teal-700 text-white text-[10px] font-bold tracking-wide shrink-0">
                TODAY
              </span>
              <span className="truncate">{formatDateHeading(todayIso)}</span>
              {todayStripExpanded ? (
                <ChevronUp className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              )}
            </button>
            {hasTodaySection && (
              <button
                type="button"
                onClick={scrollToTodaySection}
                className="px-2.5 py-1 rounded-lg bg-white border border-teal-200 hover:border-teal-600 text-[11px] font-semibold text-teal-800 shrink-0 transition"
              >
                Jump to Today ↓
              </button>
            )}
          </div>

          {todayStripExpanded && (
            <div className="space-y-1.5 pt-1 border-t border-teal-200/70 text-xs">
              {todayClosedPlans.length > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 border border-red-200 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => scrollToPlanCard(todayClosedPlans[0].id)}
                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left text-[11px] font-semibold text-red-900"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span className="truncate">
                      {todayClosedPlans.length === 1
                        ? `Closed today: ${todayClosedPlans[0].title}`
                        : `${todayClosedPlans.length} places planned today are closed`}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {canEditCity && todayClosedPlans.length === 1 && (
                      <button
                        type="button"
                        onClick={() => onEditClick(todayClosedPlans[0])}
                        className="px-2 py-0.5 rounded-lg bg-white border border-red-200 hover:bg-red-100 text-[11px] font-semibold text-red-800 transition"
                      >
                        Reschedule
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => scrollToPlanCard(todayClosedPlans[0].id)}
                      className="text-[11px] font-semibold text-red-700 hover:underline px-1"
                    >
                      Jump ↓
                    </button>
                  </div>
                </div>
              )}

              {tonightStay && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-white border border-teal-200/70 px-2.5 py-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Building2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span className="text-[11px] font-semibold text-slate-800 truncate">
                      Stay: {tonightStay.name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setTaxiTarget({
                        name: tonightStay.name,
                        address: tonightStay.address,
                        googlePlaceId: null,
                        lat: tonightStay.lat,
                        lng: tonightStay.lng,
                        phone: null,
                        city
                      })
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200/80 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 shrink-0 transition"
                  >
                    <Car className="w-3 h-3 text-amber-700" />
                    Taxi Card
                  </button>
                </div>
              )}

              {todayFlights.map((f) => {
                const depTime = extractShortTimeLabel(f.depart_label);
                return (
                  <button
                    key={`today-flight-${f.id}`}
                    type="button"
                    onClick={() => onOpenFlights?.()}
                    className="w-full flex items-center justify-between gap-2 rounded-xl bg-white border border-teal-200/70 hover:border-teal-500 px-2.5 py-1.5 text-left transition"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-teal-900">
                      <Plane className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <span className="truncate">
                        {f.route}
                        {f.flight_no ? ` · ${f.flight_no}` : ''}
                      </span>
                    </span>
                    {depTime && (
                      <span className="text-[11px] font-medium text-teal-700 shrink-0">{depTime}</span>
                    )}
                  </button>
                );
              })}

              {todayTransports.map((tb) => {
                const meta = TRANSPORT_KIND_META[tb.kind];
                const TransportIcon =
                  tb.kind === 'boat'
                    ? Ship
                    : tb.kind === 'car_rental'
                      ? Car
                      : tb.kind === 'train'
                        ? TrainFront
                        : Bus;
                return (
                  <button
                    key={`today-transport-${tb.id}`}
                    type="button"
                    onClick={() => onOpenTransport?.(tb)}
                    className="w-full flex items-center justify-between gap-2 rounded-xl bg-white border border-teal-200/70 hover:border-teal-500 px-2.5 py-1.5 text-left transition"
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-slate-800">
                      <TransportIcon className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`} />
                      <span className="truncate">{tb.title}</span>
                    </span>
                    {tb.start_time_label && (
                      <span className="text-[11px] font-medium text-slate-500 shrink-0">
                        {tb.start_time_label}
                      </span>
                    )}
                  </button>
                );
              })}

              {activeCityHereCheckIns.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenMapCheckIns?.()}
                  className="w-full flex items-center justify-between gap-2 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100/70 px-2.5 py-1.5 text-left transition"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-emerald-900">
                    <Radio className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span className="truncate">
                      {activeCityHereCheckIns
                        .slice(0, 2)
                        .map((ci) => {
                          const name = travelerById.get(ci.traveler_id)?.display_name ?? 'Traveler';
                          const state = getCheckInState(ci, checkInNowMs);
                          if (state.phase === 'on_the_way') {
                            return `${name} → ${ci.place_name} (~${formatEtaMinutes(state.etaMinutes ?? 1)})`;
                          }
                          return `${name} @ ${ci.place_name}`;
                        })
                        .join(' · ')}
                      {activeCityHereCheckIns.length > 2
                        ? ` +${activeCityHereCheckIns.length - 2} more`
                        : ''}
                    </span>
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700 shrink-0">Map →</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* City-level Closed-Day Conflict Summary Banner */}
      {bannerClosedPlans.length > 0 && (
        <div className="bg-red-50/90 border border-red-200 rounded-2xl p-3 space-y-2 shadow-2xs">
          {bannerClosedPlans.length === 1 ? (
            (() => {
              const conflictItem = bannerClosedPlans[0];
              const summary = planHoursSummaryById.get(conflictItem.id);
              return (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => scrollToPlanCard(conflictItem.id)}
                    className="flex items-start gap-2 min-w-0 flex-1 text-left"
                  >
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-red-900 truncate">
                        {conflictItem.title}
                      </span>
                      <span className="block text-[11px] text-red-700 truncate">
                        {conflictItem.item_date ? `${formatDateHeading(conflictItem.item_date)} · ` : ''}
                        {summary?.primaryBadge?.label ?? 'Closed on scheduled day'}
                      </span>
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canEditCity && (
                      <button
                        type="button"
                        onClick={() => onEditClick(conflictItem)}
                        className="px-2.5 py-1 rounded-lg bg-white border border-red-200 hover:bg-red-100 text-[11px] font-semibold text-red-800 transition"
                      >
                        Reschedule
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => scrollToPlanCard(conflictItem.id)}
                      className="text-[11px] font-semibold text-red-700 hover:underline px-1"
                    >
                      Jump ↓
                    </button>
                  </div>
                </div>
              );
            })()
          ) : (
            <>
              <button
                type="button"
                onClick={() => setConflictsExpanded((v) => !v)}
                aria-expanded={conflictsExpanded}
                className="w-full flex items-center justify-between gap-2 text-left"
              >
                <span className="inline-flex items-center gap-2 min-w-0 text-xs font-bold text-red-900">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                  <span className="truncate">
                    {bannerClosedPlans.length} plans scheduled on closed days
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 shrink-0">
                  {conflictsExpanded ? 'Hide' : 'Review'}
                  {conflictsExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>
              {conflictsExpanded && (
                <div className="space-y-1.5 pt-1.5 border-t border-red-200/70">
                  {bannerClosedPlans.map((conflictItem) => {
                    const summary = planHoursSummaryById.get(conflictItem.id);
                    return (
                      <div
                        key={`conflict-${conflictItem.id}`}
                        className="flex items-center justify-between gap-2 rounded-xl bg-white border border-red-200/80 px-2.5 py-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => scrollToPlanCard(conflictItem.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <span className="block text-[11px] font-semibold text-slate-900 truncate">
                            {conflictItem.title}
                          </span>
                          <span className="block text-[10px] text-red-700 truncate">
                            {conflictItem.item_date ? `${formatDateHeading(conflictItem.item_date)} · ` : ''}
                            {summary?.primaryBadge?.label ?? 'Closed'}
                          </span>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {canEditCity && (
                            <button
                              type="button"
                              onClick={() => onEditClick(conflictItem)}
                              className="px-2 py-0.5 rounded-lg bg-red-50 border border-red-200 hover:bg-red-100 text-[11px] font-semibold text-red-800 transition"
                            >
                              Reschedule
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => scrollToPlanCard(conflictItem.id)}
                            className="text-[11px] font-semibold text-red-700 hover:underline px-1"
                          >
                            Jump ↓
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {reorderMode && canEditCity && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 text-xs text-teal-800 flex items-center justify-between gap-2">
          <span>Tap <strong>↑</strong> or <strong>↓</strong> on any card to adjust its spot in the day, or <strong>Move</strong> on a location to reassign it.</span>
          <button
            type="button"
            onClick={() => setReorderMode(false)}
            className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
          >
            Done
          </button>
        </div>
      )}

      {/* Grouped Days */}
      {grouped.size === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-700">
            {selectedPerson
              ? `No plans in ${city.name} for ${selectedPerson.display_name}`
              : 'No plans match this filter'}
          </p>
          {(selectedPerson !== null || statusFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSelectedPersonId(null);
                setStatusFilter('all');
              }}
              className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
            >
              Reset filters
            </button>
          )}
          {canEditCity && (
            <p className="text-xs text-slate-500">
              Tap “Add Plan” and choose <strong>Just Me / Select</strong> to add an individual plan in {city.name}.
            </p>
          )}
        </div>
      ) : (
        Array.from(grouped.entries()).map(([dateKey, dayItems]) => {
          const isUnscheduledSection = dateKey === UNSCHEDULED_KEY;
          const isToday = !isUnscheduledSection && dateKey === todayIso;
          const hasCustomOrder = dayItems.some(isCustomSorted);

          // Cross-city same-day hints (split into Earlier vs Later relative to this city's plans)
          const otherCityItems = !isUnscheduledSection ? (crossCityByDate.get(dateKey) ?? []) : [];
          const firstLocalSlot = dayItems.length > 0 ? getEffectiveSortSlot(dayItems[0]) : 7200;
          const groupedOtherByCity = new Map<number, ItineraryItem[]>();
          for (const oc of otherCityItems) {
            if (oc.city_id === null) continue;
            const arr = groupedOtherByCity.get(oc.city_id) ?? [];
            arr.push(oc);
            groupedOtherByCity.set(oc.city_id, arr);
          }
          const earlierCityGroups: Array<{ otherCity: City; plans: ItineraryItem[] }> = [];
          const laterCityGroups: Array<{ otherCity: City; plans: ItineraryItem[] }> = [];
          for (const [otherCityId, plans] of groupedOtherByCity.entries()) {
            const otherCity = cityById.get(otherCityId);
            if (!otherCity) continue;
            const otherFirstSlot = getEffectiveSortSlot(plans[0]);
            if (otherFirstSlot < firstLocalSlot) {
              earlierCityGroups.push({ otherCity, plans });
            } else {
              laterCityGroups.push({ otherCity, plans });
            }
          }

          return (
          <section
            key={dateKey}
            id={isUnscheduledSection ? undefined : `itinerary-day-${dateKey}`}
            className="space-y-2 scroll-mt-32"
          >
            <div className="pt-1 flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-2">
                {isUnscheduledSection ? (
                  <span className="inline-flex items-center gap-1.5 text-teal-700">
                    <Sparkles className="w-3.5 h-3.5" />
                    Anytime Ideas · {city.name} (No Date Yet)
                  </span>
                ) : (
                  <span>
                    {formatDateHeading(dateKey)} · {city.name}
                  </span>
                )}
                {isToday && (
                  <span className="px-2 py-0.5 rounded-full bg-teal-700 text-white text-[10px] font-bold tracking-wide">
                    TODAY
                  </span>
                )}
              </h2>
              {canEditCity && reorderMode && !isUnscheduledSection && dayItems.length > 1 && hasCustomOrder && (
                <button
                  type="button"
                  onClick={() => {
                    const resets = dayItems
                      .filter(isCustomSorted)
                      .map((it) => ({ id: it.id, sort_order: 0 }));
                    void onReorderItems(resets);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:text-teal-700 hover:border-teal-600 transition"
                  title="Snap this day back to chronological time order"
                >
                  <RotateCcw className="w-3 h-3" />
                  Sort by Time
                </button>
              )}
            </div>

            {/* Earlier same-day plans in another city */}
            {earlierCityGroups.map(({ otherCity, plans }) => (
              <button
                key={`earlier-${otherCity.id}`}
                type="button"
                onClick={() => onSwitchCity(otherCity.id)}
                className="w-full text-left px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex items-center justify-between gap-2 hover:bg-indigo-100/70 transition"
              >
                <span className="min-w-0 truncate">
                  <strong className="font-semibold">Earlier in {otherCity.name}:</strong>{' '}
                  {plans
                    .map((p) => (p.time_label ? `${p.time_label} ${p.title}` : p.title))
                    .join(' · ')}
                </span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0 text-indigo-700" />
              </button>
            ))}
            {dayItems.map((item, idx) => {
              const assignedNames = item.traveler_ids
                .map((id) => travelerById.get(id)?.display_name)
                .filter(Boolean) as string[];
              const rsvpIds = item.rsvp_ids ?? [];
              const rsvpNames = rsvpIds
                .map((id) => travelerById.get(id)?.display_name)
                .filter(Boolean) as string[];
              const isUserIn = rsvpIds.includes(currentTravelerId);
              const isPending = item.id < 0;
              const spots = getItemLocations(item);
              const hasMultipleSpots = spots.length > 1;
              const isLocationsExpanded = expandedLocationsIds.includes(item.id);
              const visibleSpots =
                hasMultipleSpots && !isLocationsExpanded && spots.length > 3 ? spots.slice(0, 3) : spots;
              const hiddenSpotCount = hasMultipleSpots ? Math.max(0, spots.length - visibleSpots.length) : 0;

              const isHighlighted = highlightedPlanId === item.id;
              const planSummary = planHoursSummaryById.get(item.id) ?? null;
              const hasCardClosedAlert = Boolean(
                planSummary && (planSummary.hasBusinessClosed || planSummary.hasClosedDayConflict)
              );
              const collapsedClosedSpotNames =
                hasCardClosedAlert && hiddenSpotCount > 0 && planSummary
                  ? planSummary.conflicts
                      .filter(
                        (c) =>
                          (c.kind === 'closed_day' || c.kind === 'business_closed') &&
                          c.spotIndex >= visibleSpots.length
                      )
                      .map((c) => c.spotName.split(',')[0]?.trim() || c.spotName)
                  : [];
              const showAnytimeClosedToday = Boolean(
                !item.item_date && isTodayInThisCity && planSummary?.hasClosedTodayUnscheduled
              );

              return (
                <article
                  key={item.id}
                  id={`itinerary-plan-${item.id}`}
                  className={`scroll-mt-32 bg-white border rounded-2xl p-3.5 space-y-2 shadow-2xs transition ${
                    isHighlighted
                      ? 'border-teal-600 ring-2 ring-teal-600/35'
                      : hasCardClosedAlert
                        ? 'border-red-300/90'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">{item.title}</h3>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {canEditCity && reorderMode && dayItems.length > 1 && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => {
                              const updates = computeReorderedDayUpdates(dayItems, idx, idx - 1);
                              void onReorderItems(updates);
                            }}
                            aria-label="Move plan up"
                            className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-600 hover:text-teal-700 disabled:opacity-35 transition"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === dayItems.length - 1}
                            onClick={() => {
                              const updates = computeReorderedDayUpdates(dayItems, idx, idx + 1);
                              void onReorderItems(updates);
                            }}
                            aria-label="Move plan down"
                            className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-600 hover:text-teal-700 disabled:opacity-35 transition"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium capitalize border shrink-0 ${statusPill(
                          item.status
                        )}`}
                      >
                        {item.status}
                      </span>
                    </div>
                  </div>

                  {/* Meta badges */}
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    {item.time_label && (
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {item.time_label}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 capitalize text-[11px]">
                      {(() => {
                        const CategoryIcon = getCategoryIcon(item);
                        return (
                          <CategoryIcon
                            className={`w-3 h-3 shrink-0 ${
                              item.category === 'transit' ? 'text-teal-700' : 'text-slate-500'
                            }`}
                            aria-hidden="true"
                          />
                        );
                      })()}
                      {item.category}
                    </span>
                    {item.scope !== 'all' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-medium">
                        <User className="w-3 h-3" />
                        {assignedNames.length > 0 ? assignedNames.join(', ') : 'Personal'}
                      </span>
                    )}
                    {showAnytimeClosedToday && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 text-[11px] font-semibold">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        Closed today
                      </span>
                    )}
                    {!hasCardClosedAlert && planSummary?.primaryBadge?.kind === 'time_conflict' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-semibold">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        {planSummary.primaryBadge.label}
                      </span>
                    )}
                    {isPending && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                        Pending sync
                      </span>
                    )}
                  </div>

                  {hasCardClosedAlert && planSummary?.primaryBadge && (
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px] text-red-800">
                      <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                        <span className="truncate">
                          {planSummary.primaryBadge.label}
                          {collapsedClosedSpotNames.length > 0
                            ? ` · ${collapsedClosedSpotNames.slice(0, 2).join(', ')}`
                            : ''}
                        </span>
                      </span>
                      {canEditCity && (
                        <button
                          type="button"
                          onClick={() => onEditClick(item)}
                          className="px-2 py-0.5 rounded-lg bg-white border border-red-200 hover:bg-red-100 text-[11px] font-semibold text-red-800 shrink-0 transition"
                        >
                          Reschedule
                        </button>
                      )}
                    </div>
                  )}

                  {item.notes && <p className="text-xs text-slate-600 leading-relaxed break-words">{item.notes}</p>}

                  {/* Unified Location Tile(s) — identical layout for 1 or multiple addresses */}
                  {spots.length > 0 && (
                    <div className="space-y-1.5 pt-0.5">
                      {hasMultipleSpots && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                            <MapPin className="w-3 h-3 text-teal-700" />
                            {spots.length} locations
                          </span>
                          {spots.length > 3 && (
                            <button
                              type="button"
                              onClick={() => toggleLocationsExpanded(item.id)}
                              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-teal-700 hover:underline"
                            >
                              {isLocationsExpanded ? (
                                <>
                                  Show fewer
                                  <ChevronUp className="w-3 h-3" />
                                </>
                              ) : (
                                <>
                                  Show all ({spots.length})
                                  <ChevronDown className="w-3 h-3" />
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                      <div className="space-y-1.5">
                        {visibleSpots.map((spot, spotIdx) => {
                          const hasPin = spot.lat !== null && spot.lng !== null;
                          const spotUrl = safeHttpUrl(spot.url);
                          const spotDetails = spot.google_place_id
                            ? (placeDetailsById[spot.google_place_id] ?? null)
                            : null;
                          const spotLabel = (spot.name || item.title).trim();
                          const spotKey = `${item.id}-loc-${spotIdx}`;
                          const isActiveAtSpot = Boolean(
                            myCurrentCheckIn &&
                              myCheckInState?.isActive &&
                              myCurrentCheckIn.city_id === city.id &&
                              myCurrentCheckIn.place_name.trim().toLowerCase() ===
                                spotLabel.toLowerCase()
                          );
                          const isCheckedInHere =
                            isActiveAtSpot && myCheckInState?.phase === 'here';
                          const isOnTheWayHere =
                            isActiveAtSpot && myCheckInState?.phase === 'on_the_way';
                          const isCheckingIn = checkingInSpotKey === spotKey;
                          const showMoveBtn = canEditCity && (hasMultipleSpots || reorderMode);
                          const showInlineCheckIn = Boolean(onQuickCheckIn) && (isToday || isActiveAtSpot);
                          return (
                            <div
                              key={spotKey}
                              className="rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                {hasPin ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenOnMap(item, spotIdx)}
                                    className="min-w-0 flex-1 text-left inline-flex items-start gap-1.5 group"
                                    title={`Show ${spot.name || 'location'} on map`}
                                  >
                                    <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                                    <span className="min-w-0 flex-1 block text-xs font-medium text-teal-800 group-hover:underline break-words">
                                      {spot.name || 'Show on map'}
                                    </span>
                                  </button>
                                ) : (
                                  <div className="min-w-0 flex-1 inline-flex items-start gap-1.5">
                                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    <span className="min-w-0 flex-1 block text-xs font-medium text-slate-700 break-words">
                                      {spot.name}
                                    </span>
                                  </div>
                                )}
                                {(showMoveBtn || spotUrl) && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    {showMoveBtn && (
                                      <button
                                        type="button"
                                        onClick={() => onMoveLocation(item, spotIdx)}
                                        aria-label={`Move ${spot.name || 'location'} to another plan`}
                                        title="Move to another plan"
                                        className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-teal-700 hover:bg-teal-50/80 border border-transparent hover:border-teal-200/80 transition shrink-0"
                                      >
                                        <ArrowRightLeft className="w-3 h-3" />
                                        <span>Move</span>
                                      </button>
                                    )}
                                    {spotUrl && (
                                      <a
                                        href={spotUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        aria-label={`Open link for ${spot.name || item.title}`}
                                        title="Open link"
                                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 shrink-0"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                      </a>
                                    )}
                                  </div>
                                )}
                              </div>
                              {spot.note && (
                                <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-slate-100/80 border border-slate-200/80 px-2 py-1.5 text-[11px] text-slate-700 leading-snug">
                                  <Lightbulb className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                  <span className="min-w-0 flex-1 whitespace-pre-line break-words">
                                    {spot.note}
                                  </span>
                                </div>
                              )}
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTaxiTarget({
                                      name: spotDetails?.displayName || spotLabel,
                                      address: spotDetails?.formattedAddress || spot.name || null,
                                      googlePlaceId:
                                        spot.google_place_id ?? spotDetails?.googlePlaceId ?? null,
                                      lat: spot.lat,
                                      lng: spot.lng,
                                      phone: spotDetails?.internationalPhoneNumber ?? null,
                                      city
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-[11px] font-semibold text-amber-900 transition"
                                  title={`Show ${spotLabel} to taxi driver (works offline)`}
                                >
                                  <Car className="w-3 h-3 text-amber-700 shrink-0" />
                                  Taxi Card
                                </button>
                                {showInlineCheckIn && onQuickCheckIn && (
                                  <>
                                    {isCheckedInHere ? (
                                      <button
                                        type="button"
                                        disabled={isCheckingIn}
                                        onClick={async () => {
                                          if (!onClearCheckIn) return;
                                          setCheckingInSpotKey(spotKey);
                                          try {
                                            await onClearCheckIn();
                                          } finally {
                                            setCheckingInSpotKey((prev) =>
                                              prev === spotKey ? null : prev
                                            );
                                          }
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition disabled:opacity-60 bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700"
                                        title={
                                          onClearCheckIn
                                            ? `Checked in at ${spotLabel} (tap to clear)`
                                            : `Checked in at ${spotLabel}`
                                        }
                                      >
                                        <Check className="w-3 h-3 shrink-0" />
                                        {isCheckingIn ? 'Clearing…' : 'Here'}
                                      </button>
                                    ) : isOnTheWayHere ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isCheckingIn}
                                          onClick={async () => {
                                            if (!onClearCheckIn) return;
                                            setCheckingInSpotKey(spotKey);
                                            try {
                                              await onClearCheckIn();
                                            } finally {
                                              setCheckingInSpotKey((prev) =>
                                                prev === spotKey ? null : prev
                                              );
                                            }
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition disabled:opacity-60 bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700"
                                          title={
                                            onClearCheckIn
                                              ? `On the way to ${spotLabel} (tap to clear)`
                                              : `On the way to ${spotLabel}`
                                          }
                                        >
                                          <Footprints className="w-3 h-3 shrink-0" />
                                          {isCheckingIn
                                            ? 'Updating…'
                                            : `On the way · ~${formatEtaMinutes(myCheckInState?.etaMinutes ?? 1)}`}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isCheckingIn}
                                          onClick={async () => {
                                            setCheckingInSpotKey(spotKey);
                                            try {
                                              await onQuickCheckIn({
                                                city_id: city.id,
                                                place_name: spotLabel,
                                                lat: spot.lat ?? city.center_lat,
                                                lng: spot.lng ?? city.center_lng,
                                                etaMinutes: null
                                              });
                                            } finally {
                                              setCheckingInSpotKey((prev) =>
                                                prev === spotKey ? null : prev
                                              );
                                            }
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition disabled:opacity-60 bg-white hover:bg-emerald-50 text-emerald-700 border-emerald-200 hover:border-emerald-300"
                                          title={`Mark yourself as arrived at ${spotLabel}`}
                                        >
                                          <Check className="w-3 h-3 shrink-0" />
                                          I&apos;m Here
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isCheckingIn}
                                          onClick={async () => {
                                            setCheckingInSpotKey(spotKey);
                                            try {
                                              await onQuickCheckIn({
                                                city_id: city.id,
                                                place_name: spotLabel,
                                                lat: spot.lat ?? city.center_lat,
                                                lng: spot.lng ?? city.center_lng,
                                                etaMinutes: null
                                              });
                                            } finally {
                                              setCheckingInSpotKey((prev) =>
                                                prev === spotKey ? null : prev
                                              );
                                            }
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition disabled:opacity-60 bg-white hover:bg-emerald-50 text-slate-600 hover:text-emerald-800 border-slate-200 hover:border-emerald-300"
                                          title={`Check in at ${spotLabel} (auto-fades after 2 hrs)`}
                                        >
                                          <Radio className="w-3 h-3 text-emerald-600 shrink-0" />
                                          {isCheckingIn ? 'Saving…' : 'Check In'}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isCheckingIn}
                                          onClick={async () => {
                                            setCheckingInSpotKey(spotKey);
                                            try {
                                              await onQuickCheckIn({
                                                city_id: city.id,
                                                place_name: spotLabel,
                                                lat: spot.lat ?? city.center_lat,
                                                lng: spot.lng ?? city.center_lng,
                                                etaMinutes: DEFAULT_ON_THE_WAY_MINUTES
                                              });
                                            } finally {
                                              setCheckingInSpotKey((prev) =>
                                                prev === spotKey ? null : prev
                                              );
                                            }
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold transition disabled:opacity-60 bg-white hover:bg-indigo-50 text-slate-600 hover:text-indigo-800 border-slate-200 hover:border-indigo-300"
                                          title={`Tell the group you're on the way to ${spotLabel} (~${DEFAULT_ON_THE_WAY_MINUTES}m — flips to Here automatically even offline)`}
                                        >
                                          <Footprints className="w-3 h-3 text-indigo-600 shrink-0" />
                                          On the way
                                        </button>
                                      </>
                                    )}
                                  </>
                                )}
                              </div>
                              <PlaceInsightsBar
                                location={spot}
                                fallbackTitle={spot.name || item.title}
                                details={spotDetails}
                                itemDate={item.item_date}
                                timeLabel={item.time_label}
                                todayIso={todayIso}
                                city={city}
                                compact={hasMultipleSpots}
                                embedded
                                highlightClosedToday={isTodayInThisCity}
                              />
                            </div>
                          );
                        })}
                        {hiddenSpotCount > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleLocationsExpanded(item.id)}
                            className="w-full py-1 px-2.5 rounded-xl border border-dashed border-slate-200 text-[11px] font-semibold text-teal-700 hover:border-teal-600 hover:bg-teal-50/40 transition"
                          >
                            + {hiddenSpotCount} more {hiddenSpotCount === 1 ? 'location' : 'locations'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Card Footer: 1-Tap "I'm In" RSVP + Plan Link on left, Edit/Delete on right */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onToggleRsvp(item)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition shrink-0 ${
                          isUserIn
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-600'
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                        {isUserIn ? "I'm in" : "I'm in?"}
                        {rsvpIds.length > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                              isUserIn ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {rsvpIds.length}
                          </span>
                        )}
                      </button>
                      {rsvpNames.length > 0 && (
                        <span className="text-[11px] text-slate-500 truncate max-w-[180px] sm:max-w-[240px]">
                          {rsvpNames.join(', ')}
                        </span>
                      )}
                      {safeHttpUrl(item.url) && (
                        <a
                          href={safeHttpUrl(item.url)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Link
                        </a>
                      )}
                    </div>
                    {canEditCity && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onEditClick(item)}
                          aria-label="Edit plan"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteClick(item)}
                          aria-label="Delete plan"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}

            {/* Later same-day plans in another city */}
            {laterCityGroups.map(({ otherCity, plans }) => (
              <button
                key={`later-${otherCity.id}`}
                type="button"
                onClick={() => onSwitchCity(otherCity.id)}
                className="w-full text-left px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex items-center justify-between gap-2 hover:bg-indigo-100/70 transition"
              >
                <span className="min-w-0 truncate">
                  <strong className="font-semibold">Later in {otherCity.name}:</strong>{' '}
                  {plans
                    .map((p) => (p.time_label ? `${p.time_label} ${p.title}` : p.title))
                    .join(' · ')}
                </span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0 text-indigo-700" />
              </button>
            ))}
          </section>
          );
        })
      )}

      {taxiTarget && (
        <TaxiCardModal target={taxiTarget} onClose={() => setTaxiTarget(null)} />
      )}
    </div>
  );
}
