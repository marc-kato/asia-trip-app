import type { City, TransportBooking, TransportKind } from '../data/types';
import { tryParseTimeSlot } from './itinerarySort';

export interface TransportKindMeta {
  kind: TransportKind;
  label: string;
  shortLabel: string;
  searchKeywords: string;
  badgeClass: string;
  iconClass: string;
  titleLabel: string;
  titlePlaceholder: string;
  providerLabel: string;
  providerPlaceholder: string;
  referenceLabel: string;
  referencePlaceholder: string;
  startDateLabel: string;
  endDateLabel: string;
  startTimeLabel: string;
  startTimePlaceholder: string;
  endTimeLabel: string;
  endTimePlaceholder: string;
  originSearchLabel: string;
  originPlaceholder: string;
  destinationLabel: string;
  destinationPlaceholder: string;
  seatOrVehicleLabel: string;
  seatOrVehiclePlaceholder: string;
  travelersLabel: string;
}

export const TRANSPORT_KINDS: TransportKind[] = ['bus', 'boat', 'car_rental', 'train'];

export const TRANSPORT_KIND_META: Record<TransportKind, TransportKindMeta> = {
  bus: {
    kind: 'bus',
    label: 'Bus',
    shortLabel: 'Bus',
    searchKeywords: 'bus shuttle coach transfer transit',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    iconClass: 'text-indigo-700',
    titleLabel: 'Route / Bus Name *',
    titlePlaceholder: 'e.g. HZMB Shuttle Bus (Macau → Hong Kong)',
    providerLabel: 'Bus Company / Operator',
    providerPlaceholder: 'e.g. HZMB Golden Bus, Citybus',
    referenceLabel: 'Route / Confirmation #',
    referencePlaceholder: 'e.g. Route A21 or booking ref',
    startDateLabel: 'Departure Date *',
    endDateLabel: 'Arrival Date (if overnight)',
    startTimeLabel: 'Departure Time',
    startTimePlaceholder: 'e.g. 10:00 AM',
    endTimeLabel: 'Arrival Time',
    endTimePlaceholder: 'e.g. 10:45 AM',
    originSearchLabel: 'Boarding Stop / Bus Station',
    originPlaceholder: 'Search bus terminal or boarding stop…',
    destinationLabel: 'Drop-off Stop / Station',
    destinationPlaceholder: 'e.g. HZMB Hong Kong Port',
    seatOrVehicleLabel: 'Seats / Bay / Coach',
    seatOrVehiclePlaceholder: 'e.g. Bay 4 · Seats 10A–10D',
    travelersLabel: 'Who is riding?'
  },
  boat: {
    kind: 'boat',
    label: 'Boat / Ferry',
    shortLabel: 'Boat',
    searchKeywords: 'boat ferry ship catamaran pier cruise waterjet',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    iconClass: 'text-sky-700',
    titleLabel: 'Ferry / Boat Route *',
    titlePlaceholder: 'e.g. Hong Kong → Macau Ferry',
    providerLabel: 'Ferry / Boat Operator',
    providerPlaceholder: 'e.g. Cotai Water Jet, TurboJET, Mekong Charter',
    referenceLabel: 'Voyage / Confirmation #',
    referencePlaceholder: 'e.g. CWJ-1042',
    startDateLabel: 'Departure Date *',
    endDateLabel: 'Return / End Date (optional)',
    startTimeLabel: 'Departure Time',
    startTimePlaceholder: 'e.g. 8:30 AM',
    endTimeLabel: 'Arrival Time',
    endTimePlaceholder: 'e.g. 9:30 AM',
    originSearchLabel: 'Departure Pier / Ferry Terminal',
    originPlaceholder: 'Search ferry terminal or pier…',
    destinationLabel: 'Arrival Pier / Terminal',
    destinationPlaceholder: 'e.g. Taipa Ferry Terminal, Macau',
    seatOrVehicleLabel: 'Class / Deck / Seats',
    seatOrVehiclePlaceholder: 'e.g. Super Class · Upper Deck',
    travelersLabel: 'Who is on this boat?'
  },
  car_rental: {
    kind: 'car_rental',
    label: 'Car Rental',
    shortLabel: 'Car Rental',
    searchKeywords: 'car rental suv van vehicle driver pickup dropoff avis hertz',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    iconClass: 'text-amber-700',
    titleLabel: 'Rental Label *',
    titlePlaceholder: 'e.g. Group SUV Rental or Airport Van',
    providerLabel: 'Rental Agency / Driver',
    providerPlaceholder: 'e.g. Avis, Hertz, Sixt, Local Van Charter',
    referenceLabel: 'Confirmation #',
    referencePlaceholder: 'e.g. AVS-849201',
    startDateLabel: 'Pickup Date *',
    endDateLabel: 'Drop-off Date',
    startTimeLabel: 'Pickup Time',
    startTimePlaceholder: 'e.g. 9:00 AM',
    endTimeLabel: 'Drop-off Time',
    endTimePlaceholder: 'e.g. 6:00 PM',
    originSearchLabel: 'Pickup Location / Rental Desk',
    originPlaceholder: 'Search airport desk, rental branch, or hotel…',
    destinationLabel: 'Drop-off Location',
    destinationPlaceholder: 'Same as pickup, or drop-off address',
    seatOrVehicleLabel: 'Vehicle Model / Class',
    seatOrVehiclePlaceholder: 'e.g. Toyota Fortuner SUV · Automatic',
    travelersLabel: 'Drivers & Passengers'
  },
  train: {
    kind: 'train',
    label: 'Train',
    shortLabel: 'Train',
    searchKeywords: 'train rail railway station express bullet high-speed lcr',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    iconClass: 'text-emerald-700',
    titleLabel: 'Train Route *',
    titlePlaceholder: 'e.g. Vientiane → Luang Prabang',
    providerLabel: 'Rail Operator',
    providerPlaceholder: 'e.g. Laos–China Railway (LCR)',
    referenceLabel: 'Train # / Confirmation',
    referencePlaceholder: 'e.g. C82 or booking ref',
    startDateLabel: 'Departure Date *',
    endDateLabel: 'Arrival Date (if overnight)',
    startTimeLabel: 'Departure Time',
    startTimePlaceholder: 'e.g. 12:00 PM',
    endTimeLabel: 'Arrival Time',
    endTimePlaceholder: 'e.g. 2:00 PM',
    originSearchLabel: 'Departure Station',
    originPlaceholder: 'Search railway station…',
    destinationLabel: 'Arrival Station',
    destinationPlaceholder: 'e.g. Luang Prabang Railway Station',
    seatOrVehicleLabel: 'Car / Class / Seats',
    seatOrVehiclePlaceholder: 'e.g. First Class · Car 4 · Seats 6A–6D',
    travelersLabel: 'Who is riding?'
  }
};

