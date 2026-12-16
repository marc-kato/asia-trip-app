import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Footprints,
  Luggage,
  Map as MapIcon,
  MapPin,
  Pencil,
  Plane,
  Plus,
  Trash2,
  User,
  X
} from 'lucide-react';
import type { City, Flight, FlightSeat, Stay, Traveler } from '../data/types';
import { getCityStyle } from '../lib/cityColors';
import { compareFlights } from '../lib/itinerarySort';
import type { PlaceResult } from '../lib/placeSearch';
import { formatDistance, formatDuration, haversineMeters } from '../lib/routing';
import type { NewFlightInput, NewStayInput } from '../lib/tripService';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';

export type StaysSectionTab = 'all' | 'stays' | 'flights';

interface StaysFlightsViewProps {
  city: City;
  cities: City[];
  allCities: City[];
  showAllTrip: boolean;
  stays: Stay[];
  flights: Flight[];
  travelers: Traveler[];
  currentTravelerId: number;
  canEdit: boolean;
  sectionRequest?: { section: StaysSectionTab; nonce: number } | null;
  onSelectCity: (cityId: number) => void;
  onOpenStayOnMap: (stay: Stay) => void;
  onSaveStay: (input: NewStayInput, editingId: number | null) => Promise<string | null>;
  onDeleteStay: (stay: Stay) => Promise<boolean>;
  onSaveFlight: (input: NewFlightInput, editingId: number | null) => Promise<string | null>;
  onDeleteFlight: (flight: Flight) => Promise<boolean>;
}

const CITY_AIRPORT_CODES: Record<string, string[]> = {
  macau: ['MFM', 'HKG'],
  'hong-kong': ['HKG'],
  vientiane: ['VTE'],
  'luang-prabang': ['LPQ'],
  bangkok: ['BKK', 'DMK']
};

