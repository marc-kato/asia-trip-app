import type { Flight, ItineraryItem, TransitMode, TransportKind, TravelDay } from '../data/types';
import {
  getDayEntryEffectiveSortSlot,
  getTravelDayEffectiveSortSlot,
  type DayEntry
} from './itinerarySort';

const MAX_CALENDAR_TRANSIT_MODES = 2;

export function transportKindToTransitMode(kind: TransportKind): TransitMode {
  if (kind === 'boat') return 'boat';
  if (kind === 'train') return 'train';
  return 'car';
}

/**
 * Infers a default transport icon ('plane' | 'car' | 'train' | 'boat') from a plan's
 * title/notes when the user hasn't picked one manually.
 */
export function inferTransitMode(title: string, notes?: string | null): TransitMode {
  const text = `${title} ${notes ?? ''}`.toLowerCase();

  if (/\b(ferry|boat|ship|cruise|catamaran|turbojet|cotai\s*water|pier|mekong\s*boat)\b/.test(text)) {
    return 'boat';
  }
  if (/\b(train|rail|railway|metro|subway|mtr|bts|mrt|skytrain|tram|shinkansen)\b/.test(text)) {
    return 'train';
  }
  if (/\b(fly|flight|airline|airport|depart|hkg|bkk|vte|lpq|sfo|tpe)\b/.test(text)) {
    return 'plane';
  }
  return 'car';
}

/**
 * Returns the resolved transit icon for a 'transit' itinerary item
 * (explicit user selection first, falling back to smart title inference).
 */
export function resolveTransitMode(item: ItineraryItem): TransitMode | null {
  if (item.category !== 'transit') return null;
  if (
    item.transit_mode === 'plane' ||
    item.transit_mode === 'car' ||
    item.transit_mode === 'train' ||
    item.transit_mode === 'boat'
  ) {
    return item.transit_mode;
  }
  return inferTransitMode(item.title, item.notes);
}

/**
 * Returns up to 2 unique transport icons for a calendar day, ordered to match
 * the exact order shown on the All Trip day card (overnight in-flight legs first,
 * followed by the sorted unified day entries and any non-city header travel day icon).
 */
export function resolveDayTransitModes({
  inFlightFlights,
  dayEntries,
  headerTravelDay
}: {
  inFlightFlights: Flight[];
  dayEntries: DayEntry[];
  headerTravelDay: TravelDay | null;
}): TransitMode[] {
  const events: Array<{ mode: TransitMode; slot: number; order: number }> = [];
  let seq = 0;

  // Overnight/multi-day flights already airborne from a prior day come first.
  if (inFlightFlights.length > 0) {
    events.push({ mode: 'plane', slot: -1, order: seq++ });
  }

  // Unified day entries are already sorted by compareDayEntries (respecting both time & custom Reorder).
  for (const entry of dayEntries) {
    let mode: TransitMode | null = null;
    if (entry.kind === 'flight') {
      mode = 'plane';
    } else if (entry.kind === 'transport') {
      mode = transportKindToTransitMode(entry.booking.kind);
    } else if (entry.kind === 'travel_day') {
      mode = entry.travelDay.icon;
    } else {
      mode = resolveTransitMode(entry.item);
    }
    if (!mode) continue;

    events.push({
      mode,
      slot: getDayEntryEffectiveSortSlot(entry),
      order: seq++
    });
  }

  // Non-city Travel Day card header icon (only when not already included in dayEntries or represented).
  if (headerTravelDay?.icon && !events.some((e) => e.mode === headerTravelDay.icon)) {
    events.push({
      mode: headerTravelDay.icon,
      slot: getTravelDayEffectiveSortSlot(headerTravelDay),
      order: seq++
    });
  }

  events.sort((a, b) => a.slot - b.slot || a.order - b.order);

  const modes: TransitMode[] = [];
  for (const ev of events) {
    if (!modes.includes(ev.mode)) {
      modes.push(ev.mode);
      if (modes.length >= MAX_CALENDAR_TRANSIT_MODES) break;
    }
  }
  return modes;
}
