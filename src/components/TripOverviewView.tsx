import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  CalendarDays,
  Car,
  ChevronRight,
  MapPin,
  Pencil,
  Plane,
  Plus,
  RotateCcw,
  Ship,
  Sparkles,
  TrainFront
} from 'lucide-react';
import type { City, Flight, ItineraryItem, Stay, TransitMode, TravelDay, Traveler } from '../data/types';
import {
  compareDayEntries,
  compareItineraryItems,
  computeReorderedDayEntryUpdates,
  extractShortTimeLabel,
  isDayEntryCustomSorted,
  type DayEntry,
  type DayEntrySortUpdate
} from '../lib/itinerarySort';
import { getItemLocations } from '../lib/itineraryLocations';
import { resolveDayTransitModes } from '../lib/transitMode';

export interface OpenTravelDayRequest {
  dateIso: string;
  travelDay: TravelDay | null;
  suggestedTitle: string;
  suggestedIcon: TransitMode | null;
}

interface TripOverviewViewProps {
  cities: City[];
  stays: Stay[];
  items: ItineraryItem[];
  flights: Flight[];
  travelDays: TravelDay[];
  travelers: Traveler[];
  currentTravelerId: number;
  todayIso: string;
  canEdit: boolean;
  onOpenCity: (cityId: number) => void;
  onEditPlan: (item: ItineraryItem) => void;
  onOpenFlights: () => void;
  onAddTravelDay: (suggestedDate: string) => void;
  onOpenTravelDay: (req: OpenTravelDayRequest) => void;
  onReorderDayEntries: (updates: DayEntrySortUpdate[]) => Promise<void>;
}

interface CityAccent {
  dot: string;
}

const CITY_ACCENTS: Record<string, CityAccent> = {
  macau: { dot: '#d97706' }, // Amber
  'hong-kong': { dot: '#e11d48' }, // Rose
  vientiane: { dot: '#0ea5e9' }, // Sky Blue
  'luang-prabang': { dot: '#16a34a' }, // True Green
  bangkok: { dot: '#7c3aed' } // Violet
};

// Distinct secondary hues for custom / side-trip cities so added stops never collide with the main route
const FALLBACK_CITY_ACCENTS: CityAccent[] = [
  { dot: '#c026d3' }, // Fuchsia
  { dot: '#ea580c' }, // Orange
  { dot: '#06b6d4' }, // Cyan
  { dot: '#65a30d' }, // Lime
  { dot: '#ec4899' }, // Pink
  { dot: '#ca8a04' } // Yellow-Gold
];

const NEUTRAL_CITY_ACCENT: CityAccent = { dot: '#64748b' };