function isValidIsoDate(iso: string | null | undefined): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseIsoUtc(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatShortDate(iso: string, withWeekday = true): string {
  if (!isValidIsoDate(iso)) return iso;
  return parseIsoUtc(iso).toLocaleDateString('en-US', {
    ...(withWeekday ? { weekday: 'short' } : {}),
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

function nightsBetween(startIso: string, endIso: string): number {
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso)) return 0;
  const diff = Math.round((parseIsoUtc(endIso).getTime() - parseIsoUtc(startIso).getTime()) / 86400000);
  return Math.max(0, diff);
}

function isAirbnbStay(stay: Stay): boolean {
  return /airbnb/i.test(stay.name);
}

function needsAddressConfirmation(stay: Stay): boolean {
  return /update exact|once confirmed/i.test(`${stay.address ?? ''} ${stay.notes ?? ''}`);
}

function matchesTravelerSeat(seatName: string, traveler: Traveler): boolean {
  const seatNorm = seatName.trim().toLowerCase();
  const displayNorm = traveler.display_name.trim().toLowerCase();
  if (!seatNorm || !displayNorm) return false;
  if (seatNorm === displayNorm) return true;
  // Support common shortened names in seat lists (e.g. "Whit" -> "Whitney")
  if (seatNorm.length >= 3 && displayNorm.startsWith(seatNorm)) return true;
  const firstWord = displayNorm.split(/\s+/)[0];
  if (firstWord.length >= 3 && (seatNorm === firstWord || firstWord.startsWith(seatNorm))) return true;
  return false;
}

function parseFlightRoute(route: string): { from: string; to: string; via: string[] } {
  const parts = route
    .split(/→|->/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return { from: route.trim(), to: '', via: [] };
  }
  return {
    from: parts[0],
    to: parts[parts.length - 1],
    via: parts.length > 2 ? parts.slice(1, -1) : []
  };
}

function splitTimeLabel(label: string): { datePart: string; timePart: string; hint: string | null } {
  const trimmed = label.trim();
  const parenMatch = trimmed.match(/^([^(]+?)(?:\s*\((.+)\))?$/);
  const base = parenMatch ? parenMatch[1].trim() : trimmed;
  const hint = parenMatch && parenMatch[2] ? parenMatch[2].trim() : null;
  const dotParts = base.split('·').map((p) => p.trim()).filter(Boolean);
  if (dotParts.length >= 2) {
    return {
      datePart: dotParts[0],
      timePart: dotParts.slice(1).join(' · '),
      hint
    };
  }
  return {
    datePart: '',
    timePart: base,
    hint
  };
}

function splitAirlineLabel(airline: string): { name: string; hint: string | null } {
  const trimmed = airline.trim();
  const m = trimmed.match(/^([^(]+?)(?:\s*\((.+)\))?$/);
  if (!m) return { name: trimmed, hint: null };
  return { name: m[1].trim(), hint: m[2] ? m[2].trim() : null };
}

function groupSeatsByRow(seats: FlightSeat[]): Array<[string, FlightSeat[]]> {
  const groups = new Map<string, FlightSeat[]>();
  for (const s of seats) {
    const match = s.seat.trim().match(/^(\d+)/);
    const label = match ? `Row ${match[1]}` : 'Unassigned / TBD';
    const existing = groups.get(label) ?? [];
    existing.push(s);
    groups.set(label, existing);
  }
  return Array.from(groups.entries());
}

function getFlightRelationToCity(flight: Flight, city: City): 'Arriving' | 'Departing' | null {
  const { from, to } = parseFlightRoute(flight.route);
  const codes = CITY_AIRPORT_CODES[city.slug] ?? [];
  const fromUpper = from.toUpperCase();
  const toUpper = to.toUpperCase();
  const cityLower = city.name.toLowerCase();

  if (codes.includes(toUpper) || (to && to.toLowerCase().includes(cityLower))) return 'Arriving';
  if (codes.includes(fromUpper) || (from && from.toLowerCase().includes(cityLower))) return 'Departing';
  return null;
}

function formatWalkingOffset(fromStay: Stay, toStay: Stay): string | null {
  if (
    fromStay.lat === null ||
    fromStay.lng === null ||
    toStay.lat === null ||
    toStay.lng === null
  ) {
    return null;
  }
  const straightMeters = haversineMeters(fromStay.lat, fromStay.lng, toStay.lat, toStay.lng);
  if (straightMeters < 45) return 'Next door';
  const estMeters = straightMeters * 1.25;
  const estSeconds = estMeters / 1.3;
  return `${formatDuration(estSeconds)} walk (${formatDistance(estMeters)})`;
}

export function StaysFlightsView({
  city,
  cities,
  allCities,
  showAllTrip,
  stays,
  flights,
  travelers,
  currentTravelerId,
  canEdit,
  sectionRequest,
  onSelectCity,
  onOpenStayOnMap,
  onSaveStay,
  onDeleteStay,
  onSaveFlight,
  onDeleteFlight
}: StaysFlightsViewProps) {
  const [sectionTab, setSectionTab] = useState<StaysSectionTab>('all');
  const [scopeMode, setScopeMode] = useState<'mine' | 'everyone'>('everyone');
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [expandedSeatFlightIds, setExpandedSeatFlightIds] = useState<Record<number, boolean>>({});
  const [expandedUnassignedCityIds, setExpandedUnassignedCityIds] = useState<Record<number, boolean>>({});
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Stay editor modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStay, setEditingStay] = useState<Stay | null>(null);
  const [stayCityId, setStayCityId] = useState<number>(city.id);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [stayLat, setStayLat] = useState<number | null>(null);
  const [stayLng, setStayLng] = useState<number | null>(null);
  const [checkIn, setCheckIn] = useState(city.start_date);
  const [checkOut, setCheckOut] = useState(city.end_date);
  const [notes, setNotes] = useState('');
  const [guestIds, setGuestIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [stayError, setStayError] = useState<string | null>(null);

  // Flight editor modal state
  const [flightModalOpen, setFlightModalOpen] = useState(false);
  const [editingFlight, setEditingFlight] = useState<Flight | null>(null);
  const [fRoute, setFRoute] = useState('');
  const [fDate, setFDate] = useState(city.start_date);
  const [fAirline, setFAirline] = useState('');
  const [fNo, setFNo] = useState('');
  const [fDepart, setFDepart] = useState('');
  const [fArrive, setFArrive] = useState('');
  const [fBaggage, setFBaggage] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [fSeats, setFSeats] = useState<FlightSeat[]>([]);
  const [savingFlight, setSavingFlight] = useState(false);
  const [flightError, setFlightError] = useState<string | null>(null);

  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (sectionRequest) {
      setSectionTab(sectionRequest.section);
    }
  }, [sectionRequest]);

  const travelerById = useMemo(() => new Map(travelers.map((t) => [t.id, t])), [travelers]);
  const cityById = useMemo(() => new Map(allCities.map((c) => [c.id, c])), [allCities]);

  const currentTraveler = travelerById.get(currentTravelerId) ?? travelers[0] ?? null;
  const selectedPerson = selectedPersonId !== null ? travelerById.get(selectedPersonId) ?? null : null;
  const focusTraveler = selectedPerson ?? currentTraveler;
  const isFilteringToSinglePerson = selectedPerson !== null || scopeMode === 'mine';

  const visibleCities = useMemo(() => (showAllTrip ? cities : [city]), [showAllTrip, cities, city]);
  const sortedFlights = useMemo(() => [...flights].sort(compareFlights), [flights]);

  // All-trip stats for focusTraveler
  const focusTripStays = useMemo(() => {
    if (!focusTraveler) return [];
    const visibleCityIds = new Set(cities.map((c) => c.id));
    return stays.filter((s) => visibleCityIds.has(s.city_id) && s.traveler_ids.includes(focusTraveler.id));
  }, [stays, cities, focusTraveler]);

  const focusTotalNights = useMemo(
    () => focusTripStays.reduce((sum, s) => sum + nightsBetween(s.check_in, s.check_out), 0),
    [focusTripStays]
  );

  const coveredCityIds = useMemo(() => new Set(focusTripStays.map((s) => s.city_id)), [focusTripStays]);

  const stayModalCity = cityById.get(stayCityId) ?? city;

  function openAddStay(targetCity?: City) {
    const initialCity = targetCity ?? city;
    setEditingStay(null);
    setStayCityId(initialCity.id);
    setName('');
    setAddress('');
    setStayLat(null);
    setStayLng(null);
    setCheckIn(initialCity.start_date);
    setCheckOut(initialCity.end_date);
    setNotes('');
    setGuestIds(focusTraveler ? [focusTraveler.id] : []);
    setStayError(null);
    setModalOpen(true);
  }

  function openEditStay(stay: Stay) {
    setEditingStay(stay);
    setStayCityId(stay.city_id);
    setName(stay.name);
    setAddress(stay.address ?? '');
    setStayLat(stay.lat);
    setStayLng(stay.lng);
    setCheckIn(stay.check_in);
    setCheckOut(stay.check_out);
    setNotes(stay.notes ?? '');
    setGuestIds(stay.traveler_ids);
    setStayError(null);
    setModalOpen(true);
  }

  function handleChangeStayCity(nextCityId: number) {
    setStayCityId(nextCityId);
    if (!editingStay) {
      const nextCity = cityById.get(nextCityId);
      if (nextCity) {
        setCheckIn(nextCity.start_date);
        setCheckOut(nextCity.end_date);
      }
    }
  }

  function handleSelectStayPlace(place: PlaceResult) {
    setAddress(place.address);
    setStayLat(place.lat);
    setStayLng(place.lng);
    if (!name.trim()) {
      setName(place.name);
    }
  }

  async function handleCopyAddress(stay: Stay) {
    if (!stay.address) return;
    try {
      await navigator.clipboard.writeText(stay.address);
      setCopiedId(stay.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  function toggleGuest(id: number) {
    setGuestIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmitStay(e: FormEvent) {
    e.preventDefault();
    setStayError(null);
    if (!name.trim()) {
      setStayError('Hotel or Airbnb name is required.');
      return;
    }
    if (!checkIn || !checkOut) {
      setStayError('Both check-in and check-out dates are required.');
      return;
    }
    if (checkOut < checkIn) {
      setStayError('Check-out date must be on or after check-in date.');
      return;
    }
    setSaving(true);
    try {
      const err = await onSaveStay(
        {
          city_id: stayCityId,
          name: name.trim(),
          address: address.trim() || null,
          lat: stayLat,
          lng: stayLng,
          check_in: checkIn,
          check_out: checkOut,
          traveler_ids: guestIds,
          notes: notes.trim() || null
        },
        editingStay?.id ?? null
      );
      if (err) {
        setStayError(err);
        return;
      }
      setModalOpen(false);
    } catch {
      setStayError('Could not save stay. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteStayClick() {
    if (!editingStay) return;
    setSaving(true);
    try {
      const deleted = await onDeleteStay(editingStay);
      if (deleted) {
        setModalOpen(false);
      }
    } finally {
      setSaving(false);
    }
  }

  function openAddFlight() {
    setEditingFlight(null);
    setFRoute('');
    setFDate(city.start_date);
    setFAirline('');
    setFNo('');
    setFDepart('');
    setFArrive('');
    setFBaggage('');
    setFNotes('');
    setFSeats([]);
    setFlightError(null);
    setFlightModalOpen(true);
  }

  function openEditFlight(f: Flight) {
    setEditingFlight(f);
    setFRoute(f.route);
    setFDate(f.flight_date);
    setFAirline(f.airline);
    setFNo(f.flight_no ?? '');
    setFDepart(f.depart_label);
    setFArrive(f.arrive_label);
    setFBaggage(f.baggage_note ?? '');
    setFNotes(f.notes ?? '');
    setFSeats(f.seats.map((s) => ({ ...s })));
    setFlightError(null);
    setFlightModalOpen(true);
  }

  async function handleSubmitFlight(e: FormEvent) {
    e.preventDefault();
    setFlightError(null);
    if (!fRoute.trim() || !fAirline.trim() || !fDate.trim()) {
      setFlightError('Route, date, and airline are required.');
      return;
    }
    setSavingFlight(true);
    try {
      const cleanedSeats = fSeats
        .map((s) => ({ name: s.name.trim(), seat: s.seat.trim() || 'TBD' }))
        .filter((s) => s.name.length > 0);
      const nextDepart = fDepart.trim() || fDate;
      const timingChanged =
        !editingFlight ||
        editingFlight.flight_date !== fDate ||
        editingFlight.depart_label.trim() !== nextDepart;
      const err = await onSaveFlight(
        {
          route: fRoute.trim(),
          flight_date: fDate,
          airline: fAirline.trim(),
          flight_no: fNo.trim() || null,
          depart_label: nextDepart,
          arrive_label: fArrive.trim() || 'TBD',
          seats: cleanedSeats,
          baggage_note: fBaggage.trim() || null,
          notes: fNotes.trim() || null,
          sort_order: timingChanged ? 0 : editingFlight.sort_order
        },
        editingFlight?.id ?? null
      );
      if (err) {
        setFlightError(err);
        return;
      }
      setFlightModalOpen(false);
    } catch {
      setFlightError('Could not save flight. Please try again.');
    } finally {
      setSavingFlight(false);
    }
  }

  async function handleDeleteFlightClick() {
    if (!editingFlight) return;
    setSavingFlight(true);
    try {
      const deleted = await onDeleteFlight(editingFlight);
      if (deleted) {
        setFlightModalOpen(false);
      }
    } finally {
      setSavingFlight(false);
    }
  }

  const visibleStaysCount = useMemo(() => {
    const visibleIds = new Set(visibleCities.map((c) => c.id));
    return stays.filter((s) => visibleIds.has(s.city_id)).length;
  }, [stays, visibleCities]);

  // Flights filtered & partitioned for display
  const filteredFlights = useMemo(() => {
    if (!isFilteringToSinglePerson || !focusTraveler) return sortedFlights;
    return sortedFlights.filter((f) => f.seats.some((s) => matchesTravelerSeat(s.name, focusTraveler)));
  }, [sortedFlights, isFilteringToSinglePerson, focusTraveler]);

  const { cityLinkedFlights, otherFlights } = useMemo(() => {
    if (showAllTrip) {
      return {
        cityLinkedFlights: [] as Array<{ flight: Flight; relation: 'Arriving' | 'Departing' }>,
        otherFlights: filteredFlights
      };
    }
    const linked: Array<{ flight: Flight; relation: 'Arriving' | 'Departing' }> = [];
    const rest: Flight[] = [];
    for (const f of filteredFlights) {
      const rel = getFlightRelationToCity(f, city);
      if (rel) {
        linked.push({ flight: f, relation: rel });
      } else {
        rest.push(f);
      }
    }
    return { cityLinkedFlights: linked, otherFlights: rest };
  }, [filteredFlights, showAllTrip, city]);

  const cityNights = nightsBetween(city.start_date, city.end_date);

  function renderStayCard(stay: Stay, focusCityStay: Stay | null, showCityBadge: boolean) {
    const stayCity = cityById.get(stay.city_id);
    const isFocusStay = focusTraveler ? stay.traveler_ids.includes(focusTraveler.id) : false;
    const nights = nightsBetween(stay.check_in, stay.check_out);
    const airbnb = isAirbnbStay(stay);
    const pendingAddr = needsAddressConfirmation(stay);
    const walkLabel =
      !isFocusStay && focusCityStay && focusCityStay.id !== stay.id
        ? formatWalkingOffset(focusCityStay, stay)
        : null;
    const stayBadgeLabel =
      selectedPerson && focusTraveler
        ? `${selectedPerson.display_name}'s Stay`
        : 'Your Stay';

    return (
      <article
        key={stay.id}
        className={`bg-white rounded-2xl p-3.5 space-y-2.5 shadow-2xs border transition ${
          isFocusStay ? 'border-teal-300 ring-1 ring-teal-100' : 'border-slate-200'
        }`}
      >
        {/* Top Row: City / Badges / Title / Edit */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              {showCityBadge && stayCity && (
                <>
                  <button
                    type="button"
                    onClick={() => onSelectCity(stayCity.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 hover:text-teal-700 transition"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: getCityStyle(stayCity.slug).dot }}
                    />
                    {stayCity.name}
                  </button>
                  <span className="text-xs text-slate-300">·</span>
                </>
              )}
              {isFocusStay && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                  {stayBadgeLabel}
                </span>
              )}
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                {airbnb ? 'Airbnb' : 'Hotel'}
              </span>
              {nights > 0 && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  {nights} {nights === 1 ? 'night' : 'nights'}
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-slate-900 leading-snug">{stay.name}</h3>
          </div>

          {canEdit && (
            <button
              type="button"
              onClick={() => openEditStay(stay)}
              aria-label={`Edit ${stay.name}`}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0 transition"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Dates + Address + Proximity */}
        <div className="space-y-1.5 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>
              {formatShortDate(stay.check_in)} → {formatShortDate(stay.check_out)}
            </span>
          </div>

          {stay.address && (
            <div className="flex items-start gap-1.5 text-slate-600">
              <MapPin
                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                  pendingAddr ? 'text-amber-600' : 'text-slate-400'
                }`}
              />
              <span className="leading-snug">{stay.address}</span>
            </div>
          )}

          {pendingAddr && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              Address pending confirmation
            </div>
          )}

          {walkLabel && (
            <div>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                <Footprints className="w-3 h-3 text-teal-700 shrink-0" />
                {walkLabel} from {selectedPerson ? `${selectedPerson.display_name}'s` : 'your'} stay
              </span>
            </div>
          )}
        </div>

        {/* Guest Chips */}
        {stay.traveler_ids.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {stay.traveler_ids.map((tid) => {
              const t = travelerById.get(tid);
              if (!t) return null;
              const isFocusGuest = focusTraveler?.id === tid;
              const isMe = currentTravelerId === tid;
              return (
                <span
                  key={tid}
                  className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full border font-medium ${
                    isFocusGuest
                      ? 'bg-teal-50 text-teal-800 border-teal-200 font-semibold'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: t.color }}
                  />
                  {t.display_name}
                  {isMe ? ' (You)' : ''}
                </span>
              );
            })}
          </div>
        )}

        {/* Notes */}
        {stay.notes && (
          <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5 leading-relaxed">
            {stay.notes}
          </p>
        )}

        {/* Action Bar */}
        {(stay.address || (stay.lat !== null && stay.lng !== null)) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            {stay.address && (
              <button
                type="button"
                onClick={() => handleCopyAddress(stay)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/70 transition"
              >
                {copiedId === stay.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === stay.id ? 'Copied' : 'Copy Address'}
              </button>
            )}
            {stay.lat !== null && stay.lng !== null && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenStayOnMap(stay)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-teal-800 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-teal-50 transition"
                >
                  <MapIcon className="w-3.5 h-3.5 text-teal-700" />
                  Show on Map
                </button>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${stay.lat},${stay.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-2.5 py-1.5 rounded-xl bg-teal-50 ml-auto transition"
                >
                  Maps
                  <ExternalLink className="w-3 h-3" />
                </a>
              </>
            )}
          </div>
        )}
      </article>
    );
  }

  function renderFlightCard(f: Flight, relationLabel: string | null) {
    const parsed = parseFlightRoute(f.route);
    const dep = splitTimeLabel(f.depart_label);
    const arr = splitTimeLabel(f.arrive_label);
    const airlineInfo = splitAirlineLabel(f.airline);
    const focusSeat = focusTraveler
      ? f.seats.find((s) => matchesTravelerSeat(s.name, focusTraveler)) ?? null
      : null;
    const seatsExpanded = Boolean(expandedSeatFlightIds[f.id]);
    const rowGroups = groupSeatsByRow(f.seats);

    const hasCarryOnWarning = /kg|lb|carry-on|limit|cm/i.test(f.baggage_note ?? '');
    const verifyHint =
      dep.hint && !/^\+\d+$/.test(dep.hint)
        ? dep.hint
        : airlineInfo.hint
          ? airlineInfo.hint
          : /verify/i.test(f.notes ?? '')
            ? 'Verify flight details'
            : null;
    const arrOffsetBadge = arr.hint && /^\+\d+$/.test(arr.hint) ? arr.hint : null;

    return (
      <article
        key={f.id}
        className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs"
      >
        {/* Airline & Flight # Header */}
        <div className="px-3.5 pt-3 pb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {relationLabel && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                {relationLabel}
              </span>
            )}
            <span className="text-xs font-bold text-slate-900 truncate">{airlineInfo.name}</span>
            {f.flight_no && (
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                {f.flight_no}
              </span>
            )}
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={() => openEditFlight(f)}
              aria-label={`Edit flight ${f.route}`}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0 transition"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Airport Route Hero */}
        <div className="px-3.5 pb-3 grid grid-cols-3 items-center gap-2">
          <div className="min-w-0">
            <div className="text-lg font-extrabold tracking-tight text-slate-900 leading-none truncate">
              {parsed.from}
            </div>
            <div className="text-xs font-semibold text-slate-800 mt-1 truncate">{dep.timePart}</div>
            <div className="text-[11px] text-slate-500 truncate">
              {dep.datePart || formatShortDate(f.flight_date)}
            </div>
          </div>

          <div className="flex flex-col items-center justify-center text-center px-1">
            <div className="w-full flex items-center gap-1 text-teal-700">
              <span className="h-px flex-1 border-t border-dashed border-slate-300" />
              <Plane className="w-3.5 h-3.5 shrink-0" />
              <span className="h-px flex-1 border-t border-dashed border-slate-300" />
            </div>
            <span className="text-[11px] font-semibold text-slate-500 mt-1 truncate max-w-full">
              {parsed.via.length > 0 ? `via ${parsed.via.join(', ')}` : 'Nonstop'}
            </span>
          </div>

          <div className="min-w-0 text-right">
            <div className="text-lg font-extrabold tracking-tight text-slate-900 leading-none truncate">
              {parsed.to || '—'}
            </div>
            <div className="text-xs font-semibold text-slate-800 mt-1 truncate">
              {arr.timePart}
              {arrOffsetBadge && (
                <span className="text-[11px] font-bold text-teal-700 ml-1">({arrOffsetBadge})</span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {arr.datePart || formatShortDate(f.flight_date)}
            </div>
          </div>
        </div>

        {/* Boarding-Pass Dashed Divider */}
        <div className="border-t border-dashed border-slate-200 mx-3.5" />

        {/* Lower Details: Callouts, Personal Seat, Expandable Row-Grouped Seats */}
        <div className="px-3.5 py-2.5 space-y-2">
          {(f.baggage_note || verifyHint) && (
            <div className="flex flex-wrap gap-1.5">
              {hasCarryOnWarning && f.baggage_note && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                  <Luggage className="w-3 h-3 shrink-0" />
                  {f.baggage_note}
                </span>
              )}
              {!hasCarryOnWarning && f.baggage_note && !/^(nonstop|1 stop)/i.test(f.baggage_note.trim()) && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                  <Luggage className="w-3 h-3 shrink-0 text-slate-500" />
                  {f.baggage_note}
                </span>
              )}
              {verifyHint && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                  {verifyHint}
                </span>
              )}
            </div>
          )}

          {/* Focus Traveler's Seat + Group Seats Toggle */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {focusTraveler && focusSeat ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold bg-teal-50 text-teal-800 border border-teal-200">
                <span>
                  {focusTraveler.id === currentTravelerId && !selectedPerson
                    ? 'Your seat:'
                    : `${focusTraveler.display_name}'s seat:`}
                </span>
                <span className="font-mono">{focusSeat.seat}</span>
              </span>
            ) : (
              <span className="text-xs text-slate-500">
                {f.seats.length > 0
                  ? focusTraveler
                    ? `No seat listed for ${focusTraveler.display_name}`
                    : `${f.seats.length} seats assigned`
                  : 'No seat assignments yet'}
              </span>
            )}

            {f.seats.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedSeatFlightIds((prev) => ({ ...prev, [f.id]: !prev[f.id] }))
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 transition"
              >
                <span>
                  {seatsExpanded ? 'Hide' : 'All'} seats ({f.seats.length})
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${seatsExpanded ? 'rotate-180' : ''}`}
                />
              </button>
            )}
          </div>

          {/* Expandable Row-Grouped Seating */}
          {seatsExpanded && f.seats.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              {rowGroups.map(([rowLabel, rowSeats]) => (
                <div key={rowLabel} className="space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500">{rowLabel}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {rowSeats.map((s, idx) => {
                      const isFocusSeat = focusTraveler
                        ? matchesTravelerSeat(s.name, focusTraveler)
                        : false;
                      return (
                        <span
                          key={`${f.id}-${rowLabel}-${idx}-${s.name}`}
                          className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg border ${
                            isFocusSeat
                              ? 'bg-teal-50 text-teal-800 border-teal-200 font-bold'
                              : 'bg-slate-50 text-slate-700 border-slate-200 font-medium'
                          }`}
                        >
                          <span>{s.name}</span>
                          <span className="font-mono font-bold">{s.seat}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {f.notes && <p className="text-xs text-slate-500 leading-relaxed pt-0.5">{f.notes}</p>}
        </div>
      </article>
    );
  }

  return (
    <div className="space-y-3.5 pb-24 min-w-0 max-w-full">
      {/* Unified Header & Controls Card (matches ItineraryView & TripOverviewView) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              {showAllTrip ? 'Trip Stays & Flights' : `${city.name} Stays & Flights`}
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {showAllTrip
                ? `${visibleStaysCount} ${visibleStaysCount === 1 ? 'stay' : 'stays'} · ${cities.length} cities · ${flights.length} ${flights.length === 1 ? 'flight' : 'flights'}`
                : `${formatShortDate(city.start_date)} – ${formatShortDate(city.end_date)}${
                    cityNights > 0 ? ` · ${cityNights} ${cityNights === 1 ? 'night' : 'nights'}` : ''
                  }`}
            </p>
          </div>

          {canEdit && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={openAddFlight}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-xs font-semibold text-teal-800 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Flight
              </button>
              <button
                type="button"
                onClick={() => openAddStay()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Stay
              </button>
            </div>
          )}
        </div>

        {/* Sub-tab Jump Bar: All | Hotels | Flights */}
        <div className="grid grid-cols-3 rounded-xl bg-slate-200/70 p-0.5 text-xs font-semibold">
          {(
            [
              ['all', 'All'],
              ['stays', 'Hotels'],
              ['flights', 'Flights']
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSectionTab(id)}
              className={`py-1.5 rounded-lg transition ${
                sectionTab === id ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Scope Toggle (Mine | Everyone) + Person Filter Dropdown */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
          <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setScopeMode('mine');
                setSelectedPersonId(null);
              }}
              className={`px-2.5 py-1 rounded-lg transition ${
                scopeMode === 'mine' && selectedPersonId === null
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600'
              }`}
            >
              Mine{currentTraveler ? ` (${currentTraveler.display_name})` : ''}
            </button>
            <button
              type="button"
              onClick={() => {
                setScopeMode('everyone');
                setSelectedPersonId(null);
              }}
              className={`px-2.5 py-1 rounded-lg transition ${
                scopeMode === 'everyone' && selectedPersonId === null
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600'
              }`}
            >
              Everyone
            </button>
          </div>

          <select
            aria-label="Filter stays and flights by traveler"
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
      </div>

      {/* Active Person Filter Banner (matches ItineraryView) */}
      {selectedPerson && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs text-indigo-900">
          <span className="font-semibold flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 shrink-0" />
            Viewing {selectedPerson.display_name}'s hotels &amp; flight seats
          </span>
          <button
            type="button"
            onClick={() => setSelectedPersonId(null)}
            aria-label="Clear person filter"
            className="p-0.5 rounded hover:bg-indigo-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* All-Trip Lodging Chain Strip */}
      {showAllTrip && sectionTab !== 'flights' && cities.length > 0 && focusTraveler && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {focusTraveler.display_name}'s Lodging Coverage
              </div>
              <div className="text-sm font-bold text-slate-900 mt-0.5">
                {focusTotalNights} {focusTotalNights === 1 ? 'night' : 'nights'} ·{' '}
                {coveredCityIds.size}/{cities.length} cities
              </div>
            </div>
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${
                coveredCityIds.size >= cities.length
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {coveredCityIds.size >= cities.length
                ? 'All cities covered'
                : `${cities.length - coveredCityIds.size} ${
                    cities.length - coveredCityIds.size === 1 ? 'city gap' : 'city gaps'
                  }`}
            </span>
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {cities.map((c) => {
              const hasStay = coveredCityIds.has(c.id);
              const n = nightsBetween(c.start_date, c.end_date);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectCity(c.id)}
                  className="flex-1 min-w-[60px] text-left group"
                >
                  <div
                    className={`h-2 rounded-full transition ${hasStay ? '' : 'bg-slate-200'}`}
                    style={hasStay ? { backgroundColor: getCityStyle(c.slug).dot } : undefined}
                  />
                  <div className="text-[11px] font-semibold text-slate-800 group-hover:text-teal-700 truncate mt-1">
                    {c.name}
                  </div>
                  <div className="text-[11px] text-slate-500">{n > 0 ? `${n}n` : '—'}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hotels / Stays Section */}
      {sectionTab !== 'flights' && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-teal-700 shrink-0" />
              {showAllTrip ? 'All Trip Hotels & Stays' : `${city.name} Hotels & Stays`}
            </h3>
          </div>

          {visibleCities.map((c) => {
            const allCityStays = stays
              .filter((s) => s.city_id === c.id)
              .sort((a, b) => a.check_in.localeCompare(b.check_in) || a.id - b.id);
            const focusCityStay = focusTraveler
              ? allCityStays.find((s) => s.traveler_ids.includes(focusTraveler.id)) ?? null
              : null;

            const staysToRender =
              isFilteringToSinglePerson && focusTraveler
                ? allCityStays.filter((s) => s.traveler_ids.includes(focusTraveler.id))
                : [...allCityStays].sort((a, b) => {
                    const aFocus = focusTraveler && a.traveler_ids.includes(focusTraveler.id) ? 1 : 0;
                    const bFocus = focusTraveler && b.traveler_ids.includes(focusTraveler.id) ? 1 : 0;
                    return bFocus - aFocus;
                  });

            const assignedIds = new Set(allCityStays.flatMap((s) => s.traveler_ids));
            const unassigned = travelers.filter((t) => !assignedIds.has(t.id));
            const unassignedExpanded = Boolean(expandedUnassignedCityIds[c.id]);

            return (
              <div key={c.id} className="space-y-2.5">
                {staysToRender.length === 0 ? (
                  <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-4 text-center space-y-2">
                    <div className="text-xs font-semibold text-slate-800">
                      {isFilteringToSinglePerson && focusTraveler
                        ? `No hotel assigned for ${focusTraveler.display_name} in ${c.name}`
                        : `No hotels listed in ${c.name} yet`}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatShortDate(c.start_date)} → {formatShortDate(c.end_date)}
                    </div>
                    <div className="flex items-center justify-center gap-2 pt-0.5">
                      {isFilteringToSinglePerson && allCityStays.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setScopeMode('everyone');
                            setSelectedPersonId(null);
                          }}
                          className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                        >
                          View {allCityStays.length} group {allCityStays.length === 1 ? 'stay' : 'stays'}
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openAddStay(c)}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Stay
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  staysToRender.map((stay) => renderStayCard(stay, focusCityStay, showAllTrip))
                )}

                {/* Unassigned travelers summary (single-city Everyone mode) */}
                {!showAllTrip && !isFilteringToSinglePerson && allCityStays.length > 0 && unassigned.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedUnassignedCityIds((prev) => ({
                          ...prev,
                          [c.id]: !prev[c.id]
                        }))
                      }
                      className="w-full flex items-center justify-between gap-2 text-left"
                    >
                      <span className="text-slate-600">
                        <strong className="text-slate-900">
                          {assignedIds.size}/{travelers.length}
                        </strong>{' '}
                        travelers assigned in {c.name}
                      </span>
                      <span className="font-semibold text-teal-700 shrink-0">
                        {unassignedExpanded ? 'Hide' : `${unassigned.length} unassigned`}
                      </span>
                    </button>
                    {unassignedExpanded && (
                      <div className="flex flex-wrap gap-1.5 pt-2 mt-2 border-t border-slate-100">
                        {unassigned.map((t) => (
                          <span
                            key={t.id}
                            className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-slate-600 font-medium"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: t.color }}
                            />
                            {t.display_name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* Flights Section */}
      {sectionTab !== 'stays' && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Plane className="w-4 h-4 text-teal-700 shrink-0" />
              {isFilteringToSinglePerson && focusTraveler
                ? `${focusTraveler.display_name}'s Flights (${filteredFlights.length})`
                : `Group Flights & Seats (${filteredFlights.length})`}
            </h3>
          </div>

          {filteredFlights.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-4 text-center space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                {isFilteringToSinglePerson && focusTraveler
                  ? `No flight seats listed for ${focusTraveler.display_name}`
                  : 'No flights added yet'}
              </div>
              {isFilteringToSinglePerson && sortedFlights.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setScopeMode('everyone');
                    setSelectedPersonId(null);
                  }}
                  className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                >
                  Show all {sortedFlights.length} group flights
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {cityLinkedFlights.map(({ flight, relation }) =>
                renderFlightCard(flight, `${relation} ${city.name}`)
              )}
              {cityLinkedFlights.length > 0 && otherFlights.length > 0 && (
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 pt-1">
                  Other Trip Flights
                </div>
              )}
              {otherFlights.map((f) => renderFlightCard(f, null))}
            </div>
          )}
        </section>
      )}

      {/* Add / Edit Stay Modal */}
      {modalOpen && (
        <ModalShell
          onClose={() => setModalOpen(false)}
          ariaLabel={editingStay ? 'Edit Stay' : `Add Stay in ${stayModalCity.name}`}
          maxHeightClass="max-h-[85vh]"
        >
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {editingStay ? 'Edit Stay' : `Add Stay in ${stayModalCity.name}`}
            </h3>
            <button
              type="button"
              aria-label="Close stay modal"
              onClick={() => setModalOpen(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <form onSubmit={handleSubmitStay} className="p-5 overflow-y-auto space-y-3.5">
            {allCities.length > 1 && (
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">City *</label>
                <select
                  value={stayCityId}
                  onChange={(e) => handleChangeStayCity(Number(e.target.value))}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
                >
                  {allCities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({formatShortDate(c.start_date, false)} – {formatShortDate(c.end_date, false)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <PlaceSearchBox
              city={stayModalCity}
              label={`Find Hotel or Airbnb Address in ${stayModalCity.name}`}
              placeholder="Search hotel name or street address…"
              locationText={address}
              lat={stayLat}
              lng={stayLng}
              onLocationTextChange={setAddress}
              onSelectPlace={handleSelectStayPlace}
              onCoordsChange={(nextLat, nextLng) => {
                setStayLat(nextLat);
                setStayLng(nextLng);
              }}
            />

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Hotel / Airbnb Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Check-in *</label>
                <input
                  type="date"
                  required
                  value={checkIn}
                  onChange={(e) => setCheckIn(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Check-out *</label>
                <input
                  type="date"
                  required
                  value={checkOut}
                  onChange={(e) => setCheckOut(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700">Who is staying here?</label>
              <div className="flex flex-wrap gap-1.5">
                {travelers.map((t) => {
                  const active = guestIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleGuest(t.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                        active
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: active ? 'currentColor' : t.color }}
                      />
                      {t.display_name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>

            {stayError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                {stayError}
              </p>
            )}

            <div className="flex gap-2 pt-2">
              {editingStay && canEdit && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteStayClick}
                  aria-label="Delete stay"
                  title="Delete stay"
                  className="px-3 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 text-sm font-semibold inline-flex items-center justify-center disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save Stay'}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {/* Add / Edit Flight Modal */}
      {flightModalOpen && (
        <ModalShell
          onClose={() => setFlightModalOpen(false)}
          ariaLabel={editingFlight ? 'Edit Flight and Seats' : 'Add Flight'}
          maxHeightClass="max-h-[88vh]"
        >
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {editingFlight ? 'Edit Flight & Seats' : 'Add Flight'}
            </h3>
            <button
              type="button"
              aria-label="Close flight modal"
              onClick={() => setFlightModalOpen(false)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <form onSubmit={handleSubmitFlight} className="p-5 overflow-y-auto space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Route *</label>
                <input
                  type="text"
                  required
                  value={fRoute}
                  onChange={(e) => setFRoute(e.target.value)}
                  placeholder="LPQ → BKK"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Flight Date *</label>
                <input
                  type="date"
                  required
                  value={fDate}
                  onChange={(e) => setFDate(e.target.value)}
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Airline *</label>
                <input
                  type="text"
                  required
                  value={fAirline}
                  onChange={(e) => setFAirline(e.target.value)}
                  placeholder="Cathay Pacific"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Flight #</label>
                <input
                  type="text"
                  value={fNo}
                  onChange={(e) => setFNo(e.target.value)}
                  placeholder="CX873"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Departure</label>
                <input
                  type="text"
                  value={fDepart}
                  onChange={(e) => setFDepart(e.target.value)}
                  placeholder="Mon Jan 4 · 11:55 PM"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Arrival</label>
                <input
                  type="text"
                  value={fArrive}
                  onChange={(e) => setFArrive(e.target.value)}
                  placeholder="Wed Jan 6 · 6:20 AM"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Baggage Note</label>
              <input
                type="text"
                value={fBaggage}
                onChange={(e) => setFBaggage(e.target.value)}
                placeholder="Carry-on limit: 7 kg"
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>

            {/* Seat Assignments List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">Seat Assignments</label>
                <button
                  type="button"
                  onClick={() => setFSeats((prev) => [...prev, { name: '', seat: '' }])}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Seat
                </button>
              </div>

              {/* Quick-pick traveler chips */}
              {travelers.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {travelers
                    .filter((t) => !fSeats.some((s) => matchesTravelerSeat(s.name, t)))
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          setFSeats((prev) => [...prev, { name: t.display_name, seat: '' }])
                        }
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-slate-50 hover:bg-teal-50 text-slate-600 hover:text-teal-800 border border-slate-200 hover:border-teal-200 transition"
                      >
                        <Plus className="w-3 h-3" />
                        {t.display_name}
                      </button>
                    ))}
                </div>
              )}

              <div className="space-y-1.5">
                {fSeats.map((row, idx) => (
                  <div key={idx} className="flex gap-1.5 items-center">
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) =>
                        setFSeats((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                        )
                      }
                      placeholder="Traveler name"
                      className="flex-1 px-2.5 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300"
                    />
                    <input
                      type="text"
                      value={row.seat}
                      onChange={(e) =>
                        setFSeats((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, seat: e.target.value } : r))
                        )
                      }
                      placeholder="50J"
                      className="w-28 px-2.5 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300"
                    />
                    <button
                      type="button"
                      onClick={() => setFSeats((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Remove seat row"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">Notes</label>
              <textarea
                rows={2}
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
              />
            </div>

            {flightError && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2 leading-relaxed">
                {flightError}
              </p>
            )}

            <div className="flex gap-2 pt-2">
              {editingFlight && canEdit && (
                <button
                  type="button"
                  disabled={savingFlight}
                  onClick={handleDeleteFlightClick}
                  aria-label="Delete flight"
                  title="Delete flight"
                  className="px-3 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 text-sm font-semibold inline-flex items-center justify-center disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setFlightModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFlight}
                className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
              >
                {savingFlight ? 'Saving…' : 'Save Flight'}
              </button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
}
