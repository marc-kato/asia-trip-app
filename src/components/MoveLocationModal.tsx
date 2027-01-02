import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarPlus,
  Car,
  Check,
  Clock,
  Lightbulb,
  MapPin,
  Plane,
  Search,
  Ship,
  Sparkles,
  TrainFront,
  User,
  Users,
  X
} from 'lucide-react';
import type {
  City,
  ItemCategory,
  ItemScope,
  ItemStatus,
  ItineraryItem,
  TransitMode,
  Traveler
} from '../data/types';
import { formatIsoDateShort } from '../lib/assistantCardUtils';
import { getItemLocations } from '../lib/itineraryLocations';
import { compareItineraryItems } from '../lib/itinerarySort';
import {
  evaluateLocationHoursForPlan,
  suggestOpenDatesForLocation,
  usePlaceDetails
} from '../lib/placeDetails';
import { inferTransitMode } from '../lib/transitMode';
import type { MoveLocationRequest } from '../lib/tripService';
import { ModalShell } from './ModalShell';

function fallbackLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface MoveLocationModalProps {
  sourceItem: ItineraryItem;
  locationIndex: number;
  cities: City[];
  items: ItineraryItem[];
  travelers: Traveler[];
  currentTravelerId: number;
  todayIso?: string;
  onClose: () => void;
  onConfirm: (req: MoveLocationRequest) => Promise<string | null>;
}

type MoveMode = 'existing' | 'new';

const UNSCHEDULED_KEY = '__unscheduled__';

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

function suggestPlanTitleFromLocation(name: string, fallbackTitle: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === 'Pinned Location') return fallbackTitle;
  const firstSegment = trimmed.split(/\s*[—–·]\s*|,\s+/)[0]?.trim();
  return firstSegment && firstSegment.length >= 2 ? firstSegment : trimmed;
}

function statusDotClass(status: ItemStatus): string {
  if (status === 'confirmed') return 'bg-emerald-600';
  return 'bg-slate-400';
}

