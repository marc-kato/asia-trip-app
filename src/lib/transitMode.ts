import type { Flight, ItineraryItem, TransitMode } from '../data/types';
import { getEffectiveSortSlot, isCustomSorted, tryParseTimeSlot } from './itinerarySort';

const UNTIMED_PLAN_SLOT = 7200; // 12:00 PM — sits before afternoon/evening/late-night flights and after morning flights
const UNTIMED_FLIGHT_SLOT = 7500; // 12:30 PM — fallback if a flight depart_label has no parseable time
const MAX_CALENDAR_TRANSIT_MODES = 2;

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
 * Returns up to 2 unique transport icons for a calendar day, ordered chronologically
 * across overnight in-flight legs, transit plans, departing flights, and custom travel day icons.
 */
export function resolveDayTransitModes({
  dayFlights,
  inFlightFlights,
  dayPlans,
  travelDayIcon
}: {
  dayFlights: Flight[];
  inFlightFlights: Flight[];
  dayPlans: ItineraryItem[];
  travelDayIcon: TransitMode | null;
}): TransitMode[] {
  const events: Array<{ mode: TransitMode; slot: number; order: number }> = [];
  let seq = 0;

  // Overnight/multi-day flights already airborne from a prior day come first.
  if (inFlightFlights.length > 0) {
    events.push({ mode: 'plane', slot: -1, order: seq++ });
  }

  // Transit itinerary plans (dayPlans is already sorted chronologically).
  let prevTransitPlanSlot = 0;
  for (const plan of dayPlans) {
    const mode = resolveTransitMode(plan);
    if (!mode) continue;

    let slot: number;
    if (isCustomSorted(plan)) {
      slot = getEffectiveSortSlot(plan);
    } else {
      const parsed = tryParseTimeSlot(plan.time_label);
      slot = parsed === null ? Math.max(UNTIMED_PLAN_SLOT, prevTransitPlanSlot + 1) : parsed;
    }

    prevTransitPlanSlot = slot;
    events.push({ mode, slot, order: seq++ });
  }

  // Flights departing on this day, ordered by their parsed departure time.
  for (const flight of dayFlights) {
    const parsed = tryParseTimeSlot(flight.depart_label);
    const slot = parsed === null ? UNTIMED_FLIGHT_SLOT : parsed;
    events.push({ mode: 'plane', slot, order: seq++ });
  }

  // Custom Travel Day card icon (only if that mode isn't already represented by a flight or plan,
  // so a default 'plane' icon on a travel day card doesn't override a flight's actual departure time).
  if (travelDayIcon && !events.some((e) => e.mode === travelDayIcon)) {
    events.push({ mode: travelDayIcon, slot: UNTIMED_PLAN_SLOT, order: seq++ });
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
