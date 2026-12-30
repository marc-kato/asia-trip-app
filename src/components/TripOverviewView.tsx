import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Bus,
  CalendarDays,
  Car,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Pencil,
  Plane,
  Plus,
  RotateCcw,
  Ship,
  Sparkles,
  TrainFront,
  Users,
  X
} from 'lucide-react';
import type {
  City,
  Flight,
  ItineraryItem,
  Stay,
  TransitMode,
  TransportBooking,
  TransportKind,
  TravelDay,
  Traveler
} from '../data/types';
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
import { getCategoryIcon, getCategoryLabel } from '../lib/categoryIcon';
import {
  resolveDayTransitModes,
  resolveTransitMode,
  transportKindToTransitMode
} from '../lib/transitMode';
import { bookingAppliesToTraveler, TRANSPORT_KIND_META } from '../lib/transportBookings';
import { matchesTravelerSeat } from '../lib/travelerMatch';
import { getCityStyle } from '../lib/cityColors';
import {
  groupTripDatesByMonth,
  resolveActiveCalendarMonthIndex
} from '../lib/tripCalendar';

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
  transportBookings?: TransportBooking[];
  travelDays: TravelDay[];
  travelers: Traveler[];
  currentTravelerId: number;
  todayIso: string;
  canEdit: boolean;
  onOpenCity: (cityId: number) => void;
  onOpenPlan: (item: ItineraryItem) => void;
  onEditPlan: (item: ItineraryItem) => void;
  onOpenFlights: () => void;
  onOpenTransport?: (booking: TransportBooking) => void;
  onAddTravelDay: (suggestedDate: string) => void;
  onOpenTravelDay: (req: OpenTravelDayRequest) => void;
  onReorderDayEntries: (updates: DayEntrySortUpdate[]) => Promise<void>;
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

function getTransportBookingIcon(kind: TransportKind) {
  if (kind === 'boat') return Ship;
  if (kind === 'car_rental') return Car;
  if (kind === 'train') return TrainFront;
  return Bus;
}

function formatDateRangeLabel(startIso: string, endIso: string): string {
  if (!isValidIsoDate(startIso)) return startIso;
  if (!isValidIsoDate(endIso) || startIso === endIso) {
    return formatDayParts(startIso).monthDay;
  }
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const startDt = new Date(Date.UTC(sy, sm - 1, sd));
  const endDt = new Date(Date.UTC(ey, em - 1, ed));
  const startMonth = startDt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  const endMonth = endDt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  if (sy === ey && sm === em) {
    return `${startMonth} ${sd} – ${ed}`;
  }
  return `${startMonth} ${sd} – ${endMonth} ${ed}`;
}

type ChapterConnector =
  | { kind: 'flight'; icon: TransitMode; label: string; flight: Flight }
  | { kind: 'transport'; icon: TransitMode; label: string; booking: TransportBooking }
  | { kind: 'travel_day'; icon: TransitMode | null; label: string; dateIso: string; travelDay: TravelDay }
  | { kind: 'plan'; icon: TransitMode | null; label: string; item: ItineraryItem }
  | { kind: 'city_link'; icon: null; label: string };