export function MoveLocationModal({
  sourceItem,
  locationIndex,
  cities,
  items,
  travelers,
  currentTravelerId,
  todayIso,
  onClose,
  onConfirm
}: MoveLocationModalProps) {
  const effectiveTodayIso = todayIso ?? fallbackLocalTodayIso();
  const sourceLocations = useMemo(() => getItemLocations(sourceItem), [sourceItem]);
  const spot = sourceLocations[locationIndex] ?? null;
  const spotPlaceIds = useMemo(
    () => (spot?.google_place_id ? [spot.google_place_id] : []),
    [spot?.google_place_id]
  );
  const spotDetailsMap = usePlaceDetails(spotPlaceIds);
  const spotDetails = spot?.google_place_id ? (spotDetailsMap[spot.google_place_id] ?? null) : null;
  const isLastLocation = sourceLocations.length === 1;
  const sourceHasExtraDetails = Boolean(
    sourceItem.notes?.trim() || sourceItem.url?.trim() || (sourceItem.rsvp_ids?.length ?? 0) > 0
  );

  const hasOtherPlansInSameCity = useMemo(
    () => items.some((it) => it.id !== sourceItem.id && it.city_id === sourceItem.city_id),
    [items, sourceItem.id, sourceItem.city_id]
  );

  const [mode, setMode] = useState<MoveMode>(() => (hasOtherPlansInSameCity ? 'existing' : 'new'));

  // Existing plan picker state
  const [existingCityId, setExistingCityId] = useState<number | null>(sourceItem.city_id);
  const [targetItemId, setTargetItemId] = useState<number | null>(null);
  const [planFilter, setPlanFilter] = useState('');

  // New plan form state
  const initialCity =
    sourceItem.city_id !== null ? (cities.find((c) => c.id === sourceItem.city_id) ?? null) : null;
  const [newCityId, setNewCityId] = useState<number | null>(initialCity ? initialCity.id : null);
  const [isUnscheduled, setIsUnscheduled] = useState<boolean>(false);
  const [newItemDate, setNewItemDate] = useState<string>(
    sourceItem.item_date ?? initialCity?.start_date ?? cities[0]?.start_date ?? '2027-01-04'
  );
  const [newTitle, setNewTitle] = useState<string>(() =>
    suggestPlanTitleFromLocation(spot?.name ?? '', sourceItem.title)
  );
  const [newTimeLabel, setNewTimeLabel] = useState<string>('');
  const [newCategory, setNewCategory] = useState<ItemCategory>(sourceItem.category);
  const [newTransitMode, setNewTransitMode] = useState<TransitMode>(
    sourceItem.transit_mode ?? inferTransitMode(spot?.name ?? sourceItem.title, spot?.note)
  );
  const [newStatus, setNewStatus] = useState<ItemStatus>(() =>
    sourceItem.status === 'confirmed' ? 'confirmed' : 'idea'
  );
  const [statusTouched, setStatusTouched] = useState(false);
  const [newScope, setNewScope] = useState<ItemScope>(sourceItem.scope);
  const [selectedTravelers, setSelectedTravelers] = useState<number[]>(
    sourceItem.scope === 'individual' && sourceItem.traveler_ids.length > 0
      ? sourceItem.traveler_ids
      : [currentTravelerId]
  );

  // Empty source plan cleanup option (only applicable when moving the last location)
  const [deleteEmptySource, setDeleteEmptySource] = useState<boolean>(
    () => isLastLocation && !sourceHasExtraDetails && hasOtherPlansInSameCity
  );

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const cityCandidatePlans = useMemo(() => {
    return items
      .filter((it) => it.id !== sourceItem.id && it.city_id === existingCityId)
      .sort(compareItineraryItems);
  }, [items, sourceItem.id, existingCityId]);

  const filteredCandidatePlans = useMemo(() => {
    const q = planFilter.trim().toLowerCase();
    if (!q) return cityCandidatePlans;
    return cityCandidatePlans.filter((it) => {
      const dateStr = it.item_date ? formatDateHeading(it.item_date).toLowerCase() : 'anytime ideas';
      return (
        it.title.toLowerCase().includes(q) ||
        dateStr.includes(q) ||
        (it.time_label ?? '').toLowerCase().includes(q)
      );
    });
  }, [cityCandidatePlans, planFilter]);

  const groupedCandidates = useMemo(() => {
    const map = new Map<string, ItineraryItem[]>();
    for (const item of filteredCandidatePlans) {
      const key = item.item_date ?? UNSCHEDULED_KEY;
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [filteredCandidatePlans]);

  if (!spot) {
    return null;
  }

  function handleSwitchMode(nextMode: MoveMode) {
    setMode(nextMode);
    setFormError(null);
  }

  function handleExistingCityChange(nextVal: string) {
    const nextId = nextVal === '' ? null : Number(nextVal);
    setExistingCityId(nextId);
    setTargetItemId(null);
    setPlanFilter('');
    setFormError(null);
  }

  function handleNewCityChange(nextVal: string) {
    const nextId = nextVal === '' ? null : Number(nextVal);
    setNewCityId(nextId);
    if (nextId !== null) {
      const found = cities.find((c) => c.id === nextId);
      if (found) {
        setNewItemDate(found.start_date);
      }
    }
  }

  function toggleTraveler(id: number) {
    setSelectedTravelers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (mode === 'existing') {
      if (targetItemId === null) {
        setFormError('Select a destination plan first.');
        return;
      }
    } else {
      if (!newTitle.trim()) {
        setFormError('Please enter a title for the new plan.');
        return;
      }
      if (!isUnscheduled && !newItemDate) {
        setFormError('Please choose a date or mark as Anytime.');
        return;
      }
    }

    setSaving(true);
    try {
      const req: MoveLocationRequest =
        mode === 'existing'
          ? {
              sourceItemId: sourceItem.id,
              locationIndex,
              destination: { kind: 'existing', targetItemId: targetItemId! },
              deleteEmptySource: isLastLocation ? deleteEmptySource : false
            }
          : {
              sourceItemId: sourceItem.id,
              locationIndex,
              destination: {
                kind: 'new',
                city_id: newCityId,
                item_date: isUnscheduled ? null : newItemDate,
                time_label: newTimeLabel.trim() || null,
                title: newTitle.trim(),
                category: newCategory,
                transit_mode: newCategory === 'transit' ? newTransitMode : null,
                status: newStatus,
                scope: newScope,
                traveler_ids:
                  newScope === 'all'
                    ? []
                    : selectedTravelers.length > 0
                      ? selectedTravelers
                      : [currentTravelerId],
                created_by: currentTravelerId
              },
              deleteEmptySource: isLastLocation ? deleteEmptySource : false
            };

      const err = await onConfirm(req);
      if (err) {
        setFormError(err);
        return;
      }
      onClose();
    } catch {
      setFormError('Could not move location. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell onClose={onClose} ariaLabel="Move Location">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900">Move Location</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
        {/* Moving location summary */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 space-y-1.5">
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 break-words">{spot.name}</div>
            </div>
          </div>
          {spot.note && (
            <div className="flex items-start gap-1.5 rounded-lg bg-slate-100/80 border border-slate-200/80 px-2 py-1.5 text-[11px] text-slate-700 leading-snug">
              <Lightbulb className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 whitespace-pre-line break-words">{spot.note}</span>
            </div>
          )}
          {spot.hours_note && (
            <div className="flex items-start gap-1.5 pl-6 text-[11px] text-slate-600">
              <Clock className="w-3 h-3 text-teal-700 shrink-0 mt-0.5" />
              <span className="min-w-0 flex-1 break-words">{spot.hours_note}</span>
            </div>
          )}
          <div className="text-[11px] text-slate-500 pl-6">
            From <span className="font-medium text-slate-700">{sourceItem.title}</span> ·{' '}
            {sourceItem.item_date ? formatDateHeading(sourceItem.item_date) : 'Anytime Ideas'}
          </div>
        </div>

        {/* Destination mode toggle */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleSwitchMode('existing')}
            className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
              mode === 'existing'
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            Existing Plan
          </button>
          <button
            type="button"
            onClick={() => handleSwitchMode('new')}
            className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
              mode === 'new'
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
            }`}
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            New Plan
          </button>
        </div>

        {mode === 'existing' ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Destination City</label>
              <select
                value={existingCityId === null ? '' : String(existingCityId)}
                onChange={(e) => handleExistingCityChange(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
              >
                <option value="">Travel / Transit (No City)</option>
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {cityCandidatePlans.length > 6 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={planFilter}
                  onChange={(e) => setPlanFilter(e.target.value)}
                  placeholder="Filter plans by name or day…"
                  className="w-full pl-8 pr-3 py-1.5 text-base sm:text-xs rounded-xl border border-slate-200 bg-white"
                />
              </div>
            )}

            {groupedCandidates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center space-y-2">
                <p className="text-xs text-slate-600">
                  {cityCandidatePlans.length === 0
                    ? 'No other plans in this city yet.'
                    : 'No plans match that filter.'}
                </p>
                {cityCandidatePlans.length === 0 && (
                  <button
                    type="button"
                    onClick={() => handleSwitchMode('new')}
                    className="text-xs font-semibold text-teal-700 hover:underline"
                  >
                    Create a new plan instead →
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-0.5">
                {groupedCandidates.map(([dateKey, dayPlans]) => {
                  const isAnytime = dateKey === UNSCHEDULED_KEY;
                  const dayEval =
                    !isAnytime && spot
                      ? evaluateLocationHoursForPlan({
                          location: spot,
                          details: spotDetails,
                          itemDate: dateKey,
                          timeLabel: null,
                          todayIso: effectiveTodayIso
                        })
                      : null;
                  const isClosedOnDay = Boolean(dayEval?.isClosedDay);
                  return (
                    <div key={dateKey} className="space-y-1">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-1 flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1">
                          {isAnytime ? (
                            <>
                              <Sparkles className="w-3 h-3 text-teal-700" />
                              <span className="text-teal-700">Anytime Ideas</span>
                            </>
                          ) : (
                            <span>{formatDateHeading(dateKey)}</span>
                          )}
                        </span>
                        {isClosedOnDay && dayEval?.timeConflict && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-200 text-[10px] font-semibold normal-case tracking-normal">
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            {dayEval.timeConflict}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        {dayPlans.map((plan) => {
                          const selected = targetItemId === plan.id;
                          const locCount = getItemLocations(plan).length;
                          return (
                            <button
                              key={plan.id}
                              type="button"
                              onClick={() => {
                                setTargetItemId(plan.id);
                                setFormError(null);
                              }}
                              className={`w-full text-left px-3 py-2 rounded-xl border transition flex items-center justify-between gap-2 ${
                                selected
                                  ? 'bg-teal-50 border-teal-600 ring-1 ring-teal-600'
                                  : isClosedOnDay
                                    ? 'bg-red-50/40 border-red-200/80 hover:border-red-300'
                                    : 'bg-white border-slate-200 hover:border-teal-400'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass(plan.status)}`}
                                  />
                                  <span className="text-xs font-semibold text-slate-900 truncate">
                                    {plan.title}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 pl-3.5 text-[11px] text-slate-500">
                                  {plan.time_label && (
                                    <span className="inline-flex items-center gap-0.5">
                                      <Clock className="w-2.5 h-2.5" />
                                      {plan.time_label}
                                    </span>
                                  )}
                                  <span>
                                    {locCount === 0
                                      ? 'No locations yet'
                                      : `${locCount} ${locCount === 1 ? 'location' : 'locations'}`}
                                  </span>
                                </div>
                              </div>
                              <span
                                className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                  selected
                                    ? 'bg-teal-700 border-teal-700 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {selected && <Check className="w-3 h-3" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* City & Date */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">City</label>
                <select
                  value={newCityId === null ? '' : String(newCityId)}
                  onChange={(e) => handleNewCityChange(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
                >
                  <option value="">Travel / Transit (No City)</option>
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <label className="text-xs font-semibold text-slate-700">Date</label>
                  <label className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isUnscheduled}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setIsUnscheduled(next);
                        if (!statusTouched) {
                          setNewStatus(next ? 'idea' : sourceItem.status === 'confirmed' ? 'confirmed' : 'idea');
                        }
                      }}
                      className="accent-teal-700 rounded"
                    />
                    Anytime
                  </label>
                </div>
                <input
                  type="date"
                  required={!isUnscheduled}
                  disabled={isUnscheduled}
                  value={isUnscheduled ? '' : newItemDate}
                  onChange={(e) => setNewItemDate(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
            </div>

            {!isUnscheduled && newItemDate && spot && (() => {
              const newDateEval = evaluateLocationHoursForPlan({
                location: spot,
                details: spotDetails,
                itemDate: newItemDate,
                timeLabel: newTimeLabel.trim() || null,
                todayIso: effectiveTodayIso
              });
              if (!newDateEval) return null;
              const destCity = newCityId !== null ? (cities.find((c) => c.id === newCityId) ?? null) : null;
              const spotLabel =
                spotDetails?.displayName?.trim() ||
                spot.name.trim().split(',')[0]?.trim() ||
                sourceItem.title;

              if (newDateEval.isClosedDay) {
                const openDates = suggestOpenDatesForLocation({
                  details: spotDetails,
                  hoursNote: spot.hours_note,
                  city: destCity,
                  excludeDate: newItemDate,
                  todayIso: effectiveTodayIso,
                  maxSuggestions: 3
                });
                return (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-900 space-y-1.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                      <span className="leading-snug font-medium">
                        &ldquo;{spotLabel}&rdquo; is closed on {formatIsoDateShort(newItemDate)}.
                      </span>
                    </div>
                    {openDates.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pl-6">
                        <span className="text-[11px] font-medium text-red-700/90">Open days:</span>
                        {openDates.map((suggestion) => (
                          <button
                            key={suggestion.date}
                            type="button"
                            onClick={() => {
                              setIsUnscheduled(false);
                              setNewItemDate(suggestion.date);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white border border-red-300 text-[11px] font-semibold text-red-900 hover:bg-red-100 transition"
                          >
                            Move to {suggestion.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }

              if (newDateEval.timeConflict) {
                return (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span className="leading-snug">
                      &ldquo;{spotLabel}&rdquo; {newDateEval.timeConflict.toLowerCase()}
                      {newDateEval.dayHoursText ? ` (${newDateEval.dayLabel}: ${newDateEval.dayHoursText})` : ''}.
                    </span>
                  </div>
                );
              }

              return null;
            })()}

            {/* New Plan Title */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">New Plan Title *</label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Bar Leone or Shinjuku Dinner"
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            {/* Time / Category / Status */}
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Time</label>
                <input
                  type="text"
                  value={newTimeLabel}
                  onChange={(e) => setNewTimeLabel(e.target.value)}
                  placeholder="6:30 PM"
                  className="w-full px-2.5 py-2 text-base sm:text-xs rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as ItemCategory)}
                  className="w-full px-2 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-white"
                >
                  <option value="activity">Activity</option>
                  <option value="food">Food</option>
                  <option value="coffee">Coffee / Café</option>
                  <option value="bars">Bars</option>
                  <option value="sight">Sight</option>
                  <option value="transit">Transit</option>
                  <option value="special">Special</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Status</label>
                <select
                  value={newStatus}
                  onChange={(e) => {
                    setNewStatus(e.target.value as ItemStatus);
                    setStatusTouched(true);
                  }}
                  className="w-full px-2 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-white"
                >
                  <option value="confirmed">Confirmed</option>
                  <option value="idea">Idea</option>
                </select>
              </div>
            </div>

            {newCategory === 'transit' && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">Transport Icon</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      ['plane', 'Plane', Plane],
                      ['car', 'Car', Car],
                      ['train', 'Train', TrainFront],
                      ['boat', 'Boat', Ship]
                    ] as const
                  ).map(([val, label, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setNewTransitMode(val)}
                      className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl border text-xs font-semibold transition ${
                        newTransitMode === val
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Scope Picker */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">Who is this plan for?</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewScope('all')}
                  className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                    newScope === 'all'
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  All Travelers
                </button>
                <button
                  type="button"
                  onClick={() => setNewScope('individual')}
                  className={`flex items-center justify-center gap-2 py-2 px-3 rounded-xl border text-xs font-semibold transition ${
                    newScope === 'individual'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  Just Me / Select
                </button>
              </div>
              {newScope === 'individual' && (
                <div className="pt-1 flex flex-wrap gap-1.5">
                  {travelers.map((t) => {
                    const active = selectedTravelers.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleTraveler(t.id)}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        {t.display_name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Option to clean up empty source plan when moving its last location */}
        {isLastLocation && (
          <label className="flex items-start gap-2 rounded-xl bg-amber-50/70 border border-amber-200/80 px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={deleteEmptySource}
              onChange={(e) => setDeleteEmptySource(e.target.checked)}
              className="mt-0.5 accent-teal-700 rounded"
            />
            <span className="text-xs text-slate-700 leading-snug">
              <span className="font-semibold">Delete “{sourceItem.title}”</span> after moving (it will have no
              locations left)
              {sourceHasExtraDetails && (
                <span className="block text-[11px] text-amber-800 mt-0.5">
                  Unchecked by default because this plan has notes, a link, or RSVPs.
                </span>
              )}
            </span>
          </label>
        )}

        {formError && (
          <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
            {formError}
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || (mode === 'existing' && targetItemId === null)}
            className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-50 transition"
          >
            {saving ? 'Moving…' : 'Move Location'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