const UNTIMED_TRANSPORT_SLOT = 7500;

export function compareTransportBookings(a: TransportBooking, b: TransportBooking): number {
  const dateCmp = a.start_date.localeCompare(b.start_date);
  if (dateCmp !== 0) return dateCmp;

  const slotA = tryParseTimeSlot(a.start_time_label) ?? UNTIMED_TRANSPORT_SLOT;
  const slotB = tryParseTimeSlot(b.start_time_label) ?? UNTIMED_TRANSPORT_SLOT;
  if (slotA !== slotB) return slotA - slotB;

  return (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id;
}

/**
 * An empty traveler_ids array means the transport booking applies to the whole group.
 */
export function bookingAppliesToTraveler(booking: TransportBooking, travelerId: number): boolean {
  const ids = booking.traveler_ids ?? [];
  return ids.length === 0 || ids.includes(travelerId);
}

/**
 * Matches a booking to a specific city either by explicit city_id or by mentioning the city name
 * in its title/origin/destination (helpful for cross-city ferries, buses, and trains).
 */
export function bookingMatchesCity(booking: TransportBooking, city: City): boolean {
  if (booking.city_id === city.id) return true;
  const cityLower = city.name.trim().toLowerCase();
  if (!cityLower) return false;
  const haystack = `${booking.title} ${booking.origin_label ?? ''} ${booking.destination_label ?? ''}`.toLowerCase();
  return haystack.includes(cityLower);
}

/**
 * Calculates calendar-day span between start_date and end_date (e.g. Jan 19 → Jan 20 = 2 days for rentals,
 * or 1 day if same day). Returns null if end_date is missing or before start_date.
 */
export function getBookingSpanDays(startIso: string, endIso: string | null | undefined): number | null {
  if (!endIso || !/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) {
    return null;
  }
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (endMs < startMs) return null;
  const diffDays = Math.round((endMs - startMs) / 86400000);
  return Math.max(1, diffDays);
}