export function TripOverviewView({
  cities,
  stays,
  items,
  flights,
  transportBookings = [],
  travelDays,
  travelers,
  currentTravelerId,
  todayIso,
  canEdit,
  onOpenCity,
  onOpenPlan,
  onEditPlan,
  onOpenFlights,
  onOpenTransport,
  onAddTravelDay,
  onOpenTravelDay,
  onReorderDayEntries
}: TripOverviewViewProps) {
  const [scopeMode, setScopeMode] = useState<'mine' | 'everyone'>('mine');
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [travelerPickerOpen, setTravelerPickerOpen] = useState(false);
  const [selectedCalendarMonthKey, setSelectedCalendarMonthKey] = useState<string | null>(null);
  const [reorderMode, setReorderMode] = useState(false);

  const cityById = useMemo(() => new Map(cities.map((c) => [c.id, c])), [cities]);
  const travelerById = useMemo(() => new Map(travelers.map((t) => [t.id, t])), [travelers]);
  const currentTraveler = travelerById.get(currentTravelerId) ?? null;
  const selectedPerson = selectedPersonId !== null ? travelerById.get(selectedPersonId) ?? null : null;
  const focusTraveler = selectedPerson ?? currentTraveler;
  const focusTravelerId = focusTraveler?.id ?? currentTravelerId;
  const isFilteringToSinglePerson = selectedPerson !== null || scopeMode === 'mine';
  const travelerName = currentTraveler?.display_name ?? 'You';

  const scopedCities = useMemo(() => {
    if (!isFilteringToSinglePerson) return cities;
    return cities.filter(
      (c) => (c.scope ?? 'all') === 'all' || (c.traveler_ids ?? []).includes(focusTravelerId)
    );
  }, [cities, isFilteringToSinglePerson, focusTravelerId]);

  function matchesFocusTraveler(item: ItineraryItem): boolean {
    if (item.scope === 'all') return true;
    if (item.traveler_ids.length > 0) return item.traveler_ids.includes(focusTravelerId);
    return item.created_by === focusTravelerId;
  }

  function matchesFocusTravelerDay(day: TravelDay): boolean {
    if (day.scope === 'all') return true;
    if (day.traveler_ids.length > 0) return day.traveler_ids.includes(focusTravelerId);
    return day.created_by === focusTravelerId;
  }

  const scopedFlights = useMemo(() => {
    if (!isFilteringToSinglePerson || !focusTraveler) return flights;
    return flights.filter(
      (f) => f.seats.length === 0 || f.seats.some((s) => matchesTravelerSeat(s.name, focusTraveler))
    );
  }, [flights, isFilteringToSinglePerson, focusTraveler]);

  const scopedTransportBookings = useMemo(() => {
    if (!isFilteringToSinglePerson) return transportBookings;
    return transportBookings.filter((tb) => bookingAppliesToTraveler(tb, focusTravelerId));
  }, [transportBookings, isFilteringToSinglePerson, focusTravelerId]);

  const scopedTravelDays = useMemo(() => {
    if (!isFilteringToSinglePerson) return travelDays;
    return travelDays.filter(matchesFocusTravelerDay);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [travelDays, isFilteringToSinglePerson, focusTravelerId]);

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
    for (const f of scopedFlights) {
      if (isValidIsoDate(f.flight_date)) {
        allDates.push(f.flight_date);
        const span = getFlightSpanDays(f);
        if (span > 0) {
          allDates.push(addDaysIso(f.flight_date, span));
        }
      }
    }
    for (const tb of scopedTransportBookings) {
      if (isValidIsoDate(tb.start_date)) allDates.push(tb.start_date);
      if (isValidIsoDate(tb.end_date)) allDates.push(tb.end_date);
    }
    for (const td of scopedTravelDays) {
      if (isValidIsoDate(td.day_date)) allDates.push(td.day_date);
    }
    for (const it of items) {
      if (isValidIsoDate(it.item_date) && (!isFilteringToSinglePerson || matchesFocusTraveler(it))) {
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
    while (cur <= end && guard < 366) {
      list.push(cur);
      cur = addDaysIso(cur, 1);
      guard += 1;
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedCities, scopedTravelDays, scopedFlights, scopedTransportBookings, items, isFilteringToSinglePerson, focusTravelerId]);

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
      const dayFlights = scopedFlights.filter((f) => f.flight_date === iso);
      const dayTransports = scopedTransportBookings.filter((tb) => tb.start_date === iso);
      const inFlightFlights = scopedFlights.filter((f) => {
        const span = getFlightSpanDays(f);
        if (span < 2) return false;
        const arrivalIso = addDaysIso(f.flight_date, span);
        return iso > f.flight_date && iso < arrivalIso;
      });

      // Night's hotel: check_in <= iso < check_out
      const nightStays = stays.filter((s) => iso >= s.check_in && iso < s.check_out);
      const focusStays = nightStays.filter((s) => s.traveler_ids.includes(focusTravelerId));
      const shownStays = isFilteringToSinglePerson && focusStays.length > 0 ? focusStays : nightStays;

      const dayPlans = items
        .filter((it) => it.item_date === iso)
        .filter((it) => (!isFilteringToSinglePerson ? true : matchesFocusTraveler(it)))
        .sort(compareItineraryItems);

      const targetCityId =
        city?.id ??
        dayPlans.find((p) => p.city_id !== null)?.city_id ??
        dayTransports.find((tb) => tb.city_id !== null)?.city_id ??
        shownStays[0]?.city_id ??
        null;
      const isNonCityDay = targetCityId === null;

      // Build unified, chronologically-sorted & user-reorderable entries for this day
      const dayEntries: DayEntry[] = [];
      for (const f of dayFlights) {
        dayEntries.push({ kind: 'flight', id: f.id, flight: f });
      }
      for (const tb of dayTransports) {
        dayEntries.push({ kind: 'transport', id: tb.id, booking: tb });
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
        dayTransports,
        inFlightFlights,
        dayEntries,
        transitModes,
        shownStays,
        dayPlans
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripDates, scopedCities, travelDayByIso, scopedFlights, scopedTransportBookings, stays, items, isFilteringToSinglePerson, focusTravelerId]);

  const summaryByIso = useMemo(
    () => new Map(daySummaries.map((d) => [d.iso, d])),
    [daySummaries]
  );

  // Group trip dates by month so multi-month trips paginate cleanly with Prev/Next
  const calendarMonths = useMemo(() => groupTripDatesByMonth(tripDates), [tripDates]);
  const activeCalendarMonthIdx = useMemo(
    () => resolveActiveCalendarMonthIndex(calendarMonths, selectedCalendarMonthKey, todayIso),
    [calendarMonths, selectedCalendarMonthKey, todayIso]
  );
  const activeCalendarMonth =
    activeCalendarMonthIdx >= 0 ? calendarMonths[activeCalendarMonthIdx] : null;

  const scopedPlanCount = useMemo(
    () =>
      items.filter((it) => (!isFilteringToSinglePerson ? true : matchesFocusTraveler(it))).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, isFilteringToSinglePerson, focusTravelerId]
  );

  const unscheduledTravelPlans = useMemo(
    () =>
      items
        .filter((it) => it.item_date === null && it.city_id === null)
        .filter((it) => (!isFilteringToSinglePerson ? true : matchesFocusTraveler(it)))
        .sort(compareItineraryItems),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, isFilteringToSinglePerson, focusTravelerId]
  );

  const chapters = useMemo(() => {
    type DaySummary = (typeof daySummaries)[number];
    interface RawRun {
      targetCityId: number | null;
      city: City | null;
      days: DaySummary[];
    }

    const runs: RawRun[] = [];
    for (const day of daySummaries) {
      const last = runs[runs.length - 1];
      if (last && last.targetCityId === day.targetCityId) {
        last.days.push(day);
        if (!last.city && day.city) last.city = day.city;
      } else {
        runs.push({
          targetCityId: day.targetCityId,
          city: day.city ?? (day.targetCityId !== null ? cityById.get(day.targetCityId) ?? null : null),
          days: [day]
        });
      }
    }

    // Count occurrences of each city so single-visit chapters can show the city's full date span
    const cityRunCounts = new Map<number, number>();
    for (const run of runs) {
      if (run.targetCityId !== null) {
        cityRunCounts.set(run.targetCityId, (cityRunCounts.get(run.targetCityId) ?? 0) + 1);
      }
    }

    const firstCityRunIdx = runs.findIndex((r) => r.targetCityId !== null);
    const lastCityRunIdx = (() => {
      for (let i = runs.length - 1; i >= 0; i--) {
        if (runs[i].targetCityId !== null) return i;
      }
      return -1;
    })();

    return runs.map((run, idx) => {
      const key =
        run.targetCityId !== null ? `city-${run.targetCityId}-${idx}` : `travel-${idx}`;
      const firstDay = run.days[0];
      const lastDay = run.days[run.days.length - 1];

      // Determine accent color & title
      const hasAnyFlight = run.days.some(
        (d) => d.dayFlights.length > 0 || d.inFlightFlights.length > 0
      );
      const accentColor = getCityStyle(run.city?.slug).dot;

      let title = run.city?.name ?? 'Travel Days';
      if (!run.city) {
        if (run.days.length === 1 && firstDay.travelDay?.title) {
          title = firstDay.travelDay.title;
        } else if (hasAnyFlight && (firstCityRunIdx === -1 || idx < firstCityRunIdx)) {
          title = 'Outbound Flight';
        } else if (hasAnyFlight && lastCityRunIdx !== -1 && idx > lastCityRunIdx) {
          title = 'Return Flight';
        } else {
          title = run.days.length === 1 ? 'Travel Day' : 'Transit & Travel';
        }
      }

      // Compute date span & nights
      const isSingleVisit =
        run.targetCityId !== null && (cityRunCounts.get(run.targetCityId) ?? 0) === 1;
      const rangeStart =
        isSingleVisit && run.city && isValidIsoDate(run.city.start_date) && run.city.start_date <= firstDay.iso
          ? run.city.start_date
          : firstDay.iso;
      const rangeEnd =
        isSingleVisit && run.city && isValidIsoDate(run.city.end_date) && run.city.end_date >= lastDay.iso
          ? run.city.end_date
          : lastDay.iso;
      const dateRange = formatDateRangeLabel(rangeStart, rangeEnd);

      const nightCount = run.days.filter((d) => d.shownStays.length > 0).length;
      const crossesDateLine =
        !run.city &&
        run.days.some((d) => d.dayFlights.some((f) => getFlightSpanDays(f) >= 2));

      const subtitle = run.city
        ? nightCount > 0
          ? `${dateRange} · ${nightCount} ${nightCount === 1 ? 'night' : 'nights'}`
          : `${dateRange} · ${run.days.length} ${run.days.length === 1 ? 'day' : 'days'}`
        : crossesDateLine
          ? `${dateRange} · Crosses Date Line`
          : dateRange;

      // Collect unique stays for the chapter header and detect mid-chapter hotel switches
      const stayMap = new Map<number, Stay>();
      const nightStayKeys = new Set<string>();
      for (const d of run.days) {
        if (d.shownStays.length > 0) {
          for (const s of d.shownStays) {
            if (!stayMap.has(s.id)) stayMap.set(s.id, s);
          }
          nightStayKeys.add(
            d.shownStays
              .map((s) => s.id)
              .sort((a, b) => a - b)
              .join(',')
          );
        }
      }
      const uniqueStays = Array.from(stayMap.values());
      const hasMidChapterStayChange = nightStayKeys.size > 1;

      // Build visual transit connector between chapters from the incoming chapter's first day
      let connector: ChapterConnector | null = null;
      if (idx > 0) {
        if (firstDay.dayFlights.length > 0) {
          const f = firstDay.dayFlights[0];
          const departTime = extractShortTimeLabel(f.depart_label);
          connector = {
            kind: 'flight',
            icon: 'plane',
            label: `${f.route}${f.flight_no ? ` · ${f.flight_no}` : ''}${departTime ? ` · ${departTime}` : ''}`,
            flight: f
          };
        } else if (firstDay.dayTransports.length > 0) {
          const tb = firstDay.dayTransports[0];
          connector = {
            kind: 'transport',
            icon: transportKindToTransitMode(tb.kind),
            label: `${tb.title}${tb.start_time_label ? ` · ${tb.start_time_label}` : ''}`,
            booking: tb
          };
        } else {
          const transitEntry = firstDay.dayEntries.find(
            (e) =>
              (e.kind === 'travel_day' && e.travelDay.icon !== null) ||
              (e.kind === 'plan' && e.item.category === 'transit')
          );
          if (transitEntry?.kind === 'travel_day') {
            const td = transitEntry.travelDay;
            connector = {
              kind: 'travel_day',
              icon: td.icon,
              label: `${td.title}${td.time_label ? ` · ${td.time_label}` : ''}`,
              dateIso: firstDay.iso,
              travelDay: td
            };
          } else if (transitEntry?.kind === 'plan') {
            const p = transitEntry.item;
            connector = {
              kind: 'plan',
              icon: resolveTransitMode(p),
              label: `${p.title}${p.time_label ? ` · ${p.time_label}` : ''}`,
              item: p
            };
          } else if (firstDay.dayCities.length >= 2) {
            connector = {
              kind: 'city_link',
              icon: null,
              label: firstDay.dayCities.map((c) => c.name).join(' → ')
            };
          }
        }
      }

      return {
        key,
        city: run.city,
        title,
        subtitle,
        accentColor,
        days: run.days,
        uniqueStays,
        hasMidChapterStayChange,
        connector
      };
    });
  }, [daySummaries, cityById]);

  const hasTodayInTrip = tripDates.includes(todayIso);

  function scrollToDay(iso: string) {
    const el = document.getElementById(`overview-day-${iso}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function handleJumpToToday() {
    if (hasTodayInTrip) {
      setSelectedCalendarMonthKey(todayIso.slice(0, 7));
    }
    scrollToDay(todayIso);
  }

  return (
    <div className="space-y-3 pb-24 min-w-0 max-w-full">
      {/* Editorial All Trip Hero & Controls Card (matches ItineraryView) */}
      {(() => {
        const tripRangeLabel =
          tripDates.length > 0
            ? formatDateRangeLabel(tripDates[0], tripDates[tripDates.length - 1])
            : null;
        const primaryMetaParts = [
          tripRangeLabel,
          tripDates.length > 0 ? `${tripDates.length} ${tripDates.length === 1 ? 'day' : 'days'}` : null,
          scopedCities.length > 0
            ? `${scopedCities.length} ${scopedCities.length === 1 ? 'city' : 'cities'}`
            : null
        ].filter(Boolean) as string[];
        const secondaryMetaParts = [
          scopedFlights.length > 0
            ? `${scopedFlights.length} ${scopedFlights.length === 1 ? 'flight' : 'flights'}`
            : null,
          scopedTransportBookings.length > 0 ? `${scopedTransportBookings.length} transit` : null,
          scopedPlanCount > 0
            ? `${scopedPlanCount} ${scopedPlanCount === 1 ? 'plan' : 'plans'}`
            : null
        ].filter(Boolean) as string[];
        const showActiveTravelerPill = selectedPerson !== null && !travelerPickerOpen;
        return (
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 min-w-0">
                  {scopedCities.length > 0 && (
                    <span className="inline-flex items-center -space-x-1 shrink-0" aria-hidden="true">
                      {scopedCities.slice(0, 6).map((c) => (
                        <span
                          key={c.id}
                          className="w-2.5 h-2.5 rounded-full ring-[1.5px] ring-white"
                          style={{ backgroundColor: getCityStyle(c.slug).dot }}
                        />
                      ))}
                    </span>
                  )}
                  <h2 className="text-base font-extrabold tracking-tight text-slate-900 truncate">
                    All Trip
                  </h2>
                </div>
                {(primaryMetaParts.length > 0 || hasTodayInTrip) && (
                  <div className="flex items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 flex-wrap">
                    {primaryMetaParts.length > 0 && <span>{primaryMetaParts.join(' · ')}</span>}
                    {hasTodayInTrip && (
                      <button
                        type="button"
                        onClick={handleJumpToToday}
                        className="font-semibold text-teal-700 hover:underline shrink-0 transition"
                        title="Jump to today's schedule"
                      >
                        Today ↓
                      </button>
                    )}
                  </div>
                )}
                {secondaryMetaParts.length > 0 && (
                  <div className="text-xs text-slate-500">{secondaryMetaParts.join(' · ')}</div>
                )}
              </div>

              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    onAddTravelDay(tripDates.length > 0 ? addDaysIso(tripDates[0], -1) : '2027-01-03')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 shadow-2xs transition"
                  title="Add a custom travel day card"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Day
                </button>
              )}
            </div>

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
                    Me ({travelerName})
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
                    onClick={() => setTravelerPickerOpen((v) => !v)}
                    aria-expanded={travelerPickerOpen}
                    aria-label={
                      selectedPerson
                        ? `Traveler filter: ${selectedPerson.display_name}`
                        : 'Filter by traveler'
                    }
                    title={
                      selectedPerson
                        ? `Filtering by ${selectedPerson.display_name}`
                        : 'Filter trip by traveler'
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

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setReorderMode((v) => !v)}
                      aria-pressed={reorderMode}
                      aria-label={reorderMode ? 'Finish reordering items' : 'Reorder day items'}
                      title={
                        reorderMode
                          ? 'Finish reordering items'
                          : 'Reorder flights, booked transit, travel highlights, and plans within a day'
                      }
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

              {showActiveTravelerPill && selectedPerson && (
                <div className="flex flex-wrap items-center gap-1.5">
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
                </div>
              )}

              {travelerPickerOpen && (
                <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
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
              )}
            </div>
          </div>
        );
      })()}

      {reorderMode && canEdit && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 text-xs text-teal-800 flex items-center justify-between gap-2">
          <span>Tap <strong>↑</strong> or <strong>↓</strong> on any item to adjust its order in the day (updates mini-calendar icons too). Saves for everyone.</span>
          <button
            type="button"
            onClick={() => setReorderMode(false)}
            className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
          >
            Done
          </button>
        </div>
      )}

      {/* Compact Monthly Mini Calendar (Tap any date to jump; Prev/Next for multi-month trips) */}
      {activeCalendarMonth && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2 shadow-2xs">
          {calendarMonths.length > 1 ? (
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
              <button
                type="button"
                onClick={() => {
                  const prev = calendarMonths[activeCalendarMonthIdx - 1];
                  if (prev) setSelectedCalendarMonthKey(prev.monthKey);
                }}
                disabled={activeCalendarMonthIdx <= 0}
                aria-label="Previous month"
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-xl border border-slate-200 bg-slate-50 hover:border-teal-600 text-xs font-semibold text-slate-700 disabled:opacity-35 disabled:pointer-events-none transition shrink-0"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <div className="text-center min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900 truncate">
                  {activeCalendarMonth.monthLabel}
                </div>
                <div className="text-[10px] font-medium text-slate-500 truncate">
                  Month {activeCalendarMonthIdx + 1} of {calendarMonths.length} ·{' '}
                  {activeCalendarMonth.shortRangeLabel}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = calendarMonths[activeCalendarMonthIdx + 1];
                  if (next) setSelectedCalendarMonthKey(next.monthKey);
                }}
                disabled={activeCalendarMonthIdx >= calendarMonths.length - 1}
                aria-label="Next month"
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-xl border border-slate-200 bg-slate-50 hover:border-teal-600 text-xs font-semibold text-slate-700 disabled:opacity-35 disabled:pointer-events-none transition shrink-0"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
              <span className="text-xs font-bold text-slate-900 truncate">
                {activeCalendarMonth.monthLabel}
              </span>
              <span className="text-[11px] font-medium text-slate-500 shrink-0">
                {activeCalendarMonth.shortRangeLabel}
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {activeCalendarMonth.cells.map((iso, idx) => {
                if (!iso) return <div key={`blank-${activeCalendarMonth.monthKey}-${idx}`} className="h-10" />;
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
        </div>
      )}

      {/* Chaptered Journey Full Trip Timeline */}
      <div className="space-y-2.5">
        {chapters.map((chapter) => {
          const connector = chapter.connector;

          return (
            <div key={chapter.key} className="space-y-2.5">
              {/* Visual Transit Connector between chapters */}
              {connector && (
                <div className="flex items-center gap-2 px-1.5">
                  <div className="flex-1 border-t border-dashed border-slate-300/80" />
                  {(() => {
                    const ConnectorIcon = connector.icon ? getTravelDayIcon(connector.icon) : null;
                    const pillClass =
                      connector.kind === 'city_link'
                        ? 'bg-slate-100 border-slate-200 text-slate-600'
                        : 'bg-teal-50 hover:bg-teal-100 border-teal-200 text-teal-800';

                    const content = (
                      <>
                        {ConnectorIcon && <ConnectorIcon className="w-3 h-3 shrink-0" />}
                        <span className="truncate">{connector.label}</span>
                      </>
                    );

                    if (connector.kind === 'flight') {
                      return (
                        <button
                          type="button"
                          onClick={onOpenFlights}
                          title="View or edit flight in Travel"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition max-w-[85%] ${pillClass}`}
                        >
                          {content}
                        </button>
                      );
                    }
                    if (connector.kind === 'transport') {
                      const TransportIcon = getTransportBookingIcon(connector.booking.kind);
                      return (
                        <button
                          type="button"
                          onClick={() => onOpenTransport?.(connector.booking)}
                          title="View or edit transit booking in Travel"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition max-w-[85%] ${pillClass}`}
                        >
                          <TransportIcon className="w-3 h-3 shrink-0" />
                          <span className="truncate">{connector.label}</span>
                        </button>
                      );
                    }
                    if (connector.kind === 'travel_day' && canEdit) {
                      return (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenTravelDay({
                              dateIso: connector.dateIso,
                              travelDay: connector.travelDay,
                              suggestedTitle: connector.travelDay.title,
                              suggestedIcon: connector.travelDay.icon
                            })
                          }
                          title={`Edit "${connector.travelDay.title}"`}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition max-w-[85%] ${pillClass}`}
                        >
                          {content}
                        </button>
                      );
                    }
                    if (connector.kind === 'plan') {
                      if (connector.item.city_id !== null) {
                        const connectorCity = cityById.get(connector.item.city_id);
                        return (
                          <button
                            type="button"
                            onClick={() => onOpenPlan(connector.item)}
                            title={`Open in ${connectorCity?.name ?? 'city'} itinerary`}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition max-w-[85%] ${pillClass}`}
                          >
                            {content}
                          </button>
                        );
                      }
                      if (canEdit) {
                        return (
                          <button
                            type="button"
                            onClick={() => onEditPlan(connector.item)}
                            title="Tap to edit transit plan"
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition max-w-[85%] ${pillClass}`}
                          >
                            {content}
                          </button>
                        );
                      }
                    }
                    return (
                      <div
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold max-w-[85%] ${pillClass}`}
                      >
                        {content}
                      </div>
                    );
                  })()}
                  <div className="flex-1 border-t border-dashed border-slate-300/80" />
                </div>
              )}

              {/* Chapter Card */}
              <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                {/* Chapter Header */}
                {(() => {
                  const headerBody = (
                    <div className="flex-1 min-w-0 text-left space-y-0.5">
                      <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5">
                        <span
                          className={`text-sm font-bold text-slate-900 ${
                            chapter.city ? 'group-hover:text-teal-700 transition' : ''
                          }`}
                        >
                          {chapter.title}
                        </span>
                        {chapter.city?.scope === 'individual' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold">
                            Side
                          </span>
                        )}
                        <span className="text-xs text-slate-500">{chapter.subtitle}</span>
                      </div>
                      {chapter.uniqueStays.length > 0 && (
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 min-w-0">
                          <Building2
                            className="w-3 h-3 shrink-0"
                            style={{ color: chapter.accentColor }}
                          />
                          <span className="truncate font-medium">
                            {chapter.uniqueStays.map((s) => s.name).join(' · ')}
                          </span>
                        </div>
                      )}
                    </div>
                  );

                  if (chapter.city) {
                    const targetCity = chapter.city;
                    return (
                      <button
                        type="button"
                        onClick={() => onOpenCity(targetCity.id)}
                        title={`Open ${targetCity.name} itinerary`}
                        className="w-full px-3.5 py-2.5 flex items-start justify-between gap-2 text-left hover:bg-slate-50/70 transition group"
                        style={{ borderLeft: `4px solid ${chapter.accentColor}` }}
                      >
                        {headerBody}
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 mt-0.5 rounded-lg border border-slate-200 bg-slate-50 group-hover:border-teal-600 group-hover:text-teal-700 text-[11px] font-semibold text-slate-700 shrink-0 transition">
                          Open
                          <ChevronRight className="w-3 h-3" />
                        </span>
                      </button>
                    );
                  }

                  return (
                    <div
                      className="px-3.5 py-2.5 flex items-start justify-between gap-2"
                      style={{ borderLeft: `4px solid ${chapter.accentColor}` }}
                    >
                      {headerBody}
                    </div>
                  );
                })()}

                {/* Chapter Day Rows */}
                <div className="border-t border-slate-200/70 divide-y divide-slate-200/70">
                    {chapter.days.map((day, dayIdx) => {
                      const {
                        iso,
                        city,
                        isNonCityDay,
                        travelDay,
                        dayCities,
                        dayFlights,
                        inFlightFlights,
                        dayEntries,
                        shownStays
                      } = day;
                      const { weekday, monthDay } = formatDayParts(iso);
                      const isMultiCityCard = dayCities.length >= 2;
                      const cardFromDot = isMultiCityCard ? getCityStyle(dayCities[0].slug).dot : null;
                      const cardToDot = isMultiCityCard
                        ? getCityStyle(dayCities[dayCities.length - 1].slug).dot
                        : null;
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
                      const nonCityHeaderLabel = travelDay ? travelDay.title : defaultTravelLabel;

                      // Only show an inline hotel line if this chapter switches stays mid-visit
                      const prevNightStays = dayIdx > 0 ? chapter.days[dayIdx - 1].shownStays : [];
                      const curStaySig = shownStays
                        .map((s) => s.id)
                        .sort((a, b) => a - b)
                        .join(',');
                      const prevStaySig = prevNightStays
                        .map((s) => s.id)
                        .sort((a, b) => a - b)
                        .join(',');
                      const showInlineStaySwitch =
                        chapter.hasMidChapterStayChange &&
                        shownStays.length > 0 &&
                        curStaySig !== prevStaySig;

                      const showDaySubheader =
                        isNonCityDay ||
                        isMultiCityCard ||
                        (reorderMode && canEdit && dayEntries.length > 1 && hasCustomOrder);

                      return (
                        <div
                          key={iso}
                          id={`overview-day-${iso}`}
                          className={`px-3.5 py-2.5 flex items-start gap-3 transition ${
                            isToday ? 'bg-teal-50/70' : ''
                          }`}
                        >
                          {/* Left Date Column */}
                          <div className="w-13 shrink-0 pt-0.5 space-y-0.5">
                            <div className="text-xs font-bold text-slate-900 leading-tight">
                              {monthDay}
                            </div>
                            <div className="text-[11px] font-semibold uppercase text-slate-400 leading-tight">
                              {weekday}
                            </div>
                            {isToday && (
                              <span className="inline-block text-[9px] px-1.5 py-0.5 rounded-full bg-teal-700 text-white font-bold">
                                TODAY
                              </span>
                            )}
                          </div>

                          {/* Right Chronological Agenda */}
                          <div className="flex-1 min-w-0 space-y-1.5">
                            {/* Contextual Day Sub-Header (transition days, non-city travel days, or reorder reset) */}
                            {showDaySubheader && (
                              <div className="flex items-center justify-between gap-2">
                                {isNonCityDay ? (
                                  canEdit ? (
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
                                        <span className="truncate">{nonCityHeaderLabel}</span>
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
                                      {nonCityHeaderLabel}
                                    </span>
                                  )
                                ) : isMultiCityCard ? (
                                  <div className="inline-flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-slate-600">
                                    {cardFromDot && cardToDot && (
                                      <span className="inline-flex items-center gap-[3px] shrink-0">
                                        <span
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={{ backgroundColor: cardFromDot }}
                                        />
                                        <span
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={{ backgroundColor: cardToDot }}
                                        />
                                      </span>
                                    )}
                                    <span className="truncate">
                                      {dayCities.map((c) => c.name).join(' → ')}
                                    </span>
                                  </div>
                                ) : (
                                  <span />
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
                            )}

                            {/* Mid-chapter hotel switch indicator (only shown if hotel changes within same city) */}
                            {showInlineStaySwitch && (
                              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-[11px] font-medium text-slate-600 max-w-full">
                                <Building2 className="w-3 h-3 text-teal-700 shrink-0" />
                                <span className="truncate">
                                  Check-in: {shownStays.map((s) => s.name).join(' · ')}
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
                                    title="View or edit flight in Travel"
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold transition max-w-full"
                                  >
                                    <Plane className="w-3 h-3 shrink-0 text-teal-700" />
                                    <span className="truncate">
                                      In flight · {f.route} {f.flight_no ? `(${f.flight_no})` : ''}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* Unified Chronological / Reorderable Day Entries */}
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
                                      badge = <Plane className="w-3 h-3 shrink-0 text-teal-700" />;
                                    } else if (entry.kind === 'transport') {
                                      const tb = entry.booking;
                                      const TransportIcon = getTransportBookingIcon(tb.kind);
                                      label = tb.title;
                                      timeHint = tb.start_time_label ?? null;
                                      badge = <TransportIcon className="w-3 h-3 shrink-0 text-teal-700" />;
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
                                      const CategoryIcon = getCategoryIcon(p);
                                      const iconTone =
                                        p.category === 'transit'
                                          ? 'text-teal-700'
                                          : p.status === 'idea'
                                            ? 'text-slate-400'
                                            : 'text-slate-500';
                                      badge = (
                                        <CategoryIcon
                                          className={`w-3 h-3 shrink-0 ${iconTone}`}
                                          aria-hidden="true"
                                        />
                                      );
                                    }

                                    const rowTone =
                                      entry.kind === 'flight' ||
                                      entry.kind === 'transport' ||
                                      entry.kind === 'travel_day'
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
                                  {dayEntries.map((entry) => {
                                    if (entry.kind === 'flight') {
                                      const f = entry.flight;
                                      const departTime = extractShortTimeLabel(f.depart_label);
                                      return (
                                        <button
                                          key={`flight-${f.id}`}
                                          type="button"
                                          onClick={onOpenFlights}
                                          title="View or edit flight in Travel"
                                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 text-xs font-semibold transition text-left"
                                        >
                                          <span className="inline-flex items-center gap-1.5 min-w-0">
                                            <Plane className="w-3 h-3 shrink-0 text-teal-700" />
                                            <span className="truncate">
                                              {f.route}
                                              {f.flight_no ? ` · ${f.flight_no}` : ''}
                                            </span>
                                          </span>
                                          {departTime && (
                                            <span className="text-[11px] font-medium opacity-80 shrink-0">
                                              {departTime}
                                            </span>
                                          )}
                                        </button>
                                      );
                                    }

                                    if (entry.kind === 'transport') {
                                      const tb = entry.booking;
                                      const TransportIcon = getTransportBookingIcon(tb.kind);
                                      const meta = TRANSPORT_KIND_META[tb.kind];
                                      const subMeta = [tb.provider, tb.reference_no].filter(Boolean).join(' · ');
                                      return (
                                        <button
                                          key={`transport-${tb.id}`}
                                          type="button"
                                          onClick={() => onOpenTransport?.(tb)}
                                          title={`View or edit ${meta.label.toLowerCase()} in Travel`}
                                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition text-left hover:opacity-90 ${meta.badgeClass}`}
                                        >
                                          <span className="inline-flex items-center gap-1.5 min-w-0">
                                            <TransportIcon className={`w-3 h-3 shrink-0 ${meta.iconClass}`} />
                                            <span className="truncate">
                                              {tb.title}
                                              {subMeta ? ` · ${subMeta}` : ''}
                                            </span>
                                          </span>
                                          {tb.start_time_label && (
                                            <span className="text-[11px] font-medium opacity-80 shrink-0">
                                              {tb.start_time_label}
                                            </span>
                                          )}
                                        </button>
                                      );
                                    }

                                    if (entry.kind === 'travel_day') {
                                      const td = entry.travelDay;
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

                                    // Chronological time-aligned plan row
                                    const p = entry.item;
                                    const CategoryIcon = getCategoryIcon(p);
                                    const categoryLabel = getCategoryLabel(p.category);
                                    const iconTone =
                                      p.category === 'transit'
                                        ? 'text-teal-700'
                                        : p.status === 'idea'
                                          ? 'text-slate-400'
                                          : 'text-slate-500';
                                    const planCity = p.city_id !== null ? cityById.get(p.city_id) : undefined;
                                    const showCityHint = city && planCity && planCity.id !== city.id;
                                    const showTravelHint = Boolean(city && p.city_id === null);
                                    const labelPrefix = showCityHint
                                      ? `[${planCity.name}] `
                                      : showTravelHint
                                        ? '[Travel] '
                                        : '';
                                    const locationCount = getItemLocations(p).length;
                                    const timeText = (p.time_label ?? '').trim() || 'Flexible';

                                    const rowInner = (
                                      <>
                                        <span className="w-15 shrink-0 text-[11px] font-medium text-slate-400 truncate pt-[1px]">
                                          {timeText}
                                        </span>
                                        <span
                                          className="shrink-0 mt-[1px] inline-flex items-center justify-center"
                                          title={categoryLabel}
                                        >
                                          <CategoryIcon
                                            className={`w-3.5 h-3.5 ${iconTone}`}
                                            aria-label={categoryLabel}
                                          />
                                        </span>
                                        <span
                                          className={`text-xs font-medium leading-snug flex-1 min-w-0 ${
                                            p.status === 'idea' ? 'text-slate-500' : 'text-slate-800'
                                          }`}
                                        >
                                          <span>
                                            {labelPrefix}
                                            {p.title}
                                          </span>
                                          {p.status === 'idea' && (
                                            <span className="ml-1.5 inline-block text-[9px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-semibold align-middle">
                                              Idea
                                            </span>
                                          )}
                                          {scopeMode === 'everyone' && p.scope === 'individual' && (
                                            <span className="ml-1.5 inline-block text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold align-middle">
                                              Personal
                                            </span>
                                          )}
                                        </span>
                                        {locationCount > 1 && (
                                          <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-teal-700 shrink-0 pt-[1px]">
                                            <MapPin className="w-2.5 h-2.5" />
                                            {locationCount}
                                          </span>
                                        )}
                                      </>
                                    );

                                    if (p.city_id !== null) {
                                      return (
                                        <button
                                          key={`plan-${p.id}`}
                                          type="button"
                                          onClick={() => onOpenPlan(p)}
                                          title={`Open in ${planCity?.name ?? 'city'} itinerary`}
                                          className="w-full flex items-start gap-2 text-left rounded-lg -mx-1.5 px-1.5 py-0.5 hover:bg-slate-50 transition"
                                        >
                                          {rowInner}
                                        </button>
                                      );
                                    }

                                    return canEdit ? (
                                      <button
                                        key={`plan-${p.id}`}
                                        type="button"
                                        onClick={() => onEditPlan(p)}
                                        title="Tap to edit plan"
                                        className="w-full flex items-start gap-2 text-left rounded-lg -mx-1.5 px-1.5 py-0.5 hover:bg-slate-50 transition"
                                      >
                                        {rowInner}
                                      </button>
                                    ) : (
                                      <div
                                        key={`plan-${p.id}`}
                                        className="w-full flex items-start gap-2 py-0.5"
                                      >
                                        {rowInner}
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
                    })}
                </div>
              </section>
            </div>
          );
        })}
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
              const CategoryIcon = getCategoryIcon(p);
              const iconTone =
                p.category === 'transit' ? 'text-teal-700' : 'text-slate-500';
              return canEdit ? (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onEditPlan(p)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-teal-50 border border-transparent hover:border-teal-600/40 text-slate-700 text-[11px] max-w-full transition"
                >
                  <CategoryIcon className={`w-3 h-3 shrink-0 ${iconTone}`} aria-hidden="true" />
                  <span className="truncate">{p.title}</span>
                </button>
              ) : (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] max-w-full"
                >
                  <CategoryIcon className={`w-3 h-3 shrink-0 ${iconTone}`} aria-hidden="true" />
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
