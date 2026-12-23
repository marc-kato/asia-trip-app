import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowUpDown,
  Banknote,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Lightbulb,
  MapPin,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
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
import { getCategoryIcon } from '../lib/categoryIcon';
import { getItemLocations } from '../lib/itineraryLocations';
import { usePlaceDetails } from '../lib/placeDetails';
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
  focusedPlanRequest?: { itemId: number; nonce: number } | null;
  onFocusedPlanHandled?: () => void;
  onJumpToToday: () => void;
  onSwitchCity: (cityId: number) => void;
  onEditCity: (city: City) => void;
  onAddClick: () => void;
  onEditClick: (item: ItineraryItem) => void;
  onDeleteClick: (item: ItineraryItem) => void;
  onToggleRsvp: (item: ItineraryItem) => void;
  onOpenOnMap: (item: ItineraryItem, locationIndex?: number) => void;
  onMoveLocation: (item: ItineraryItem, locationIndex: number) => void;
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
  focusedPlanRequest = null,
  onFocusedPlanHandled,
  onJumpToToday,
  onSwitchCity,
  onEditCity,
  onAddClick,
  onEditClick,
  onDeleteClick,
  onToggleRsvp,
  onOpenOnMap,
  onMoveLocation,
  onReorderItems
}: ItineraryViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('mine');
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [includeGroupForPerson, setIncludeGroupForPerson] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'anytime' | ItemStatus>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [expandedTipsCityId, setExpandedTipsCityId] = useState<number | null>(null);
  const [expandedLocationsIds, setExpandedLocationsIds] = useState<number[]>([]);
  const [taxiTarget, setTaxiTarget] = useState<TaxiCardTarget | null>(null);
  const [pendingScrollPlanId, setPendingScrollPlanId] = useState<number | null>(null);
  const [highlightedPlanId, setHighlightedPlanId] = useState<number | null>(null);
  const lastHandledNonceRef = useRef<number | null>(null);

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

    if (selectedPerson !== null) {
      if (item.scope === 'all') {
        return includeGroupForPerson;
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

  // When jumped to a specific plan (e.g. from All Trip), ensure filters reveal it and queue scroll
  useEffect(() => {
    if (!focusedPlanRequest || focusedPlanRequest.nonce === lastHandledNonceRef.current) return;
    const targetItem = items.find(
      (it) => it.id === focusedPlanRequest.itemId && it.city_id === city.id
    );
    if (!targetItem) return;

    lastHandledNonceRef.current = focusedPlanRequest.nonce;

    // Widen filters if the target plan would otherwise be hidden
    if (selectedPersonId !== null) {
      setSelectedPersonId(null);
    }
    if (statusFilter === 'anytime') {
      if (targetItem.item_date !== null) setStatusFilter('all');
    } else if (statusFilter !== 'all' && targetItem.status !== statusFilter) {
      setStatusFilter('all');
    }
    if (targetItem.scope === 'individual') {
      if (!matchesTraveler(targetItem, currentTravelerId)) {
        setViewMode('everyone');
      }
    } else if (viewMode === 'individual') {
      setViewMode('mine');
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
      {(() => {
        const transitTips = city.transit_tips?.trim() || null;
        const exchangeTips = city.exchange_tips?.trim() || null;
        const hasCityTips = Boolean(transitTips || exchangeTips);
        const cityTipsOpen = hasCityTips && expandedTipsCityId === city.id;
        return (
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 min-w-0">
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
              {canEditCity && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setReorderMode((v) => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Plan
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5">
              <div className="text-xs text-slate-500 flex items-center gap-1.5 min-w-0">
                <Calendar className="w-3.5 h-3.5 shrink-0 text-teal-700" />
                <span>
                  {formatDateHeading(city.start_date)} – {formatDateHeading(city.end_date)}
                </span>
              </div>
              {hasCityTips && (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedTipsCityId((prev) => (prev === city.id ? null : city.id))
                  }
                  aria-expanded={cityTipsOpen}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border transition bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100/80 shrink-0"
                >
                  <Lightbulb className="w-3 h-3 shrink-0 text-teal-700" />
                  <span>City Tips</span>
                  {cityTipsOpen ? (
                    <ChevronUp className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  )}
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
          </div>
        );
      })()}

      {reorderMode && canEditCity && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 text-xs text-teal-800 flex items-center justify-between gap-2">
          <span>Tap <strong>↑</strong> or <strong>↓</strong> on any card to adjust its spot in the day. Saves for everyone.</span>
        </div>
      )}

      {/* View Mode Pills + Collapsible Filter Bar (Traveler & Status Chips) */}
      {(() => {
        const hasActiveFilter = selectedPerson !== null || statusFilter !== 'all';
        const statusSummary =
          statusFilter === 'all' ? null : statusFilter === 'anytime' ? 'Anytime' : statusFilter;
        const filterButtonLabel =
          selectedPerson && statusSummary
            ? `${selectedPerson.display_name} · ${statusSummary}`
            : selectedPerson
              ? selectedPerson.display_name
              : statusSummary ?? 'Filter';

        return (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('mine');
                    setSelectedPersonId(null);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg transition ${
                    viewMode === 'mine' && selectedPerson === null
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  My Schedule
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('individual');
                    setSelectedPersonId(null);
                  }}
                  className={`px-2.5 py-1.5 rounded-lg transition ${
                    viewMode === 'individual' && selectedPerson === null
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600'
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
                    viewMode === 'everyone' && selectedPerson === null
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Everyone
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0 max-w-full">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((v) => !v)}
                  aria-expanded={filtersOpen}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition max-w-[160px] ${
                    hasActiveFilter
                      ? 'bg-slate-900 text-white border-slate-900'
                      : filtersOpen
                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate capitalize">{filterButtonLabel}</span>
                </button>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPersonId(null);
                      setStatusFilter('all');
                    }}
                    aria-label="Clear filters"
                    className="p-1.5 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-800 transition shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Collapsible Filter Panel: Traveler Pills + Status Pills */}
            {filtersOpen && (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2.5 shadow-2xs">
                {/* Traveler Chips */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Traveler
                    </span>
                    {selectedPerson && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeGroupForPerson}
                          onChange={(e) => setIncludeGroupForPerson(e.target.checked)}
                          className="accent-teal-700 rounded"
                        />
                        Include group plans
                      </label>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedPersonId(null)}
                      className={`px-2.5 py-1 rounded-full text-xs font-medium border transition whitespace-nowrap ${
                        selectedPersonId === null
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      All
                    </button>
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
                </div>

                {/* Status Chips */}
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Status
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(['all', 'confirmed', 'tentative', 'idea', 'anytime'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium capitalize border transition whitespace-nowrap ${
                          statusFilter === st
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        {st === 'all' ? 'All' : st === 'anytime' ? 'Anytime Ideas' : st}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Grouped Days */}
      {grouped.size === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-700">
            {selectedPerson
              ? `No plans in ${city.name} for ${selectedPerson.display_name}`
              : viewMode === 'individual'
                ? `No individual plans in ${city.name} yet`
                : 'No plans match this filter'}
          </p>
          {(viewMode !== 'mine' || selectedPerson !== null || statusFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setViewMode('mine');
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
              const isLocationsExpanded = expandedLocationsIds.includes(item.id);
              const visibleSpots =
                hasMultipleSpots && !isLocationsExpanded && spots.length > 3 ? spots.slice(0, 3) : spots;
              const hiddenSpotCount = hasMultipleSpots ? Math.max(0, spots.length - visibleSpots.length) : 0;

              const isHighlighted = highlightedPlanId === item.id;

              return (
                <article
                  key={item.id}
                  id={`itinerary-plan-${item.id}`}
                  className={`scroll-mt-32 bg-white border rounded-2xl p-3.5 space-y-2 shadow-2xs transition ${
                    isHighlighted
                      ? 'border-teal-600 ring-2 ring-teal-600/35'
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
                          return (
                            <div
                              key={`${item.id}-loc-${spotIdx}`}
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
                                {(canEditCity || spotUrl) && (
                                  <div className="flex items-center gap-1 shrink-0">
                                    {canEditCity && (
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
