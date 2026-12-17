import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  MapPin,
  Pencil,
  Plane,
  Plus,
  RotateCcw,
  Ship,
  Sparkles,
  ThumbsUp,
  TrainFront,
  Trash2,
  User,
  Users,
  X
} from 'lucide-react';
import type { City, ItemStatus, ItineraryItem, Traveler } from '../data/types';
import {
  compareItineraryItems,
  computeReorderedDayUpdates,
  getEffectiveSortSlot,
  isCustomSorted
} from '../lib/itinerarySort';
import { getItemLocations } from '../lib/itineraryLocations';
import { usePlaceDetails } from '../lib/placeDetails';
import { resolveTransitMode } from '../lib/transitMode';
import { safeHttpUrl } from '../lib/url';
import { PlaceInsightsBar } from './PlaceInsightsBar';
import { TaxiCardModal, type TaxiCardTarget } from './TaxiCardModal';

interface ItineraryViewProps {
  city: City;
  cities: City[];
  items: ItineraryItem[];
  travelers: Traveler[];
  currentTravelerId: number;
  todayIso: string;
  todayCityName: string | null;
  canEditCity: boolean;
  onJumpToToday: () => void;
  onSwitchCity: (cityId: number) => void;
  onEditCity: (city: City) => void;
  onAddClick: () => void;
  onEditClick: (item: ItineraryItem) => void;
  onDeleteClick: (item: ItineraryItem) => void;
  onToggleRsvp: (item: ItineraryItem) => void;
  onOpenOnMap: (item: ItineraryItem, locationIndex?: number) => void;
  onReorderItems: (updates: Array<{ id: number; sort_order: number }>) => Promise<void>;
}

type ViewMode = 'mine' | 'individual' | 'everyone';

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

