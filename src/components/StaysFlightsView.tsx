import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  Bus,
  Calendar,
  Car,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Footprints,
  Loader2,
  Luggage,
  Map as MapIcon,
  MapPin,
  Pencil,
  Plane,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X
} from 'lucide-react';
import type {
  City,
  Flight,
  FlightLeg,
  FlightSeat,
  Stay,
  TransportBooking,
  TransportKind,
  Traveler
} from '../data/types';
import { getCityStyle } from '../lib/cityColors';
import {
  buildSummaryFromLegs,
  computeLayoverBetweenLegs,
  getFlightLegs,
  getFlightStatusUrl,
  normalizeFlightLegs,
  parseFlightNumbersInput,
  parseFlightRoute
} from '../lib/flightLegs';
import { lookupFlightByNumber, type FlightLookupSource } from '../lib/flightLookup';
import { compareFlights } from '../lib/itinerarySort';
import type { PlaceResult } from '../lib/placeSearch';
import { formatDistance, formatDuration, haversineMeters } from '../lib/routing';
import {
  bookingAppliesToTraveler,
  bookingMatchesCity,
  compareTransportBookings,
  TRANSPORT_KIND_META,
  TRANSPORT_KINDS
} from '../lib/transportBookings';
import { matchesTravelerSeat } from '../lib/travelerMatch';
import type { NewFlightInput, NewStayInput, NewTransportBookingInput } from '../lib/tripService';
import { ModalShell } from './ModalShell';
import { PlaceSearchBox } from './PlaceSearchBox';
import { TaxiCardModal, type TaxiCardTarget } from './TaxiCardModal';
import { TransportBookingCard, TransportKindIcon } from './TransportBookingCard';
import { TransportBookingModal } from './TransportBookingModal';

export type StaysSectionTab = 'all' | 'stays' | 'flights' | 'transport';

interface StaysFlightsViewProps {
  city: City;
  cities: City[];
  allCities: City[];
  showAllTrip: boolean;
  stays: Stay[];
  flights: Flight[];
  transportBookings: TransportBooking[];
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
  onSaveTransportBooking: (
    input: NewTransportBookingInput,
    editingId: number | null
  ) => Promise<string | null>;
  onDeleteTransportBooking: (booking: TransportBooking) => Promise<boolean>;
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

type FlightCityRelation = 'Arriving' | 'Departing' | 'Layover';

function matchesCityAirport(codeOrName: string, codes: string[], cityLower: string): boolean {
  if (!codeOrName) return false;
  const parts = codeOrName
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts) {
    if (codes.includes(part.toUpperCase()) || part.toLowerCase().includes(cityLower)) {
      return true;
    }
  }
  return false;
}