function hashSlug(slug: string): number {
  let hash = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    hash ^= slug.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function getCityStyle(slug: string | undefined): CityAccent {
  if (!slug) return NEUTRAL_CITY_ACCENT;
  const preset = CITY_ACCENTS[slug];
  if (preset) return preset;
  return FALLBACK_CITY_ACCENTS[hashSlug(slug) % FALLBACK_CITY_ACCENTS.length];
}

function isValidIsoDate(iso: string | null | undefined): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDaysIso(iso: string, days: number): string {
  if (!isValidIsoDate(iso)) return iso;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getFlightSpanDays(f: Flight): number {
  const match = f.arrive_label.match(/\(\+(\d+)\)/);
  if (!match) return 0;
  const extra = Number(match[1]);
  return Number.isFinite(extra) && extra > 0 ? Math.min(extra, 3) : 0;
}

function formatDayParts(iso: string): { weekday: string; monthDay: string; dayNum: number; dow: number } {
  if (!isValidIsoDate(iso)) {
    return { weekday: '', monthDay: iso, dayNum: 0, dow: 0 };
  }
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return {
    weekday: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    monthDay: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
    dayNum: d,
    dow: dt.getUTCDay()
  };
}

function getTravelDayIcon(icon: TransitMode | null) {
  if (icon === 'plane') return Plane;
  if (icon === 'car') return Car;
  if (icon === 'train') return TrainFront;
  if (icon === 'boat') return Ship;
  return CalendarDays;
}

type RenderSegment =
  | { kind: 'flight'; flight: Flight }
  | { kind: 'travel_day'; travelDay: TravelDay }
  | { kind: 'plans'; plans: ItineraryItem[] };

function groupEntriesForDisplay(entries: DayEntry[]): RenderSegment[] {
  const segments: RenderSegment[] = [];
  for (const entry of entries) {
    if (entry.kind === 'plan') {
      const last = segments[segments.length - 1];
      if (last && last.kind === 'plans') {
        last.plans.push(entry.item);
      } else {
        segments.push({ kind: 'plans', plans: [entry.item] });
      }
    } else if (entry.kind === 'flight') {
      segments.push({ kind: 'flight', flight: entry.flight });
    } else {
      segments.push({ kind: 'travel_day', travelDay: entry.travelDay });
    }
  }
  return segments;
}

export function TripOverviewView({
  cities,
  stays,
  items,
  flights,
  travelDays,
  travelers,
  currentTravelerId,
  todayIso,
  canEdit,
  onOpenCity,
  onEditPlan,
  onOpenFlights,
  onAddTravelDay,
  onOpenTravelDay,
  onReorderDayEntries
}: TripOverviewViewProps) {
  const [scopeMode, setScopeMode] = useState<'mine' | 'everyone'>('mine');
  const [showCalendar, setShowCalendar] = useState(true);
  const [reorderMode, setReorderMode] = useState(false);

  const cityById = useMemo(() => new Map(cities.map((c) => [c.id, c])), [cities]);
  const travelerName = travelers.find((t) => t.id === currentTravelerId)?.display_name ?? 'You';

  const scopedCities = useMemo(() => {
    if (scopeMode === 'everyone') return cities;
    return cities.filter(
      (c) => (c.scope ?? 'all') === 'all' || (c.traveler_ids ?? []).includes(currentTravelerId)
    );
  }, [cities, scopeMode, currentTravelerId]);

  function matchesCurrentTraveler(item: ItineraryItem): boolean {
    if (item.scope === 'all') return true;
    if (item.traveler_ids.length > 0) return item.traveler_ids.includes(currentTravelerId);
    return item.created_by === currentTravelerId;
  }

  function matchesCurrentTravelerDay(day: TravelDay): boolean {
    if (day.scope === 'all') return true;
    if (day.traveler_ids.length > 0) return day.traveler_ids.includes(currentTravelerId);
    return day.created_by === currentTravelerId;
  }

  const scopedTravelDays = useMemo(() => {
    if (scopeMode === 'everyone') return travelDays;
    return travelDays.filter(matchesCurrentTravelerDay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [travelDays, scopeMode, currentTravelerId]);

  const travelDayByIso = useMemo(
    () => new Map(scopedTravelDays.map((td) => [td.day_date, td])),
    [scopedTravelDays]
  );

  // Compute full trip date span for the active scope
  const tripDates = useMemo(() => {
    const allDates: string[] = [];
    for (const c of scopedCities) {
      if (isValidIsoDate(c.start_date)) allDates.push(c.start_date);
      if (isValidIsoDate(c.end_date)) allDates.push(c.end_date);
    }
    for (const f of flights) {
      if (isValidIsoDate(f.flight_date)) {
        allDates.push(f.flight_date);
        const span = getFlightSpanDays(f);
        if (span > 0) {
          allDates.push(addDaysIso(f.flight_date, span));
        }
      }
    }
    for (const td of scopedTravelDays) {
      if (isValidIsoDate(td.day_date)) allDates.push(td.day_date);
    }
    for (const it of items) {
      if (isValidIsoDate(it.item_date) && (scopeMode === 'everyone' || matchesCurrentTraveler(it))) {
        allDates.push(it.item_date);
      }
    }
    if (allDates.length === 0) return [];
    allDates.sort();
    const start = allDates[0];
    const end = allDates[allDates.length - 1];

    const list: string[] = [];
    let cur = start;
    let guard = 0;
    while (cur <= end && guard < 180) {
      list.push(cur);
      cur = addDaysIso(cur, 1);
      guard += 1;
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedCities, scopedTravelDays, flights, items, scopeMode, currentTravelerId]);

  // Build per-day summary records
  const daySummaries = useMemo(() => {
    return tripDates.map((iso) => {
      // Determine primary city for this day (on transition days where one city ends and next starts, pick the destination city!)
      const matchingCities = scopedCities.filter((c) => iso >= c.start_date && iso <= c.end_date);
      const city =
        matchingCities.find((c) => c.start_date === iso) ??
        matchingCities[matchingCities.length - 1] ??
        null;

      const travelDay = travelDayByIso.get(iso) ?? null;
      const dayFlights = flights.filter((f) => f.flight_date === iso);
      const inFlightFlights = flights.filter((f) => {
        const span = getFlightSpanDays(f);
        if (span < 2) return false;
        const arrivalIso = addDaysIso(f.flight_date, span);
        return iso > f.flight_date && iso < arrivalIso;
      });

      // Night's hotel: check_in <= iso < check_out
      const nightStays = stays.filter((s) => iso >= s.check_in && iso < s.check_out);
      const myStays = nightStays.filter((s) => s.traveler_ids.includes(currentTravelerId));
      const shownStays = scopeMode === 'mine' && myStays.length > 0 ? myStays : nightStays;

      const dayPlans = items
        .filter((it) => it.item_date === iso)
        .filter((it) => (scopeMode === 'everyone' ? true : matchesCurrentTraveler(it)))
        .sort(compareItineraryItems);

      const targetCityId =
        city?.id ??
        dayPlans.find((p) => p.city_id !== null)?.city_id ??
        shownStays[0]?.city_id ??
        null;
      const isNonCityDay = targetCityId === null;

      // Build unified, chronologically-sorted & user-reorderable entries for this day
      const dayEntries: DayEntry[] = [];
      for (const f of dayFlights) {
        dayEntries.push({ kind: 'flight', id: f.id, flight: f });
      }
      if (!isNonCityDay && travelDay) {
        dayEntries.push({ kind: 'travel_day', id: travelDay.id, travelDay });
      }
      for (const p of dayPlans) {
        dayEntries.push({ kind: 'plan', id: p.id, item: p });
      }
      dayEntries.sort(compareDayEntries);

      // Build ordered city transition chain for multi-city days (e.g., "Macau → Hong Kong")
      const orderedCities: City[] = [];
      const seenCityIds = new Set<number>();
      const pushCity = (c: City | undefined | null) => {
        if (c && !seenCityIds.has(c.id)) {
          seenCityIds.add(c.id);
          orderedCities.push(c);
        }
      };

      // 1. Departing city first if two city date ranges overlap on this day
      const sortedMatching = [...matchingCities].sort(
        (a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order
      );
      if (sortedMatching.length > 1) {
        for (const c of sortedMatching) {
          if (c.id !== city?.id) pushCity(c);
        }
      }

      // 2. Any cities with chronological plans on this day (e.g. Breakfast in Macau before Dinner in HK)
      for (const p of dayPlans) {
        if (p.city_id !== null) {
          pushCity(cityById.get(p.city_id));
        }
      }

      // 3. Destination / overnight city at the end if not already added
      pushCity(city);

      // Collect unique transport modes in the exact order shown on this day card (max 2 for calendar clarity)
      const transitModes = resolveDayTransitModes({
        inFlightFlights,
        dayEntries,
        headerTravelDay: isNonCityDay ? travelDay : null
      });

      return {
        iso,
        city,
        targetCityId,
        isNonCityDay,
        travelDay,
        dayCities: orderedCities,
        dayFlights,
        inFlightFlights,
        dayEntries,
        transitModes,
        shownStays,
        dayPlans
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripDates, scopedCities, travelDayByIso, flights, stays, items, scopeMode, currentTravelerId]);

  const summaryByIso = useMemo(
    () => new Map(daySummaries.map((d) => [d.iso, d])),
    [daySummaries]
  );

  // Build 7-column Sun-Sat mini-calendar cells padded to full weeks
  const calendarCells = useMemo(() => {
    if (tripDates.length === 0) return [];
    const firstDow = formatDayParts(tripDates[0]).dow;
    const lastDow = formatDayParts(tripDates[tripDates.length - 1]).dow;
    const cells: Array<string | null> = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (const iso of tripDates) cells.push(iso);
    for (let i = lastDow + 1; i < 7; i++) cells.push(null);
    return cells;
  }, [tripDates]);

  const unscheduledCount = useMemo(
    () =>
      items
        .filter((it) => it.item_date === null)
        .filter((it) => (scopeMode === 'everyone' ? true : matchesCurrentTraveler(it))).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, scopeMode, currentTravelerId]
  );

  const unscheduledTravelPlans = useMemo(
    () =>
      items
        .filter((it) => it.item_date === null && it.city_id === null)
        .filter((it) => (scopeMode === 'everyone' ? true : matchesCurrentTraveler(it)))
        .sort(compareItineraryItems),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, scopeMode, currentTravelerId]
  );

  function scrollToDay(iso: string) {
    const el = document.getElementById(`overview-day-${iso}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  return (
    <div className="space-y-3 pb-24 min-w-0 max-w-full">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">Whole Trip at a Glance</h2>
            <p className="text-xs text-slate-500">
              {tripDates.length} days · {scopedCities.length} cities
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => setReorderMode((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold shrink-0 transition ${
                    reorderMode
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-teal-600'
                  }`}
                  title="Reorder flights, travel highlights, and plans within a day"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  {reorderMode ? 'Done' : 'Reorder'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAddTravelDay(tripDates.length > 0 ? addDaysIso(tripDates[0], -1) : '2027-01-03')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-800 shrink-0 transition"
                  title="Add a custom travel day card"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Day
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setShowCalendar((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 shrink-0"
            >
              <CalendarDays className="w-3.5 h-3.5 text-teal-700" />
              {showCalendar ? 'Hide Cal' : 'Mini Cal'}
            </button>
          </div>
        </div>

        {/* Route Legend */}
        <div className="flex flex-wrap gap-1.5">
          {scopedCities.map((c) => {
            const st = getCityStyle(c.slug);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onOpenCity(c.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-700 hover:border-teal-600"
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: st.dot }} />
                {c.name}
                {c.scope === 'individual' && (
                  <span className="text-[9px] text-indigo-700 font-bold">Side</span>
                )}
              </button>
            );
          })}
        </div>

        {/* My Trip vs Everyone Toggle */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
          <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setScopeMode('mine')}
              className={`px-3 py-1 rounded-lg transition ${
                scopeMode === 'mine' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600'
              }`}
            >
              My Trip ({travelerName})
            </button>
            <button
              type="button"
              onClick={() => setScopeMode('everyone')}
              className={`px-3 py-1 rounded-lg transition ${
                scopeMode === 'everyone' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600'
              }`}
            >
              Everyone
            </button>
          </div>
          {unscheduledCount > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700">
              <Sparkles className="w-3 h-3" />
              {unscheduledCount} Anytime
            </span>
          )}
        </div>
      </div>

      {reorderMode && canEdit && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 text-xs text-teal-800">
          Tap <strong>↑</strong> or <strong>↓</strong> on any item to adjust its order in the day (updates mini-calendar icons too). Saves for everyone.
        </div>
      )}

      {/* Compact 3-Week Mini Calendar Strip (Tap any date to jump) */}
      {showCalendar && calendarCells.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-1.5 shadow-2xs">
          <div className="grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((iso, idx) => {
              if (!iso) return <div key={`blank-${idx}`} className="h-10" />;
              const sum = summaryByIso.get(iso);
              const { dayNum, monthDay } = formatDayParts(iso);
              const dayCities = sum?.dayCities ?? [];
              const isMultiCity = dayCities.length >= 2;
              const fromDot = isMultiCity ? getCityStyle(dayCities[0].slug).dot : null;
              const toDot = isMultiCity
                ? getCityStyle(dayCities[dayCities.length - 1].slug).dot
                : null;
              const singleDot = getCityStyle(sum?.city?.slug).dot;
              const isToday = iso === todayIso;
              const transitModes = sum?.transitModes ?? [];
              const planCount = sum?.dayPlans.length ?? 0;

              const cellTitle =
                dayCities.length > 0
                  ? `${monthDay}: ${dayCities.map((c) => c.name).join(' → ')}${sum?.travelDay ? ` · ${sum.travelDay.title}` : ''}`
                  : sum?.travelDay
                    ? `${monthDay}: ${sum.travelDay.title}`
                    : sum?.inFlightFlights && sum.inFlightFlights.length > 0
                      ? `${monthDay}: In Flight (${sum.inFlightFlights[0].route})`
                      : monthDay;

              return (
                <button
                  key={iso}
                  type="button"
                  title={cellTitle}
                  onClick={() => scrollToDay(iso)}
                  className={`h-10 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition text-xs font-bold relative ${
                    isToday
                      ? 'ring-2 ring-teal-700 bg-teal-50 border-teal-600 text-teal-900'
                      : 'bg-slate-50 border-slate-200 hover:border-teal-600 text-slate-800'
                  }`}
                >
                  <span className="leading-none">{dayNum}</span>
                  <span className="flex items-center gap-0.5 h-2.5">
                    {isMultiCity && fromDot && toDot ? (
                      <span className="inline-flex items-center gap-[2px] shrink-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: fromDot }}
                        />
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: toDot }}
                        />
                      </span>
                    ) : (
                      <span
                        className="w-[7px] h-[7px] rounded-full shrink-0"
                        style={{ backgroundColor: singleDot }}
                      />
                    )}
                    {transitModes.map((m) =>
                      m === 'plane' ? (
                        <Plane key={m} className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                      ) : m === 'car' ? (
                        <Car key={m} className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                      ) : m === 'train' ? (
                        <TrainFront key={m} className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                      ) : (
                        <Ship key={m} className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                      )
                    )}
                    {transitModes.length === 0 && planCount > 0 && (
                      <span className="text-[9px] font-semibold text-slate-400 leading-none">
                        {planCount}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Compact Day-by-Day Full Trip Timeline */}
      <div className="space-y-2">
        {daySummaries.map(
          ({
            iso,
            city,
            targetCityId,
            isNonCityDay,
            travelDay,
            dayCities,
            dayFlights,
            inFlightFlights,
            dayEntries,
            shownStays
          }) => {
            const { weekday, monthDay } = formatDayParts(iso);
            const isMultiCityCard = dayCities.length >= 2;
            const cardFromDot = isMultiCityCard ? getCityStyle(dayCities[0].slug).dot : null;
            const cardToDot = isMultiCityCard
              ? getCityStyle(dayCities[dayCities.length - 1].slug).dot
              : null;
            const cardSingleDot = getCityStyle(city?.slug).dot;
            const isToday = iso === todayIso;
            const hasCustomOrder = dayEntries.some(isDayEntryCustomSorted);

            const defaultTravelLabel =
              dayFlights.length > 0
                ? `Departure · ${dayFlights[0].route}`
                : inFlightFlights.length > 0
                  ? `In Flight · ${inFlightFlights[0].route}`
                  : 'Travel Day';
            const suggestedTravelIcon: TransitMode | null =
              dayFlights.length > 0 || inFlightFlights.length > 0 ? 'plane' : null;

            const headerCityLabel =
              dayCities.length > 1
                ? dayCities.map((c) => c.name).join(' → ')
                : city
                  ? city.name
                  : travelDay
                    ? travelDay.title
                    : defaultTravelLabel;

            const segments = groupEntriesForDisplay(dayEntries);

            return (
              <div
                key={iso}
                id={`overview-day-${iso}`}
                className={`w-full text-left bg-white border rounded-2xl p-3 flex items-start gap-3 transition hover:border-teal-600/60 shadow-2xs ${
                  isToday ? 'border-teal-700 ring-1 ring-teal-700' : 'border-slate-200'
                }`}
              >
                {/* Left Date + City Color Bar */}
                <div className="w-16 shrink-0 flex flex-col items-start gap-1">
                  <div className="flex items-center gap-1.5">
                    {isMultiCityCard && cardFromDot && cardToDot ? (
                      <span className="inline-flex items-center gap-[3px] shrink-0">
                        <span
                          className="w-[7px] h-[7px] rounded-full shrink-0"
                          style={{ backgroundColor: cardFromDot }}
                        />
                        <span
                          className="w-[7px] h-[7px] rounded-full shrink-0"
                          style={{ backgroundColor: cardToDot }}
                        />
                      </span>
                    ) : (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: cardSingleDot }}
                      />
                    )}
                    <span className="text-[11px] font-bold uppercase text-slate-500">{weekday}</span>
                  </div>
                  <div className="text-xs font-bold text-slate-900 leading-tight">{monthDay}</div>
                  {isToday && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-teal-700 text-white font-bold">
                      TODAY
                    </span>
                  )}
                </div>

                {/* Right Compact Agenda */}
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    {!isNonCityDay ? (
                      <button
                        type="button"
                        onClick={() => onOpenCity(targetCityId)}
                        className="flex-1 flex items-center justify-between gap-2 min-w-0 text-xs font-bold text-slate-900 hover:text-teal-700 transition"
                      >
                        <span className="truncate">{headerCityLabel}</span>
                        {!(reorderMode && canEdit && dayEntries.length > 1 && hasCustomOrder) && (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                      </button>
                    ) : canEdit ? (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenTravelDay({
                            dateIso: iso,
                            travelDay,
                            suggestedTitle: travelDay?.title ?? defaultTravelLabel,
                            suggestedIcon: travelDay ? travelDay.icon : suggestedTravelIcon
                          })
                        }
                        title={`Edit or manage ${monthDay}`}
                        className="flex-1 flex items-center justify-between gap-2 min-w-0 text-xs font-bold text-slate-800 hover:text-teal-700 transition"
                      >
                        <span className="truncate flex items-center gap-1.5">
                          <span className="truncate">{headerCityLabel}</span>
                          {travelDay?.scope === 'individual' && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold shrink-0">
                              Personal
                            </span>
                          )}
                        </span>
                        {!(reorderMode && dayEntries.length > 1 && hasCustomOrder) && (
                          <Pencil className="w-3 h-3 text-slate-400 shrink-0" />
                        )}
                      </button>
                    ) : (
                      <span className="text-xs font-bold text-slate-700 truncate">
                        {headerCityLabel}
                      </span>
                    )}

                    {reorderMode && canEdit && dayEntries.length > 1 && hasCustomOrder && (
                      <button
                        type="button"
                        onClick={() => {
                          const resets: DayEntrySortUpdate[] = dayEntries
                            .filter(isDayEntryCustomSorted)
                            .map((entry) => ({ kind: entry.kind, id: entry.id, sort_order: 0 }));
                          void onReorderDayEntries(resets);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 bg-white text-[10px] font-semibold text-slate-600 hover:text-teal-700 hover:border-teal-600 shrink-0 transition"
                        title="Snap this day back to chronological time order"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        Sort by Time
                      </button>
                    )}
                  </div>

                  {/* Hotel that night (pinned at top of day card under the city header) */}
                  {shownStays.length > 0 && (
                    <div className="flex items-center gap-1 text-[11px] text-slate-600">
                      <Building2 className="w-3 h-3 text-teal-700 shrink-0" />
                      <span className="truncate font-medium">
                        {shownStays.map((s) => s.name).join(' · ')}
                      </span>
                    </div>
                  )}

                  {/* Custom Travel Day Subtitle / Notes (non-city day) */}
                  {isNonCityDay && travelDay?.notes && (
                    <p className="text-[11px] text-slate-600 leading-snug">{travelDay.notes}</p>
                  )}

                  {/* Overnight / Date-Line in-flight badge on intermediate days */}
                  {dayFlights.length === 0 && inFlightFlights.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {inFlightFlights.map((f) => (
                        <button
                          key={`inflight-${f.id}`}
                          type="button"
                          onClick={onOpenFlights}
                          title="View or edit flight in Stays & Flights"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold transition max-w-full"
                        >
                          <Plane className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            In flight · {f.route} {f.flight_no ? `(${f.flight_no})` : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Unified Chronological / Reorderable Day Entries (Flights, Travel Highlights, Plans) */}
                  {dayEntries.length > 0 ? (
                    reorderMode && canEdit ? (
                      <div className="space-y-1">
                        {dayEntries.map((entry, idx) => {
                          let label = '';
                          let timeHint: string | null = null;
                          let badge = null;

                          if (entry.kind === 'flight') {
                            const f = entry.flight;
                            label = `${f.route}${f.flight_no ? ` (${f.flight_no})` : ''}`;
                            timeHint = extractShortTimeLabel(f.depart_label);
                            badge = <Plane className="w-3 h-3 shrink-0 text-indigo-600" />;
                          } else if (entry.kind === 'travel_day') {
                            const td = entry.travelDay;
                            const Icon = getTravelDayIcon(td.icon);
                            label = td.title;
                            timeHint = td.time_label ?? null;
                            badge = <Icon className="w-3 h-3 shrink-0 text-teal-700" />;
                          } else {
                            const p = entry.item;
                            const planCity = p.city_id !== null ? cityById.get(p.city_id) : undefined;
                            const showCityHint = city && planCity && planCity.id !== city.id;
                            const showTravelHint = Boolean(city && p.city_id === null);
                            const prefix = showCityHint
                              ? `[${planCity.name}] `
                              : showTravelHint
                                ? '[Travel] '
                                : '';
                            label = `${prefix}${p.title}`;
                            timeHint = p.time_label;
                            const dotColor =
                              p.status === 'confirmed'
                                ? 'bg-emerald-600'
                                : p.status === 'tentative'
                                  ? 'bg-amber-600'
                                  : 'bg-slate-400';
                            badge = <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />;
                          }

                          const rowTone =
                            entry.kind === 'flight'
                              ? 'bg-indigo-50/70 border-indigo-200/80 text-indigo-900'
                              : entry.kind === 'travel_day'
                                ? 'bg-teal-50/70 border-teal-200/80 text-teal-900'
                                : 'bg-slate-50 border-slate-200 text-slate-800';

                          return (
                            <div
                              key={`${entry.kind}-${entry.id}`}
                              className={`flex items-center justify-between gap-2 rounded-xl border px-2 py-1.5 ${rowTone}`}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                {badge}
                                <span className="text-[11px] font-semibold truncate">{label}</span>
                                {timeHint && (
                                  <span className="text-[10px] font-medium opacity-70 shrink-0">
                                    · {timeHint}
                                  </span>
                                )}
                              </div>
                              {dayEntries.length > 1 && (
                                <div className="inline-flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => {
                                      const updates = computeReorderedDayEntryUpdates(dayEntries, idx, idx - 1);
                                      void onReorderDayEntries(updates);
                                    }}
                                    aria-label={`Move ${label} up`}
                                    className="p-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 disabled:opacity-35 transition"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === dayEntries.length - 1}
                                    onClick={() => {
                                      const updates = computeReorderedDayEntryUpdates(dayEntries, idx, idx + 1);
                                      void onReorderDayEntries(updates);
                                    }}
                                    aria-label={`Move ${label} down`}
                                    className="p-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:border-teal-600 hover:text-teal-700 disabled:opacity-35 transition"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {segments.map((seg, segIdx) => {
                          if (seg.kind === 'flight') {
                            const f = seg.flight;
                            const departTime = extractShortTimeLabel(f.depart_label);
                            return (
                              <div key={`flight-${f.id}`} className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={onOpenFlights}
                                  title="View or edit flight in Stays & Flights"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-semibold transition max-w-full"
                                >
                                  <Plane className="w-3 h-3 shrink-0" />
                                  <span className="truncate">
                                    {f.route} {f.flight_no ? `(${f.flight_no})` : ''}
                                    {departTime ? ` · ${departTime}` : ''}
                                  </span>
                                </button>
                              </div>
                            );
                          }

                          if (seg.kind === 'travel_day') {
                            const td = seg.travelDay;
                            const TravelDayIcon = getTravelDayIcon(td.icon);
                            const inner = (
                              <>
                                <div className="flex items-center justify-between gap-2 min-w-0">
                                  <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-teal-800">
                                    <TravelDayIcon className="w-3 h-3 shrink-0 text-teal-700" />
                                    <span className="truncate">
                                      {td.title}
                                      {td.time_label ? ` · ${td.time_label}` : ''}
                                    </span>
                                    {td.scope === 'individual' && (
                                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold shrink-0">
                                        Personal
                                      </span>
                                    )}
                                  </span>
                                  {canEdit && <Pencil className="w-3 h-3 text-teal-700/70 shrink-0" />}
                                </div>
                                {td.notes && (
                                  <p className="text-[11px] text-slate-600 leading-snug mt-0.5 text-left">
                                    {td.notes}
                                  </p>
                                )}
                              </>
                            );

                            return canEdit ? (
                              <button
                                key={`travel-day-${td.id}`}
                                type="button"
                                onClick={() =>
                                  onOpenTravelDay({
                                    dateIso: iso,
                                    travelDay: td,
                                    suggestedTitle: td.title,
                                    suggestedIcon: td.icon
                                  })
                                }
                                title={`Edit or remove "${td.title}"`}
                                className="w-full text-left rounded-xl bg-teal-50/70 hover:bg-teal-50 border border-teal-200/80 px-2.5 py-1.5 transition"
                              >
                                {inner}
                              </button>
                            ) : (
                              <div
                                key={`travel-day-${td.id}`}
                                className="w-full rounded-xl bg-teal-50/70 border border-teal-200/80 px-2.5 py-1.5"
                              >
                                {inner}
                              </div>
                            );
                          }

                          return (
                            <div key={`plans-${segIdx}`} className="flex flex-wrap gap-1">
                              {seg.plans.map((p) => {
                                const dotColor =
                                  p.status === 'confirmed'
                                    ? 'bg-emerald-600'
                                    : p.status === 'tentative'
                                      ? 'bg-amber-600'
                                      : 'bg-slate-400';
                                const planCity = p.city_id !== null ? cityById.get(p.city_id) : undefined;
                                const showCityHint = city && planCity && planCity.id !== city.id;
                                const showTravelHint = Boolean(city && p.city_id === null);
                                const labelPrefix = showCityHint
                                  ? `[${planCity.name}] `
                                  : showTravelHint
                                    ? '[Travel] '
                                    : '';
                                const locationCount = getItemLocations(p).length;
                                if (canEdit) {
                                  return (
                                    <button
                                      key={p.id}
                                      type="button"
                                      onClick={() => onEditPlan(p)}
                                      title="Tap to edit plan"
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-teal-50 border border-transparent hover:border-teal-600/40 text-slate-700 text-[11px] max-w-full transition text-left"
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                                      <span className="truncate">
                                        {labelPrefix}
                                        {p.title}
                                      </span>
                                      {locationCount > 1 && (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-teal-700 shrink-0">
                                          <MapPin className="w-2.5 h-2.5" />
                                          {locationCount}
                                        </span>
                                      )}
                                    </button>
                                  );
                                }
                                return (
                                  <span
                                    key={p.id}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] max-w-full"
                                  >
                                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                                    <span className="truncate">
                                      {labelPrefix}
                                      {p.title}
                                    </span>
                                    {locationCount > 1 && (
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-teal-700 shrink-0">
                                        <MapPin className="w-2.5 h-2.5" />
                                        {locationCount}
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : (
                    inFlightFlights.length === 0 &&
                    !(isNonCityDay && travelDay?.notes) && (
                      <div className="text-[11px] text-slate-400 italic">Open / travel day</div>
                    )
                  )}
                </div>
              </div>
            );
          }
        )}
      </div>

      {/* Unscheduled Travel / Transit plans (so city-less "Anytime" ideas stay accessible) */}
      {unscheduledTravelPlans.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2 shadow-2xs">
          <div className="flex items-center gap-1.5 text-xs font-bold text-teal-700">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Anytime · Travel / Transit</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {unscheduledTravelPlans.map((p) => {
              const dotColor =
                p.status === 'confirmed'
                  ? 'bg-emerald-600'
                  : p.status === 'tentative'
                    ? 'bg-amber-600'
                    : 'bg-slate-400';
              return canEdit ? (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onEditPlan(p)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-teal-50 border border-transparent hover:border-teal-600/40 text-slate-700 text-[11px] max-w-full transition"
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                  <span className="truncate">{p.title}</span>
                </button>
              ) : (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] max-w-full"
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                  <span className="truncate">{p.title}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