function statusPill(status: ItemStatus): string {
  if (status === 'confirmed') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'tentative') return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export function ItineraryView({
  city,
  cities,
  items,
  travelers,
  currentTravelerId,
  todayIso,
  todayCityName,
  canEditCity,
  onJumpToToday,
  onSwitchCity,
  onEditCity,
  onAddClick,
  onEditClick,
  onDeleteClick,
  onToggleRsvp,
  onOpenOnMap,
  onReorderItems
}: ItineraryViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('mine');
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [includeGroupForPerson, setIncludeGroupForPerson] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'anytime' | ItemStatus>('all');
  const [reorderMode, setReorderMode] = useState(false);
  const [expandedLocationsIds, setExpandedLocationsIds] = useState<number[]>([]);
  const [taxiTarget, setTaxiTarget] = useState<TaxiCardTarget | null>(null);

  function toggleLocationsExpanded(itemId: number) {
    setExpandedLocationsIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  }

  const travelerById = new Map(travelers.map((t) => [t.id, t]));
  const cityById = new Map(cities.map((c) => [c.id, c]));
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

    // If a specific person is selected from the Person dropdown:
    if (selectedPerson !== null) {
      if (item.scope === 'all') {
        return viewMode !== 'individual' && includeGroupForPerson;
      }
      return matchesTraveler(item, selectedPerson.id);
    }

    if (viewMode === 'everyone') return true;
    if (viewMode === 'individual') {
      return item.scope === 'individual';
    }
    // 'mine': All group plans + plans assigned to current traveler
    return item.scope === 'all' || matchesTraveler(item, currentTravelerId);
  }

  const filtered = items
    .filter((item) => item.city_id === city.id)
    .filter(matchesActiveFilters)
    .sort(compareItineraryItems);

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

      {/* City Summary Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="text-sm font-bold text-slate-900 truncate">{city.name}</div>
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
          <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
            <Calendar className="w-3.5 h-3.5 shrink-0 text-teal-700" />
            <span>
              {formatDateHeading(city.start_date)} – {formatDateHeading(city.end_date)}
            </span>
          </div>
        </div>
        {canEditCity && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setReorderMode((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border text-xs font-semibold transition ${
                reorderMode
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
              }`}
              title="Reorder plans within a day"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              {reorderMode ? 'Done' : 'Reorder'}
            </button>
            <button
              type="button"
              onClick={onAddClick}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 transition"
            >
              <Plus className="w-4 h-4" />
              Add Plan
            </button>
          </div>
        )}
      </div>

      {reorderMode && canEditCity && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 text-xs text-teal-800 flex items-center justify-between gap-2">
          <span>Tap <strong>↑</strong> or <strong>↓</strong> on any card to adjust its spot in the day. Saves for everyone.</span>
        </div>
      )}

      {/* View Mode & Person Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setViewMode('mine');
              setSelectedPersonId(null);
            }}
            className={`px-2.5 py-1.5 rounded-lg transition ${
              viewMode === 'mine' && selectedPersonId === null
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            My Schedule
          </button>
          <button
            type="button"
            onClick={() => setViewMode('individual')}
            className={`px-2.5 py-1.5 rounded-lg transition ${
              viewMode === 'individual' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
            }`}
          >
            Individual
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('everyone');
              setSelectedPersonId(null);
            }}
            className={`px-2.5 py-1.5 rounded-lg transition ${
              viewMode === 'everyone' && selectedPersonId === null
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            Everyone
          </button>
        </div>

        <select
          aria-label="View a specific person's itinerary"
          value={selectedPersonId !== null ? String(selectedPersonId) : ''}
          onChange={(e) => {
            const next = e.target.value ? Number(e.target.value) : null;
            setSelectedPersonId(next);
          }}
          className="text-xs rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-slate-700 font-medium"
        >
          <option value="">All people…</option>
          {travelers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.display_name}
            </option>
          ))}
        </select>
      </div>

      {/* Active Person Filter Banner */}
      {selectedPerson && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900">
          <span className="font-semibold flex items-center gap-1.5">
            <User className="w-3.5 h-3.5" />
            Viewing {selectedPerson.display_name}'s {viewMode === 'individual' || !includeGroupForPerson ? 'individual plans' : 'full itinerary'}
          </span>
          <div className="flex items-center gap-2">
            {viewMode !== 'individual' && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-medium">
                <input
                  type="checkbox"
                  checked={includeGroupForPerson}
                  onChange={(e) => setIncludeGroupForPerson(e.target.checked)}
                  className="accent-indigo-600 rounded"
                />
                Include group plans
              </label>
            )}
            <button
              type="button"
              onClick={() => setSelectedPersonId(null)}
              aria-label="Clear person filter"
              className="p-0.5 rounded hover:bg-indigo-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Status chips */}
      <div className="flex gap-1.5 overflow-x-auto max-w-full pb-0.5">
        {(['all', 'confirmed', 'tentative', 'idea', 'anytime'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium capitalize border transition whitespace-nowrap ${
              statusFilter === st
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
            }`}
          >
            {st === 'all' ? 'All' : st === 'anytime' ? 'Anytime Ideas' : st}
          </button>
        ))}
      </div>

      {/* Grouped Days */}
      {grouped.size === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-700">
            {viewMode === 'individual'
              ? `No individual plans in ${city.name}${selectedPerson ? ` for ${selectedPerson.display_name}` : ''} yet`
              : 'No plans match this filter'}
          </p>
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
          <section key={dateKey} className="space-y-2">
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
              const singleSpot = spots.length === 1 ? spots[0] : null;
              const isLocationsExpanded = expandedLocationsIds.includes(item.id);
              const visibleSpots =
                hasMultipleSpots && !isLocationsExpanded && spots.length > 3 ? spots.slice(0, 3) : spots;
              const hiddenSpotCount = hasMultipleSpots ? Math.max(0, spots.length - visibleSpots.length) : 0;

              return (
                <article
                  key={item.id}
                  className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2 shadow-2xs"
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
                        const mode = resolveTransitMode(item);
                        if (mode === 'plane') return <Plane className="w-3 h-3 text-indigo-600" />;
                        if (mode === 'car') return <Car className="w-3 h-3 text-teal-700" />;
                        if (mode === 'train') return <TrainFront className="w-3 h-3 text-amber-700" />;
                        if (mode === 'boat') return <Ship className="w-3 h-3 text-sky-600" />;
                        return null;
                      })()}
                      {item.category}
                    </span>
                    {item.scope === 'all' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 text-[11px] font-medium">
                        <Users className="w-3 h-3" />
                        All Travelers
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-medium">
                        <User className="w-3 h-3" />
                        {assignedNames.length > 0 ? assignedNames.join(', ') : 'Personal'}
                      </span>
                    )}
                    {isPending && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                        Pending sync
                      </span>
                    )}
                  </div>

                  {item.notes && <p className="text-xs text-slate-600 leading-relaxed break-words">{item.notes}</p>}

                  {/* Single-Spot Live Hours, Ratings, Warnings & Expandable Place Info */}
                  {!hasMultipleSpots && singleSpot && (
                    <PlaceInsightsBar
                      location={singleSpot}
                      fallbackTitle={item.title}
                      details={
                        singleSpot.google_place_id
                          ? (placeDetailsById[singleSpot.google_place_id] ?? null)
                          : null
                      }
                      itemDate={item.item_date}
                      timeLabel={item.time_label}
                      todayIso={todayIso}
                      city={city}
                      onShowTaxi={setTaxiTarget}
                    />
                  )}

                  {/* Multiple Locations / Stops List */}
                  {hasMultipleSpots && (
                    <div className="space-y-1.5 pt-0.5">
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
                      <div className="space-y-1">
                        {visibleSpots.map((spot, spotIdx) => {
                          const hasPin = spot.lat !== null && spot.lng !== null;
                          const spotUrl = safeHttpUrl(spot.url);
                          const spotDetails = spot.google_place_id
                            ? (placeDetailsById[spot.google_place_id] ?? null)
                            : null;
                          return (
                            <div
                              key={`${item.id}-loc-${spotIdx}`}
                              className="rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                {hasPin ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenOnMap(item, spotIdx)}
                                    className="min-w-0 flex-1 text-left inline-flex items-start gap-1.5 group"
                                    title={`Show ${spot.name} on map`}
                                  >
                                    <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                                    <span className="min-w-0 flex-1">
                                      <span className="block text-xs font-medium text-teal-800 group-hover:underline break-words">
                                        {spot.name}
                                      </span>
                                      {spot.note && (
                                        <span className="block text-[11px] text-slate-500 break-words">
                                          {spot.note}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                ) : (
                                  <div className="min-w-0 flex-1 inline-flex items-start gap-1.5">
                                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    <span className="min-w-0 flex-1">
                                      <span className="block text-xs font-medium text-slate-700 break-words">
                                        {spot.name}
                                      </span>
                                      {spot.note && (
                                        <span className="block text-[11px] text-slate-500 break-words">
                                          {spot.note}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                )}
                                {spotUrl && (
                                  <a
                                    href={spotUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Open link for ${spot.name}`}
                                    title="Open link"
                                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 shrink-0"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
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
                                compact
                                onShowTaxi={setTaxiTarget}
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

                  {/* 1-Tap "I'm In" RSVP Row */}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onToggleRsvp(item)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border transition ${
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
                      <span className="text-[11px] text-slate-500 truncate max-w-[220px]">
                        {rsvpNames.join(', ')}
                      </span>
                    )}
                  </div>

                  {/* Card Actions */}
                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      {!hasMultipleSpots && singleSpot && singleSpot.lat !== null && singleSpot.lng !== null && (
                        <button
                          type="button"
                          onClick={() => onOpenOnMap(item, 0)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 text-left"
                        >
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {singleSpot.name || 'Show on map'}
                            {singleSpot.note ? ` · ${singleSpot.note}` : ''}
                          </span>
                        </button>
                      )}
                      {!hasMultipleSpots && singleSpot && (singleSpot.lat === null || singleSpot.lng === null) && singleSpot.name && (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                          <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                          <span>
                            {singleSpot.name}
                            {singleSpot.note ? ` · ${singleSpot.note}` : ''}
                          </span>
                        </span>
                      )}
                      {!hasMultipleSpots && singleSpot?.url && safeHttpUrl(singleSpot.url) && (
                        <a
                          href={safeHttpUrl(singleSpot.url)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Spot link
                        </a>
                      )}
                      {safeHttpUrl(item.url) && (
                        <a
                          href={safeHttpUrl(item.url)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Link
                        </a>
                      )}
                    </div>
                    {canEditCity && (
                      <div className="flex items-center gap-1">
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
