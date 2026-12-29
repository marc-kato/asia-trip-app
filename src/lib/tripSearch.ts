import type { TripData } from '../data/fallbackSeed';
import type {
  DocItem,
  Flight,
  ItineraryItem,
  Stay,
  TransportBooking,
  TravelDay
} from '../data/types';
import { getItemLocations } from './itineraryLocations';
import { TRANSPORT_KIND_META } from './transportBookings';

export type SearchResultKind = 'plan' | 'stay' | 'flight' | 'transport' | 'doc' | 'travel_day';

export interface TripSearchResult {
  key: string;
  kind: SearchResultKind;
  title: string;
  subtitle: string;
  badge?: string;
  cityId?: number | null;
  cityName?: string | null;
  score: number;
  plan?: ItineraryItem;
  stay?: Stay;
  flight?: Flight;
  transport?: TransportBooking;
  doc?: DocItem;
  travelDay?: TravelDay;
}

function formatShortIso(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

function tokenize(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

function scoreFields(
  tokens: string[],
  primary: string,
  secondary: string,
  extra: string
): number | null {
  const p = primary.toLowerCase();
  const s = secondary.toLowerCase();
  const e = extra.toLowerCase();
  const combined = `${p} ${s} ${e}`;

  for (const token of tokens) {
    if (!combined.includes(token)) return null;
  }

  const fullQuery = tokens.join(' ');
  let score = 0;

  if (p === fullQuery) score += 120;
  else if (p.startsWith(fullQuery)) score += 90;
  else if (p.includes(fullQuery)) score += 70;

  for (const token of tokens) {
    if (p.startsWith(token)) score += 25;
    else if (p.includes(token)) score += 18;
    else if (s.includes(token)) score += 10;
    else if (e.includes(token)) score += 4;
  }

  return score;
}

/**
 * Instant, 100% offline search across plans (including multi-stop locations),
 * stays, flights, docs/visas/tickets/shopping, and custom travel days.
 */
export function searchTripData(
  tripData: TripData,
  query: string,
  options?: {
    kind?: 'all' | SearchResultKind;
    limit?: number;
  }
): TripSearchResult[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];

  const kindFilter = options?.kind ?? 'all';
  const limit = options?.limit ?? 40;

  const cityById = new Map(tripData.cities.map((c) => [c.id, c]));
  const travelerById = new Map(tripData.travelers.map((t) => [t.id, t]));
  const results: TripSearchResult[] = [];

  // 1. Itinerary Plans & Locations
  if (kindFilter === 'all' || kindFilter === 'plan') {
    for (const item of tripData.itineraryItems) {
      const city = item.city_id !== null ? cityById.get(item.city_id) ?? null : null;
      const locs = getItemLocations(item);
      const locText = locs.map((l) => [l.name, l.note, l.hours_note].filter(Boolean).join(' ')).join(' ');
      const dateStr = formatShortIso(item.item_date);
      const secondary = [locText, city?.name, city?.country, dateStr, item.time_label]
        .filter(Boolean)
        .join(' ');
      const extra = [item.notes, item.category, item.status, item.item_date].filter(Boolean).join(' ');

      const score = scoreFields(tokens, item.title, secondary, extra);
      if (score === null) continue;

      const subtitleParts: string[] = [];
      if (dateStr) subtitleParts.push(dateStr);
      else subtitleParts.push('Anytime');
      if (item.time_label) subtitleParts.push(item.time_label);
      if (locs.length === 1 && locs[0].name.toLowerCase() !== item.title.toLowerCase()) {
        subtitleParts.push(locs[0].name);
      } else if (locs.length > 1) {
        subtitleParts.push(`${locs.length} locations`);
      }

      results.push({
        key: `plan-${item.id}`,
        kind: 'plan',
        title: item.title,
        subtitle: subtitleParts.join(' · '),
        badge: city?.name ?? 'Trip-wide',
        cityId: item.city_id,
        cityName: city?.name ?? null,
        score,
        plan: item
      });
    }
  }

  // 2. Stays (Hotels & Airbnbs)
  if (kindFilter === 'all' || kindFilter === 'stay') {
    for (const stay of tripData.stays) {
      const city = cityById.get(stay.city_id) ?? null;
      const guests = stay.traveler_ids
        .map((id) => travelerById.get(id)?.display_name)
        .filter(Boolean) as string[];
      const secondary = [stay.address, city?.name, city?.country, guests.join(' ')]
        .filter(Boolean)
        .join(' ');
      const extra = [stay.notes, stay.check_in, stay.check_out, 'hotel stay airbnb']
        .filter(Boolean)
        .join(' ');

      const score = scoreFields(tokens, stay.name, secondary, extra);
      if (score === null) continue;

      const checkInStr = formatShortIso(stay.check_in);
      const checkOutStr = formatShortIso(stay.check_out);
      const subtitleParts: string[] = [];
      if (checkInStr && checkOutStr) subtitleParts.push(`${checkInStr} → ${checkOutStr}`);
      if (guests.length > 0) subtitleParts.push(guests.join(', '));

      results.push({
        key: `stay-${stay.id}`,
        kind: 'stay',
        title: stay.name,
        subtitle: subtitleParts.join(' · ') || stay.address || 'Stay',
        badge: city?.name ?? 'Stay',
        cityId: stay.city_id,
        cityName: city?.name ?? null,
        score,
        stay
      });
    }
  }

  // 3. Flights
  if (kindFilter === 'all' || kindFilter === 'flight') {
    for (const flight of tripData.flights) {
      const primary = [flight.route, flight.airline, flight.flight_no].filter(Boolean).join(' · ');
      const legsText = (flight.legs ?? [])
        .map((l) => [l.flight_no, l.airline, l.from_code, l.to_code, l.depart_terminal, l.arrive_terminal].filter(Boolean).join(' '))
        .join(' ');
      const seatsText = flight.seats.map((s) => `${s.name} ${s.seat}`).join(' ');
      const secondary = [flight.depart_label, flight.arrive_label, legsText, seatsText].filter(Boolean).join(' ');
      const extra = [flight.baggage_note, flight.notes, flight.flight_date, 'flight']
        .filter(Boolean)
        .join(' ');

      const score = scoreFields(tokens, primary, secondary, extra);
      if (score === null) continue;

      results.push({
        key: `flight-${flight.id}`,
        kind: 'flight',
        title: `${flight.route}${flight.flight_no ? ` (${flight.flight_no})` : ''}`,
        subtitle: `${flight.airline} · ${flight.depart_label}`,
        badge: 'Flight',
        score,
        flight
      });
    }
  }

  // 3b. Ground & Water Transport (Bus, Boat / Ferry, Car Rental, Train)
  if (kindFilter === 'all' || kindFilter === 'transport') {
    for (const tb of tripData.transportBookings ?? []) {
      const meta = TRANSPORT_KIND_META[tb.kind];
      const city = tb.city_id !== null ? cityById.get(tb.city_id) ?? null : null;
      const riders = (tb.traveler_ids ?? [])
        .map((id) => travelerById.get(id)?.display_name)
        .filter(Boolean) as string[];
      const dateStr = formatShortIso(tb.start_date);
      const primary = [tb.title, tb.provider, tb.reference_no].filter(Boolean).join(' · ');
      const secondary = [
        meta.label,
        tb.origin_label,
        tb.destination_label,
        tb.seat_or_vehicle,
        city?.name,
        city?.country,
        dateStr,
        riders.join(' ')
      ]
        .filter(Boolean)
        .join(' ');
      const extra = [tb.notes, tb.start_date, tb.end_date, meta.searchKeywords]
        .filter(Boolean)
        .join(' ');

      const score = scoreFields(tokens, primary, secondary, extra);
      if (score === null) continue;

      const subtitleParts: string[] = [];
      if (tb.provider) subtitleParts.push(tb.provider);
      if (dateStr) {
        subtitleParts.push(
          tb.start_time_label ? `${dateStr} · ${tb.start_time_label}` : dateStr
        );
      }
      if (tb.origin_label && tb.destination_label) {
        subtitleParts.push(`${tb.origin_label} → ${tb.destination_label}`);
      } else if (tb.origin_label) {
        subtitleParts.push(tb.origin_label);
      }

      results.push({
        key: `transport-${tb.id}`,
        kind: 'transport',
        title: tb.reference_no ? `${tb.title} (${tb.reference_no})` : tb.title,
        subtitle: subtitleParts.join(' · ') || meta.label,
        badge: meta.shortLabel,
        cityId: tb.city_id,
        cityName: city?.name ?? null,
        score,
        transport: tb
      });
    }
  }

  // 4. Docs, Visas, Tickets & Shopping
  if (kindFilter === 'all' || kindFilter === 'doc') {
    for (const doc of tripData.docs) {
      const ownerName = doc.created_by ? travelerById.get(doc.created_by)?.display_name : null;
      const kindLabel =
        doc.kind === 'visa'
          ? 'Visa'
          : doc.kind === 'ticket'
            ? 'Ticket'
            : doc.kind === 'shopping'
              ? 'Shopping'
              : 'Note';
      const secondary = [kindLabel, ownerName, formatShortIso(doc.due_date)].filter(Boolean).join(' ');
      const extra = [doc.notes, doc.due_date, doc.remind_date].filter(Boolean).join(' ');

      const score = scoreFields(tokens, doc.title, secondary, extra);
      if (score === null) continue;

      const subtitleParts: string[] = [];
      if (doc.kind === 'shopping' && ownerName) {
        subtitleParts.push(`${ownerName}'s list`);
      } else if (doc.due_date) {
        subtitleParts.push(formatShortIso(doc.due_date) ?? doc.due_date);
      }
      if (doc.notes) subtitleParts.push(doc.notes);

      results.push({
        key: `doc-${doc.id}`,
        kind: 'doc',
        title: doc.title,
        subtitle: subtitleParts.join(' · ') || kindLabel,
        badge: kindLabel,
        score,
        doc
      });
    }
  }

  // 5. Custom Travel Days
  if (kindFilter === 'all' || kindFilter === 'travel_day') {
    for (const td of tripData.travelDays ?? []) {
      const dateStr = formatShortIso(td.day_date);
      const secondary = [dateStr, td.time_label, td.icon].filter(Boolean).join(' ');
      const extra = [td.notes, td.day_date, 'travel day'].filter(Boolean).join(' ');

      const score = scoreFields(tokens, td.title, secondary, extra);
      if (score === null) continue;

      results.push({
        key: `travel-day-${td.id}`,
        kind: 'travel_day',
        title: td.title,
        subtitle: [dateStr, td.time_label].filter(Boolean).join(' · '),
        badge: 'Travel Day',
        score,
        travelDay: td
      });
    }
  }

  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return results.slice(0, limit);
}