function getFlightRelationToCity(flight: Flight, city: City): FlightCityRelation | null {
  const { from, to, via } = parseFlightRoute(flight.route);
  const codes = CITY_AIRPORT_CODES[city.slug] ?? [];
  const cityLower = city.name.toLowerCase();

  if (matchesCityAirport(to, codes, cityLower)) return 'Arriving';
  if (matchesCityAirport(from, codes, cityLower)) return 'Departing';

  for (const stop of via) {
    if (matchesCityAirport(stop, codes, cityLower)) return 'Layover';
  }
  const legs = getFlightLegs(flight);
  for (let i = 0; i < legs.length - 1; i += 1) {
    if (
      matchesCityAirport(legs[i].to_code, codes, cityLower) ||
      matchesCityAirport(legs[i + 1].from_code, codes, cityLower)
    ) {
      return 'Layover';
    }
  }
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
  transportBookings,
  travelers,
  currentTravelerId,
  canEdit,
  sectionRequest,
  onSelectCity,
  onOpenStayOnMap,
  onSaveStay,
  onDeleteStay,
  onSaveFlight,
  onDeleteFlight,
  onSaveTransportBooking,
  onDeleteTransportBooking
}: StaysFlightsViewProps) {
  const [sectionTab, setSectionTab] = useState<StaysSectionTab>('all');
  const [transportKindFilter, setTransportKindFilter] = useState<'all' | TransportKind>('all');
  const [scopeMode, setScopeMode] = useState<'mine' | 'everyone'>('everyone');
  const [selectedPersonId, setSelectedPersonId] = useState<number | null>(null);
  const [travelerPickerOpen, setTravelerPickerOpen] = useState(false);
  const [showOtherFlights, setShowOtherFlights] = useState(false);
  const [showOtherTransport, setShowOtherTransport] = useState(false);
  const [expandedSeatFlightIds, setExpandedSeatFlightIds] = useState<Record<number, boolean>>({});
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [taxiTarget, setTaxiTarget] = useState<TaxiCardTarget | null>(null);

  // Transport booking editor modal state
  const [transportModalOpen, setTransportModalOpen] = useState(false);
  const [editingTransport, setEditingTransport] = useState<TransportBooking | null>(null);
  const [transportInitialKind, setTransportInitialKind] = useState<TransportKind>('bus');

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
  const [fLegs, setFLegs] = useState<FlightLeg[]>([]);
  const [fBaggage, setFBaggage] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [fSeats, setFSeats] = useState<FlightSeat[]>([]);
  const [savingFlight, setSavingFlight] = useState(false);
  const [flightError, setFlightError] = useState<string | null>(null);
  const [lookingUpFlight, setLookingUpFlight] = useState(false);
  const [lookupStatus, setLookupStatus] = useState<{
    kind: 'success' | 'warning' | 'error';
    message: string;
    sources?: FlightLookupSource[];
  } | null>(null);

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

  useEffect(() => {
    setShowOtherFlights(false);
    setShowOtherTransport(false);
  }, [city.id, showAllTrip]);

  const didMountSectionRef = useRef(false);
  useLayoutEffect(() => {
    if (!didMountSectionRef.current) {
      didMountSectionRef.current = true;
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [sectionTab, sectionRequest?.nonce]);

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

  async function handleCopyText(key: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  function openAddTransport(kind: TransportKind = 'bus') {
    setEditingTransport(null);
    setTransportInitialKind(kind);
    setTransportModalOpen(true);
  }

  function openEditTransport(booking: TransportBooking) {
    setEditingTransport(booking);
    setTransportInitialKind(booking.kind);
    setTransportModalOpen(true);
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
    setFLegs([]);
    setFBaggage('');
    setFNotes('');
    setFSeats([]);
    setFlightError(null);
    setLookupStatus(null);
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
    setFLegs(getFlightLegs(f).map((leg) => ({ ...leg })));
    setFBaggage(f.baggage_note ?? '');
    setFNotes(f.notes ?? '');
    setFSeats(f.seats.map((s) => ({ ...s })));
    setFlightError(null);
    setLookupStatus(null);
    setFlightModalOpen(true);
  }

  function applyLegsAndSyncSummary(nextLegs: FlightLeg[]) {
    setFLegs(nextLegs);
    const summary = buildSummaryFromLegs(nextLegs);
    if (!summary) return;
    if (summary.route) setFRoute(summary.route);
    if (summary.flight_no) setFNo(summary.flight_no);
    if (summary.airline && !fAirline.trim()) setFAirline(summary.airline);
    if (summary.depart_label) setFDepart(summary.depart_label);
    if (summary.arrive_label) setFArrive(summary.arrive_label);
  }

  function handleAddFlightLeg() {
    if (fLegs.length === 0) {
      const parsed = parseFlightRoute(fRoute);
      const flightNos = parseFlightNumbersInput(fNo);
      const midStop = parsed.via[0] ?? '';
      const leg1: FlightLeg = {
        flight_no: flightNos[0] ?? null,
        airline: fAirline.trim() || null,
        from_code: parsed.from || '',
        to_code: midStop,
        depart_label: fDepart.trim(),
        arrive_label: ''
      };
      const leg2: FlightLeg = {
        flight_no: flightNos[1] ?? null,
        airline: fAirline.trim() || null,
        from_code: midStop,
        to_code: parsed.to || '',
        depart_label: '',
        arrive_label: fArrive.trim()
      };
      setFLegs([leg1, leg2]);
      return;
    }

    const prev = fLegs[fLegs.length - 1];
    const nextLeg: FlightLeg = {
      flight_no: null,
      airline: prev.airline || fAirline.trim() || null,
      from_code: prev.to_code || '',
      to_code: '',
      depart_label: '',
      arrive_label: ''
    };
    setFLegs([...fLegs, nextLeg]);
  }

  function handleUpdateFlightLeg(index: number, patch: Partial<FlightLeg>) {
    const nextLegs = fLegs.map((leg, i) => {
      if (i === index) return { ...leg, ...patch };
      // If user edits Leg N's destination and Leg N+1's origin was empty or matched the old destination, keep them chained!
      if (
        i === index + 1 &&
        typeof patch.to_code === 'string' &&
        (!leg.from_code.trim() || leg.from_code.trim().toUpperCase() === fLegs[index].to_code.trim().toUpperCase())
      ) {
        return { ...leg, from_code: patch.to_code };
      }
      return leg;
    });
    applyLegsAndSyncSummary(nextLegs);
  }

  function handleRemoveFlightLeg(index: number) {
    const nextLegs = fLegs.filter((_, i) => i !== index);
    applyLegsAndSyncSummary(nextLegs);
  }

  async function handleLookupFlight() {
    setFlightError(null);
    setLookupStatus(null);

    const legFlightNoJoined = fLegs
      .map((l) => l.flight_no?.trim() ?? '')
      .filter(Boolean)
      .join(' / ');
    const queryInput = fNo.trim() || legFlightNoJoined;

    if (!queryInput) {
      setLookupStatus({
        kind: 'error',
        message: 'Type a flight # (like CX873 or TG603 / TG570) first, then tap Auto-fill.'
      });
      return;
    }

    setLookingUpFlight(true);
    try {
      const res = await lookupFlightByNumber({
        flightNumbersInput: queryInput,
        flightDate: fDate,
        routeHint: fRoute
      });
      if (!res.ok || !res.flight) {
        setLookupStatus({
          kind: 'error',
          message: res.error || 'Could not look up this flight number. Enter details manually below.',
          sources: res.sources
        });
        return;
      }

      const found = res.flight;
      if (found.airline) setFAirline(found.airline);
      if (found.flight_no) setFNo(found.flight_no);
      if (found.route) setFRoute(found.route);
      if (found.depart_label) setFDepart(found.depart_label);
      if (found.arrive_label) setFArrive(found.arrive_label);
      if (found.legs.length > 0) setFLegs(found.legs);
      if (found.baggage_note && !fBaggage.trim()) setFBaggage(found.baggage_note);

      const layoverSummary =
        found.legs.length > 1
          ? found.legs
              .slice(0, -1)
              .map((leg, i) => {
                const info = computeLayoverBetweenLegs(leg, found.legs[i + 1], fDate);
                return info.durationLabel
                  ? `${info.durationLabel} in ${info.airportLabel}`
                  : `stop in ${info.airportLabel}`;
              })
              .join(', ')
          : '';

      const baseMsg = found.route
        ? `Auto-filled ${found.route}${layoverSummary ? ` (${layoverSummary})` : ''}.`
        : 'Flight details auto-filled.';
      const caveat = found.note
        ? ` ${found.note}`
        : res.usedGoogleSearch
          ? ' Double-check times against your booking.'
          : ' Based on typical schedule — verify exact times against your ticket.';

      setLookupStatus({
        kind: res.usedGoogleSearch ? 'success' : 'warning',
        message: `${baseMsg}${caveat}`,
        sources: res.sources
      });
    } finally {
      setLookingUpFlight(false);
    }
  }

  async function handleSubmitFlight(e: FormEvent) {
    e.preventDefault();
    setFlightError(null);

    const cleanedLegs = normalizeFlightLegs(fLegs);
    const legSummary = cleanedLegs.length > 0 ? buildSummaryFromLegs(cleanedLegs) : null;
    const resolvedRoute = fRoute.trim() || legSummary?.route || '';
    const resolvedAirline = fAirline.trim() || legSummary?.airline || '';

    if (!resolvedRoute || !resolvedAirline || !fDate.trim()) {
      setFlightError('Route, date, and airline are required.');
      return;
    }
    setSavingFlight(true);
    try {
      const cleanedSeats = fSeats
        .map((s) => ({ name: s.name.trim(), seat: s.seat.trim() || 'TBD' }))
        .filter((s) => s.name.length > 0);
      const nextDepart = fDepart.trim() || legSummary?.depart_label || fDate;
      const nextArrive = fArrive.trim() || legSummary?.arrive_label || 'TBD';
      const nextFlightNo = fNo.trim() || legSummary?.flight_no || null;
      const timingChanged =
        !editingFlight ||
        editingFlight.flight_date !== fDate ||
        editingFlight.depart_label.trim() !== nextDepart;
      const err = await onSaveFlight(
        {
          route: resolvedRoute,
          flight_date: fDate,
          airline: resolvedAirline,
          flight_no: nextFlightNo,
          depart_label: nextDepart,
          arrive_label: nextArrive,
          legs: cleanedLegs,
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
    return sortedFlights.filter(
      (f) => f.seats.length === 0 || f.seats.some((s) => matchesTravelerSeat(s.name, focusTraveler))
    );
  }, [sortedFlights, isFilteringToSinglePerson, focusTraveler]);

  const { cityLinkedFlights, otherFlights } = useMemo(() => {
    if (showAllTrip) {
      return {
        cityLinkedFlights: [] as Array<{ flight: Flight; relation: FlightCityRelation }>,
        otherFlights: filteredFlights
      };
    }
    const linked: Array<{ flight: Flight; relation: FlightCityRelation }> = [];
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

  const hasOtherTravelersCityFlights = useMemo(
    () =>
      !showAllTrip &&
      isFilteringToSinglePerson &&
      cityLinkedFlights.length === 0 &&
      sortedFlights.some((f) => getFlightRelationToCity(f, city) !== null),
    [showAllTrip, isFilteringToSinglePerson, cityLinkedFlights.length, sortedFlights, city]
  );

  // Ground & water transport bookings (bus, boat/ferry, car rental, train)
  const sortedTransportBookings = useMemo(
    () => [...transportBookings].sort(compareTransportBookings),
    [transportBookings]
  );

  const travelerFilteredTransport = useMemo(() => {
    if (!isFilteringToSinglePerson || !focusTraveler) return sortedTransportBookings;
    return sortedTransportBookings.filter((tb) => bookingAppliesToTraveler(tb, focusTraveler.id));
  }, [sortedTransportBookings, isFilteringToSinglePerson, focusTraveler]);

  const scopeTravelerTransport = useMemo(() => {
    if (showAllTrip) return travelerFilteredTransport;
    return travelerFilteredTransport.filter((tb) => bookingMatchesCity(tb, city));
  }, [travelerFilteredTransport, showAllTrip, city]);

  const transportKindCounts = useMemo(() => {
    const counts: Record<TransportKind, number> = {
      bus: 0,
      boat: 0,
      car_rental: 0,
      train: 0
    };
    for (const tb of scopeTravelerTransport) {
      counts[tb.kind] = (counts[tb.kind] ?? 0) + 1;
    }
    return counts;
  }, [scopeTravelerTransport]);

  const filteredTransportBookings = useMemo(() => {
    if (transportKindFilter === 'all') return travelerFilteredTransport;
    return travelerFilteredTransport.filter((tb) => tb.kind === transportKindFilter);
  }, [travelerFilteredTransport, transportKindFilter]);

  const { cityLinkedTransport, otherTransport } = useMemo(() => {
    if (showAllTrip) {
      return {
        cityLinkedTransport: [] as TransportBooking[],
        otherTransport: filteredTransportBookings
      };
    }
    const linked: TransportBooking[] = [];
    const rest: TransportBooking[] = [];
    for (const tb of filteredTransportBookings) {
      if (bookingMatchesCity(tb, city)) {
        linked.push(tb);
      } else {
        rest.push(tb);
      }
    }
    return { cityLinkedTransport: linked, otherTransport: rest };
  }, [filteredTransportBookings, showAllTrip, city]);

  const hasOtherTravelersCityTransport = useMemo(
    () =>
      !showAllTrip &&
      isFilteringToSinglePerson &&
      cityLinkedTransport.length === 0 &&
      sortedTransportBookings.some(
        (tb) =>
          bookingMatchesCity(tb, city) &&
          (transportKindFilter === 'all' || tb.kind === transportKindFilter)
      ),
    [
      showAllTrip,
      isFilteringToSinglePerson,
      cityLinkedTransport.length,
      sortedTransportBookings,
      city,
      transportKindFilter
    ]
  );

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
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={() =>
              setTaxiTarget({
                name: stay.name,
                address: stay.address,
                googlePlaceId: null,
                lat: stay.lat,
                lng: stay.lng,
                phone: null,
                city: stayCity ?? city
              })
            }
            className="inline-flex items-center gap-1 text-xs font-semibold text-amber-900 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200/80 transition"
          >
            <Car className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            Taxi Card
          </button>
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
                Map
              </button>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${stay.lat},${stay.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-900 px-2.5 py-1.5 rounded-xl bg-teal-50 ml-auto transition"
              >
                Google Maps
                <ExternalLink className="w-3 h-3" />
              </a>
            </>
          )}
        </div>
      </article>
    );
  }

  function renderFlightCard(f: Flight, relation: FlightCityRelation | null) {
    const parsed = parseFlightRoute(f.route);
    const dep = splitTimeLabel(f.depart_label);
    const arr = splitTimeLabel(f.arrive_label);
    const airlineInfo = splitAirlineLabel(f.airline);
    const legs = getFlightLegs(f);
    const layovers =
      legs.length > 1
        ? legs.slice(0, -1).map((leg, i) => computeLayoverBetweenLegs(leg, legs[i + 1], f.flight_date))
        : [];
    const hasTightOrAirportChange = layovers.some((l) => l.isTight || l.isAirportChange);
    const heroViaLabel =
      layovers.length === 1
        ? layovers[0].durationLabel
          ? `via ${layovers[0].airportLabel} · ${layovers[0].durationLabel}`
          : `via ${layovers[0].airportLabel}`
        : layovers.length > 1
          ? `via ${layovers.map((l) => l.airportLabel).join(', ')}`
          : parsed.via.length > 0
            ? `via ${parsed.via.join(', ')}`
            : 'Nonstop';
    const singleStatusUrl = legs.length <= 1 && f.flight_no ? getFlightStatusUrl(f.flight_no) : null;
    const relationLabel =
      relation === 'Layover' ? `Layover in ${city.name}` : relation ? `${relation} ${city.name}` : null;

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
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                  relation === 'Layover'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-teal-50 text-teal-800 border-teal-200'
                }`}
              >
                {relationLabel}
              </span>
            )}
            <span className="text-xs font-bold text-slate-900 truncate">{airlineInfo.name}</span>
            {f.flight_no &&
              (singleStatusUrl ? (
                <a
                  href={singleStatusUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`Check live status for ${f.flight_no}`}
                  className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-800 transition"
                >
                  <span>{f.flight_no}</span>
                  <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                </a>
              ) : (
                <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                  {f.flight_no}
                </span>
              ))}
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
            <span
              className={`text-[11px] font-semibold mt-1 truncate max-w-full ${
                hasTightOrAirportChange
                  ? 'text-amber-700'
                  : layovers.length > 0 || parsed.via.length > 0
                    ? 'text-teal-800'
                    : 'text-slate-500'
              }`}
            >
              {heroViaLabel}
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

        {/* Connecting Legs & Layover Breakdown (shown automatically for multi-stop flights) */}
        {legs.length > 1 && (
          <div className="mx-3.5 mb-3 rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-2">
            {legs.map((leg, idx) => {
              const legDep = splitTimeLabel(leg.depart_label);
              const legArr = splitTimeLabel(leg.arrive_label);
              const legStatusUrl = leg.flight_no ? getFlightStatusUrl(leg.flight_no) : null;
              const layoverAfter = idx < legs.length - 1 ? layovers[idx] : null;
              return (
                <div key={`${f.id}-leg-${idx}`} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Leg {idx + 1}
                      </span>
                      <span className="font-bold text-slate-900">
                        {leg.from_code || '?'} → {leg.to_code || '?'}
                      </span>
                      {leg.flight_no &&
                        (legStatusUrl ? (
                          <a
                            href={legStatusUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Check live status for ${leg.flight_no}`}
                            className="inline-flex items-center gap-0.5 text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-teal-800 hover:border-teal-400 transition"
                          >
                            <span>{leg.flight_no}</span>
                            <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                          </a>
                        ) : (
                          <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                            {leg.flight_no}
                          </span>
                        ))}
                      {leg.depart_terminal && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600">
                          {leg.depart_terminal}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-slate-600 shrink-0 text-right">
                      {legDep.timePart || 'TBD'}
                      {legArr.timePart ? ` – ${legArr.timePart}` : ''}
                    </div>
                  </div>

                  {layoverAfter && (
                    <div className="flex items-center gap-1.5 pl-1">
                      <span className="h-px flex-1 border-t border-dashed border-slate-300" />
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                          layoverAfter.isTight || layoverAfter.isAirportChange
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-white text-slate-600 border-slate-200'
                        }`}
                      >
                        <Clock className="w-3 h-3 shrink-0" />
                        {layoverAfter.isAirportChange
                          ? `Airport change: ${layoverAfter.airportLabel}${layoverAfter.durationLabel ? ` · ${layoverAfter.durationLabel}` : ''}`
                          : layoverAfter.durationLabel
                            ? `${layoverAfter.isTight ? 'Tight layover' : 'Layover'} in ${layoverAfter.airportLabel} · ${layoverAfter.durationLabel}`
                            : `Stop in ${layoverAfter.airportLabel}`}
                      </span>
                      <span className="h-px flex-1 border-t border-dashed border-slate-300" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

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
              {showAllTrip ? 'Trip Travel & Stays' : `${city.name} Travel & Stays`}
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {showAllTrip
                ? `${visibleStaysCount} ${visibleStaysCount === 1 ? 'stay' : 'stays'} · ${flights.length} ${flights.length === 1 ? 'flight' : 'flights'} · ${transportBookings.length} transit`
                : `${formatShortDate(city.start_date)} – ${formatShortDate(city.end_date)}${
                    cityNights > 0 ? ` · ${cityNights} ${cityNights === 1 ? 'night' : 'nights'}` : ''
                  }`}
            </p>
          </div>

          {canEdit && sectionTab !== 'all' && (
            <button
              type="button"
              onClick={() => {
                if (sectionTab === 'stays') openAddStay();
                else if (sectionTab === 'flights') openAddFlight();
                else openAddTransport(transportKindFilter === 'all' ? 'bus' : transportKindFilter);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 transition"
            >
              <Plus className="w-3.5 h-3.5" />
              {sectionTab === 'stays'
                ? 'Add Stay'
                : sectionTab === 'flights'
                  ? 'Add Flight'
                  : 'Add Transit'}
            </button>
          )}
        </div>

        {/* Sub-tab Jump Bar: All | Hotels | Flights | Transit */}
        <div className="grid grid-cols-4 rounded-xl bg-slate-200/70 p-0.5 text-xs font-semibold">
          {(
            [
              ['all', 'All'],
              ['stays', 'Hotels'],
              ['flights', 'Flights'],
              ['transport', 'Transit']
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

        {/* Scope Toggle: Me | Everyone + Pill-Based Traveler Picker */}
        <div className="space-y-2 pt-2 border-t border-slate-200/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-slate-200/70 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setScopeMode('mine');
                  setSelectedPersonId(null);
                }}
                className={`px-3 py-1.5 rounded-lg transition ${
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
                className={`px-3 py-1.5 rounded-lg transition ${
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
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition max-w-[140px] ${
                  selectedPerson !== null
                    ? 'bg-teal-700 text-white border-teal-700'
                    : travelerPickerOpen
                      ? 'bg-teal-50 text-teal-800 border-teal-200'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {selectedPerson ? selectedPerson.display_name : 'Traveler'}
                </span>
              </button>
              {selectedPerson !== null && (
                <button
                  type="button"
                  onClick={() => setSelectedPersonId(null)}
                  aria-label="Clear traveler filter"
                  className="p-1.5 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-800 transition shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {travelerPickerOpen && (
            <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
              {travelers.map((t) => {
                const active = selectedPersonId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      if (active) {
                        setSelectedPersonId(null);
                      } else {
                        setSelectedPersonId(t.id);
                      }
                    }}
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

      {/* All-Trip Lodging Chain Strip */}
      {showAllTrip && (sectionTab === 'all' || sectionTab === 'stays') && cities.length > 0 && focusTraveler && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {focusTraveler.display_name}'s Lodging Coverage
            </div>
            <div className="text-sm font-bold text-slate-900 mt-0.5">
              {focusTotalNights} {focusTotalNights === 1 ? 'night' : 'nights'}
            </div>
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
      {(sectionTab === 'all' || sectionTab === 'stays') && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-teal-700 shrink-0" />
              {showAllTrip ? 'All Trip Hotels & Stays' : `${city.name} Hotels & Stays`}
            </h3>
            {canEdit && sectionTab === 'all' && (
              <button
                type="button"
                onClick={() => openAddStay()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Stay
              </button>
            )}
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
              </div>
            );
          })}
        </section>
      )}

      {/* Flights Section */}
      {(sectionTab === 'all' || sectionTab === 'flights') && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Plane className="w-4 h-4 text-teal-700 shrink-0" />
              {showAllTrip
                ? isFilteringToSinglePerson && focusTraveler
                  ? `${focusTraveler.display_name}'s Flights (${filteredFlights.length})`
                  : `Group Flights & Seats (${filteredFlights.length})`
                : isFilteringToSinglePerson && focusTraveler
                  ? `${focusTraveler.display_name}'s ${city.name} Flights (${cityLinkedFlights.length})`
                  : `${city.name} Flights (${cityLinkedFlights.length})`}
            </h3>
            {canEdit && sectionTab === 'all' && (
              <button
                type="button"
                onClick={openAddFlight}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Flight
              </button>
            )}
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
          ) : showAllTrip ? (
            <div className="space-y-2.5">
              {otherFlights.map((f) => renderFlightCard(f, null))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {cityLinkedFlights.length > 0 ? (
                cityLinkedFlights.map(({ flight, relation }) => renderFlightCard(flight, relation))
              ) : (
                <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-4 text-center space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    {isFilteringToSinglePerson && focusTraveler
                      ? `No ${city.name} flights listed for ${focusTraveler.display_name}`
                      : `No flights directly linked to ${city.name}`}
                  </div>
                  {hasOtherTravelersCityFlights && (
                    <button
                      type="button"
                      onClick={() => {
                        setScopeMode('everyone');
                        setSelectedPersonId(null);
                      }}
                      className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                    >
                      Show everyone&apos;s {city.name} flights
                    </button>
                  )}
                </div>
              )}

              {otherFlights.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowOtherFlights((v) => !v)}
                    aria-expanded={showOtherFlights}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-100/80 hover:bg-slate-100 border border-slate-200/90 text-xs font-semibold text-slate-600 hover:text-slate-900 transition"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Plane className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        Other Trip Flights ({otherFlights.length})
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 shrink-0">
                      {showOtherFlights ? 'Hide' : 'Show'}
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${showOtherFlights ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </button>

                  {showOtherFlights && (
                    <div className="pl-2.5 border-l-2 border-slate-200 space-y-2.5">
                      {otherFlights.map((f) => renderFlightCard(f, null))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Ground & Water Transport Section: Bus, Boat / Ferry, Car Rental & Train */}
      {(sectionTab === 'all' || sectionTab === 'transport') && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Bus className="w-4 h-4 text-teal-700 shrink-0" />
              {showAllTrip
                ? isFilteringToSinglePerson && focusTraveler
                  ? `${focusTraveler.display_name}'s Bus, Boat, Car & Train (${filteredTransportBookings.length})`
                  : `Bus, Boat, Car Rental & Train (${filteredTransportBookings.length})`
                : isFilteringToSinglePerson && focusTraveler
                  ? `${focusTraveler.display_name}'s ${city.name} Transit (${cityLinkedTransport.length})`
                  : `${city.name} Transit (${cityLinkedTransport.length})`}
            </h3>
            {canEdit && sectionTab === 'all' && (
              <button
                type="button"
                onClick={() => openAddTransport(transportKindFilter === 'all' ? 'bus' : transportKindFilter)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold shrink-0 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Transit
              </button>
            )}
          </div>

          {/* Transport Type Filter Pills */}
          {(travelerFilteredTransport.length > 0 || sectionTab === 'transport') && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setTransportKindFilter('all')}
                className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                  transportKindFilter === 'all'
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                }`}
              >
                All ({scopeTravelerTransport.length})
              </button>
              {TRANSPORT_KINDS.map((k) => {
                const active = transportKindFilter === k;
                const count = transportKindCounts[k];
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTransportKindFilter(k)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <TransportKindIcon kind={k} className="w-3.5 h-3.5 shrink-0" />
                    <span>{TRANSPORT_KIND_META[k].shortLabel}</span>
                    {count > 0 && <span className="opacity-80">({count})</span>}
                  </button>
                );
              })}
            </div>
          )}

          {filteredTransportBookings.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-4 text-center space-y-2.5">
              <div className="text-xs font-semibold text-slate-800">
                {transportKindFilter !== 'all'
                  ? `No ${TRANSPORT_KIND_META[transportKindFilter].label.toLowerCase()} bookings yet`
                  : isFilteringToSinglePerson && focusTraveler
                    ? `No bus, boat, car rental, or train bookings for ${focusTraveler.display_name}`
                    : 'No bus, boat, car rental, or train bookings yet'}
              </div>
              <p className="text-[11px] text-slate-500">
                Track ferries, shuttle buses, train tickets, and car rental pickup details offline.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                {transportKindFilter !== 'all' && travelerFilteredTransport.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTransportKindFilter('all')}
                    className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                  >
                    Show all ({scopeTravelerTransport.length || travelerFilteredTransport.length})
                  </button>
                )}
                {isFilteringToSinglePerson && sortedTransportBookings.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setScopeMode('everyone');
                      setSelectedPersonId(null);
                    }}
                    className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                  >
                    Show all {sortedTransportBookings.length} group bookings
                  </button>
                )}
                {canEdit &&
                  (transportKindFilter !== 'all' ? (
                    <button
                      type="button"
                      onClick={() => openAddTransport(transportKindFilter)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add {TRANSPORT_KIND_META[transportKindFilter].shortLabel}
                    </button>
                  ) : (
                    TRANSPORT_KINDS.map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => openAddTransport(k)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-800 border border-slate-200 hover:border-teal-200 transition"
                      >
                        <Plus className="w-3 h-3" />
                        {TRANSPORT_KIND_META[k].shortLabel}
                      </button>
                    ))
                  ))}
              </div>
            </div>
          ) : showAllTrip ? (
            <div className="space-y-2.5">
              {otherTransport.map((booking) => (
                <TransportBookingCard
                  key={booking.id}
                  booking={booking}
                  activeCity={city}
                  cityById={cityById}
                  travelerById={travelerById}
                  focusTraveler={focusTraveler}
                  currentTravelerId={currentTravelerId}
                  showCityBadge
                  canEdit={canEdit}
                  copiedKey={copiedKey}
                  onCopyText={handleCopyText}
                  onSelectCity={onSelectCity}
                  onEdit={openEditTransport}
                  onOpenTaxiCard={setTaxiTarget}
                />
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              {cityLinkedTransport.length > 0 ? (
                cityLinkedTransport.map((booking) => (
                  <TransportBookingCard
                    key={booking.id}
                    booking={booking}
                    activeCity={city}
                    cityById={cityById}
                    travelerById={travelerById}
                    focusTraveler={focusTraveler}
                    currentTravelerId={currentTravelerId}
                    showCityBadge={false}
                    canEdit={canEdit}
                    copiedKey={copiedKey}
                    onCopyText={handleCopyText}
                    onSelectCity={onSelectCity}
                    onEdit={openEditTransport}
                    onOpenTaxiCard={setTaxiTarget}
                  />
                ))
              ) : (
                <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-4 text-center space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    {transportKindFilter !== 'all'
                      ? `No ${TRANSPORT_KIND_META[transportKindFilter].label.toLowerCase()} bookings linked to ${city.name}`
                      : isFilteringToSinglePerson && focusTraveler
                        ? `No ${city.name} transit bookings for ${focusTraveler.display_name}`
                        : `No transit bookings linked to ${city.name} yet`}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                    {transportKindFilter !== 'all' && scopeTravelerTransport.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTransportKindFilter('all')}
                        className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                      >
                        Show all {city.name} transit ({scopeTravelerTransport.length})
                      </button>
                    )}
                    {hasOtherTravelersCityTransport && (
                      <button
                        type="button"
                        onClick={() => {
                          setScopeMode('everyone');
                          setSelectedPersonId(null);
                        }}
                        className="px-3 py-1 rounded-xl text-xs font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                      >
                        Show everyone&apos;s {city.name} transit
                      </button>
                    )}
                    {canEdit && transportKindFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => openAddTransport(transportKindFilter)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add {TRANSPORT_KIND_META[transportKindFilter].shortLabel}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {otherTransport.length > 0 && (
                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowOtherTransport((v) => !v)}
                    aria-expanded={showOtherTransport}
                    className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-100/80 hover:bg-slate-100 border border-slate-200/90 text-xs font-semibold text-slate-600 hover:text-slate-900 transition"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Bus className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        {transportKindFilter !== 'all'
                          ? `Other Trip ${TRANSPORT_KIND_META[transportKindFilter].label} (${otherTransport.length})`
                          : `Other Trip Transit (${otherTransport.length})`}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 shrink-0">
                      {showOtherTransport ? 'Hide' : 'Show'}
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${showOtherTransport ? 'rotate-180' : ''}`}
                      />
                    </span>
                  </button>

                  {showOtherTransport && (
                    <div className="pl-2.5 border-l-2 border-slate-200 space-y-2.5">
                      {otherTransport.map((booking) => (
                        <TransportBookingCard
                          key={booking.id}
                          booking={booking}
                          activeCity={city}
                          cityById={cityById}
                          travelerById={travelerById}
                          focusTraveler={focusTraveler}
                          currentTravelerId={currentTravelerId}
                          showCityBadge
                          canEdit={canEdit}
                          copiedKey={copiedKey}
                          onCopyText={handleCopyText}
                          onSelectCity={onSelectCity}
                          onEdit={openEditTransport}
                          onOpenTaxiCard={setTaxiTarget}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Add / Edit Stay Modal */}
      {modalOpen && (
        <ModalShell
          onClose={() => setModalOpen(false)}
          ariaLabel={editingStay ? 'Edit Stay' : `Add Stay in ${stayModalCity.name}`}
          maxHeightClass="max-h-[85%]"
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Check-in *</label>
                <input
                  type="date"
                  required
                  value={checkIn}
                  onChange={(e) => setCheckIn(e.target.value)}
                  className="block w-full min-w-0 max-w-full appearance-none px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div className="min-w-0 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Check-out *</label>
                <input
                  type="date"
                  required
                  value={checkOut}
                  onChange={(e) => setCheckOut(e.target.value)}
                  className="block w-full min-w-0 max-w-full appearance-none px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300 bg-white"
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
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60 transition"
              >
                {saving ? 'Saving…' : 'Save Stay'}
              </button>
            </div>

            {editingStay && canEdit && (
              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteStayClick}
                  className="w-full py-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-50 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Stay
                </button>
              </div>
            )}
          </form>
        </ModalShell>
      )}

      {/* Add / Edit Flight Modal */}
      {flightModalOpen && (
        <ModalShell
          onClose={() => setFlightModalOpen(false)}
          ariaLabel={editingFlight ? 'Edit Flight and Seats' : 'Add Flight'}
          maxHeightClass="max-h-[88%]"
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
            {/* Quick Auto-Fill by Flight # + Date */}
            <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-teal-950">Flight # (1 or connecting)</label>
                  <input
                    type="text"
                    value={fNo}
                    onChange={(e) => setFNo(e.target.value)}
                    placeholder="CX873 or TG603 / TG570"
                    className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-teal-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-teal-950">Flight Date *</label>
                  <input
                    type="date"
                    required
                    value={fDate}
                    onChange={(e) => setFDate(e.target.value)}
                    className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-teal-200 bg-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-teal-900/80 leading-snug">
                  Enter 1 flight # or connecting #s (e.g. <span className="font-mono font-semibold">TG603 / TG570</span>) to auto-fill route, stops &amp; times.
                </p>
                <button
                  type="button"
                  disabled={lookingUpFlight || savingFlight}
                  onClick={handleLookupFlight}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 disabled:opacity-60 transition"
                >
                  {lookingUpFlight ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Looking up…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Auto-fill
                    </>
                  )}
                </button>
              </div>

              {lookupStatus && (
                <div
                  className={`rounded-lg px-2.5 py-2 text-[11px] leading-relaxed border space-y-1 ${
                    lookupStatus.kind === 'error'
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : lookupStatus.kind === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-white border-teal-200 text-teal-900'
                  }`}
                >
                  <p>{lookupStatus.message}</p>
                  {lookupStatus.sources && lookupStatus.sources.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {lookupStatus.sources.map((src) => (
                        <a
                          key={src.uri}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold underline hover:opacity-80"
                        >
                          <span>{src.title}</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Route *</label>
                <input
                  type="text"
                  required
                  value={fRoute}
                  onChange={(e) => setFRoute(e.target.value)}
                  placeholder="HKG → BKK → VTE"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Airline *</label>
                <input
                  type="text"
                  required
                  value={fAirline}
                  onChange={(e) => setFAirline(e.target.value)}
                  placeholder="Thai Airways"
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
                  placeholder="Mon Jan 11 · 7:55 AM"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">Arrival</label>
                <input
                  type="text"
                  value={fArrive}
                  onChange={(e) => setFArrive(e.target.value)}
                  placeholder="Mon Jan 11 · 1:05 PM"
                  className="w-full px-3 py-2 text-base sm:text-sm rounded-xl border border-slate-300"
                />
              </div>
            </div>

            {/* Connecting Stops / Legs Editor */}
            <div className="space-y-2 pt-1 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Stops &amp; Connecting Legs {fLegs.length > 0 ? `(${fLegs.length})` : ''}
                </label>
                <button
                  type="button"
                  onClick={handleAddFlightLeg}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {fLegs.length === 0 ? 'Add Stop' : 'Add Leg'}
                </button>
              </div>

              {fLegs.length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-snug">
                  Nonstop flight? Leave blank. Have a layover (like BKK)? Tap <strong>Add Stop</strong> or enter both flight #s above and tap <strong>Auto-fill</strong>.
                </p>
              ) : (
                <div className="space-y-2">
                  {fLegs.map((leg, idx) => {
                    const layoverAfter =
                      idx < fLegs.length - 1
                        ? computeLayoverBetweenLegs(leg, fLegs[idx + 1], fDate)
                        : null;
                    return (
                      <div key={`edit-leg-${idx}`} className="space-y-1.5">
                        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-600">Leg {idx + 1}</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveFlightLeg(idx)}
                              aria-label={`Remove leg ${idx + 1}`}
                              className="p-1 rounded-lg text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5">
                            <input
                              type="text"
                              value={leg.from_code}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, { from_code: e.target.value.toUpperCase() })
                              }
                              placeholder="From (HKG)"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white font-semibold uppercase"
                            />
                            <input
                              type="text"
                              value={leg.to_code}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, { to_code: e.target.value.toUpperCase() })
                              }
                              placeholder="To (BKK)"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white font-semibold uppercase"
                            />
                            <input
                              type="text"
                              value={leg.flight_no ?? ''}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, {
                                  flight_no: e.target.value.toUpperCase() || null
                                })
                              }
                              placeholder="TG603"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white font-mono uppercase"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={leg.depart_label}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, { depart_label: e.target.value })
                              }
                              placeholder="Depart (7:55 AM)"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white"
                            />
                            <input
                              type="text"
                              value={leg.arrive_label}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, { arrive_label: e.target.value })
                              }
                              placeholder="Arrive (9:50 AM)"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={leg.airline ?? ''}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, { airline: e.target.value || null })
                              }
                              placeholder="Airline (optional)"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white"
                            />
                            <input
                              type="text"
                              value={leg.depart_terminal ?? ''}
                              onChange={(e) =>
                                handleUpdateFlightLeg(idx, { depart_terminal: e.target.value || null })
                              }
                              placeholder="Terminal (e.g. T1)"
                              className="px-2 py-1.5 text-base sm:text-xs rounded-lg border border-slate-300 bg-white"
                            />
                          </div>
                        </div>

                        {layoverAfter && (
                          <div className="flex items-center justify-center">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                                layoverAfter.isTight || layoverAfter.isAirportChange
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              <Clock className="w-3 h-3 shrink-0" />
                              {layoverAfter.isAirportChange
                                ? `Airport change: ${layoverAfter.airportLabel}${layoverAfter.durationLabel ? ` · ${layoverAfter.durationLabel}` : ''}`
                                : layoverAfter.durationLabel
                                  ? `${layoverAfter.isTight ? 'Tight layover' : 'Layover'} in ${layoverAfter.airportLabel} · ${layoverAfter.durationLabel}`
                                  : `Stop in ${layoverAfter.airportLabel}`}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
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
              <button
                type="button"
                onClick={() => setFlightModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFlight}
                className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60 transition"
              >
                {savingFlight ? 'Saving…' : 'Save Flight'}
              </button>
            </div>

            {editingFlight && canEdit && (
              <div className="pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={savingFlight}
                  onClick={handleDeleteFlightClick}
                  className="w-full py-2 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-50 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Flight
                </button>
              </div>
            )}
          </form>
        </ModalShell>
      )}

      {transportModalOpen && (
        <TransportBookingModal
          activeCity={city}
          allCities={allCities}
          travelers={travelers}
          editingBooking={editingTransport}
          initialKind={transportInitialKind}
          initialCityId={showAllTrip ? null : city.id}
          canEdit={canEdit}
          onClose={() => {
            setTransportModalOpen(false);
            setEditingTransport(null);
          }}
          onSave={onSaveTransportBooking}
          onDelete={onDeleteTransportBooking}
        />
      )}

      {taxiTarget && (
        <TaxiCardModal target={taxiTarget} onClose={() => setTaxiTarget(null)} />
      )}
    </div>
  );
}
