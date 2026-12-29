import type { Flight, ItineraryItem, TransportBooking, TravelDay } from '../data/types';

/**
 * Any sort_order >= CUSTOM_SORT_BASE represents an explicit user-positioned slot
 * on a tenths-of-a-minute scale (0..14400+).
 * Any sort_order < CUSTOM_SORT_BASE (e.g., 0 for auto or legacy seed 1, 2, 3, 10)
 * automatically sorts chronologically by parsing the item's time label.
 */
export const CUSTOM_SORT_BASE = 100000;
export const UNTIMED_FLIGHT_SLOT = 7500; // 12:30 PM fallback when a flight depart_label has no parseable time
export const UNTIMED_TRANSPORT_SLOT = 7500; // 12:30 PM fallback when a transport booking start_time_label has no parseable time

export type DayEntry =
  | { kind: 'flight'; id: number; flight: Flight }
  | { kind: 'transport'; id: number; booking: TransportBooking }
  | { kind: 'travel_day'; id: number; travelDay: TravelDay }
  | { kind: 'plan'; id: number; item: ItineraryItem };

export interface DayEntrySortUpdate {
  kind: DayEntry['kind'];
  id: number;
  sort_order: number;
}

/**
 * Parses a human time label into tenths of a minute from midnight (0..14390),
 * or returns `null` if the label is empty, flexible/TBD, or contains no recognizable time.
 */
export function tryParseTimeSlot(timeLabel: string | null | undefined): number | null {
  const raw = (timeLabel ?? '').trim().toLowerCase();
  if (!raw) return null;

  if (/\ball\s*day\b/.test(raw)) return 0;

  // 1. Explicit 12-hour clock time (e.g. "8:00 AM", "8am", "4:30 pm", "5pm - 7pm")
  const match12 = raw.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (match12) {
    let hours = Number(match12[1]);
    const mins = match12[2] ? Number(match12[2]) : 0;
    const isPm = match12[3].toLowerCase().startsWith('p');
    if (isPm && hours < 12) hours += 12;
    if (!isPm && hours === 12) hours = 0;
    return (hours * 60 + mins) * 10;
  }

  // 2. Explicit 24-hour clock time (e.g. "08:00", "14:30", "19:00")
  const match24 = raw.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (match24) {
    const hours = Number(match24[1]);
    const mins = Number(match24[2]);
    return (hours * 60 + mins) * 10;
  }

  // 3. Fuzzy time-of-day keywords
  if (/\b(early\s*morning|sunrise|dawn)\b/.test(raw)) return 4200; // 7:00 AM
  if (/\b(late\s*morning|brunch)\b/.test(raw)) return 6300; // 10:30 AM
  if (/\b(morning|breakfast|am)\b/.test(raw)) return 5400; // 9:00 AM
  if (/\b(noon|midday|lunch)\b/.test(raw)) return 7200; // 12:00 PM
  if (/\b(daytime|day)\b/.test(raw)) return 7500; // 12:30 PM
  if (/\b(late\s*afternoon|sunset|dusk)\b/.test(raw)) return 10200; // 5:00 PM
  if (/\b(afternoon|pm)\b/.test(raw)) return 8400; // 2:00 PM
  if (/\b(evening|dinner)\b/.test(raw)) return 11400; // 7:00 PM
  if (/\b(late\s*night|midnight)\b/.test(raw)) return 13200; // 10:00 PM
  if (/\b(night|drinks|bars)\b/.test(raw)) return 12600; // 9:00 PM

  return null;
}

/**
 * Extracts a short human-readable departure time snippet (e.g. "5:15 PM") from a flight's depart_label.
 */
export function extractShortTimeLabel(label: string | null | undefined): string | null {
  const raw = (label ?? '').trim();
  if (!raw) return null;

  const match12 = raw.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (match12) {
    const mins = match12[2] ? `:${match12[2]}` : '';
    const ampm = match12[3].replace(/\./g, '').toUpperCase();
    return `${match12[1]}${mins} ${ampm}`;
  }

  const match24 = raw.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (match24) {
    return `${match24[1]}:${match24[2]}`;
  }

  return null;
}

/**
 * Parses a human time label ("8:00 AM", "4:30 PM", "14:00", "Morning", "Afternoon",
 * "Daytime", "Sunset", "All Day", "Flexible", etc.) into tenths of a minute from midnight
 * (0 to 14400) so exact times and fuzzy times interleave naturally.
 *
 * Examples:
 * - "All Day"     -> 0     (top of day)
 * - "8:00 AM"     -> 4800  (8:00 AM)
 * - "Morning"     -> 5400  (9:00 AM — naturally sits between 8:00 AM and 10:00 AM)
 * - "10:00 AM"    -> 6000  (10:00 AM)
 * - "Daytime"     -> 7500  (12:30 PM)
 * - "Afternoon"   -> 8400  (2:00 PM)
 * - "4:30 PM"     -> 9900  (4:30 PM)
 * - "Evening"     -> 11400 (7:00 PM)
 * - "Night"       -> 12600 (9:00 PM)
 * - "Flexible"/"" -> 14400 (bottom of day)
 */
export function parseTimeSlot(timeLabel: string | null | undefined): number {
  const raw = (timeLabel ?? '').trim().toLowerCase();
  if (!raw) return 14400;

  const parsed = tryParseTimeSlot(raw);
  if (parsed !== null) return parsed;

  if (/\b(flexible|tbd|anytime)\b/.test(raw)) return 14400;

  return 14000;
}

export function getEffectiveSortSlot(item: ItineraryItem): number {
  if (item.sort_order >= CUSTOM_SORT_BASE) {
    return item.sort_order - CUSTOM_SORT_BASE;
  }
  return parseTimeSlot(item.time_label);
}

export function isCustomSorted(item: ItineraryItem): boolean {
  return item.sort_order >= CUSTOM_SORT_BASE;
}

export function getFlightEffectiveSortSlot(flight: Flight): number {
  if ((flight.sort_order ?? 0) >= CUSTOM_SORT_BASE) {
    return flight.sort_order - CUSTOM_SORT_BASE;
  }
  return tryParseTimeSlot(flight.depart_label) ?? UNTIMED_FLIGHT_SLOT;
}

export function isFlightCustomSorted(flight: Flight): boolean {
  return (flight.sort_order ?? 0) >= CUSTOM_SORT_BASE;
}

export function compareFlights(a: Flight, b: Flight): number {
  const dateCmp = a.flight_date.localeCompare(b.flight_date);
  if (dateCmp !== 0) return dateCmp;

  const slotCmp = getFlightEffectiveSortSlot(a) - getFlightEffectiveSortSlot(b);
  if (slotCmp !== 0) return slotCmp;

  return (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id;
}

export function getTravelDayEffectiveSortSlot(day: TravelDay): number {
  const sortOrder = day.sort_order ?? 0;
  if (sortOrder >= CUSTOM_SORT_BASE) {
    return sortOrder - CUSTOM_SORT_BASE;
  }
  return parseTimeSlot(day.time_label);
}

export function isTravelDayCustomSorted(day: TravelDay): boolean {
  return (day.sort_order ?? 0) >= CUSTOM_SORT_BASE;
}

export function getTransportEffectiveSortSlot(booking: TransportBooking): number {
  const sortOrder = booking.sort_order ?? 0;
  if (sortOrder >= CUSTOM_SORT_BASE) {
    return sortOrder - CUSTOM_SORT_BASE;
  }
  return tryParseTimeSlot(booking.start_time_label) ?? UNTIMED_TRANSPORT_SLOT;
}

export function getDayEntryEffectiveSortSlot(entry: DayEntry): number {
  if (entry.kind === 'flight') return getFlightEffectiveSortSlot(entry.flight);
  if (entry.kind === 'transport') return getTransportEffectiveSortSlot(entry.booking);
  if (entry.kind === 'travel_day') return getTravelDayEffectiveSortSlot(entry.travelDay);
  return getEffectiveSortSlot(entry.item);
}

export function getDayEntrySortOrder(entry: DayEntry): number {
  if (entry.kind === 'flight') return entry.flight.sort_order ?? 0;
  if (entry.kind === 'transport') return entry.booking.sort_order ?? 0;
  if (entry.kind === 'travel_day') return entry.travelDay.sort_order ?? 0;
  return entry.item.sort_order ?? 0;
}

export function isDayEntryCustomSorted(entry: DayEntry): boolean {
  return getDayEntrySortOrder(entry) >= CUSTOM_SORT_BASE;
}

const DAY_ENTRY_KIND_ORDER: Record<DayEntry['kind'], number> = {
  flight: 0,
  transport: 1,
  travel_day: 2,
  plan: 3
};

export function compareDayEntries(a: DayEntry, b: DayEntry): number {
  const slotCmp = getDayEntryEffectiveSortSlot(a) - getDayEntryEffectiveSortSlot(b);
  if (slotCmp !== 0) return slotCmp;

  const kindCmp = DAY_ENTRY_KIND_ORDER[a.kind] - DAY_ENTRY_KIND_ORDER[b.kind];
  if (kindCmp !== 0) return kindCmp;

  return getDayEntrySortOrder(a) - getDayEntrySortOrder(b) || a.id - b.id;
}

export function compareItineraryItems(a: ItineraryItem, b: ItineraryItem): number {
  if (a.item_date === null && b.item_date === null) {
    return getEffectiveSortSlot(a) - getEffectiveSortSlot(b) || a.sort_order - b.sort_order || a.id - b.id;
  }
  if (a.item_date === null) return 1;
  if (b.item_date === null) return -1;

  const dateCmp = a.item_date.localeCompare(b.item_date);
  if (dateCmp !== 0) return dateCmp;

  const slotCmp = getEffectiveSortSlot(a) - getEffectiveSortSlot(b);
  if (slotCmp !== 0) return slotCmp;

  return a.sort_order - b.sort_order || a.id - b.id;
}

function computeReorderedSlots<T>(
  entries: T[],
  fromIndex: number,
  toIndex: number,
  getSlot: (entry: T) => number,
  getSortOrder: (entry: T) => number
): Array<{ entry: T; sort_order: number }> {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= entries.length ||
    toIndex >= entries.length
  ) {
    return [];
  }

  const reordered = [...entries];
  const [moved] = reordered.splice(fromIndex, 1);
  reordered.splice(toIndex, 0, moved);

  const slots = reordered.map(getSlot);
  const prev = toIndex > 0 ? slots[toIndex - 1] : null;
  const next = toIndex < reordered.length - 1 ? slots[toIndex + 1] : null;

  // Fast single-row path when there is strictly open space between neighbors
  if (prev === null && next !== null && next >= 1) {
    const newSlot = Math.max(0, next - 10);
    if (newSlot < next) {
      return [{ entry: moved, sort_order: CUSTOM_SORT_BASE + newSlot }];
    }
  } else if (next === null && prev !== null) {
    return [{ entry: moved, sort_order: CUSTOM_SORT_BASE + prev + 10 }];
  } else if (prev !== null && next !== null && next - prev >= 2) {
    let newSlot: number;
    if (toIndex < fromIndex) {
      // Moved UP: tuck snugly just before `next` so earlier times stay free
      newSlot = next - prev > 20 ? next - 10 : Math.floor((prev + next) / 2);
    } else {
      // Moved DOWN: tuck snugly just after `prev` so later times stay free
      newSlot = next - prev > 20 ? prev + 10 : Math.floor((prev + next) / 2);
    }
    return [{ entry: moved, sort_order: CUSTOM_SORT_BASE + newSlot }];
  }

  // Fallback when neighbors have equal or adjacent slots (e.g., 3 "Afternoon" items):
  // re-space monotonically in the new order with +10 spacing.
  const finalSlots: number[] = [];
  for (let i = 0; i < reordered.length; i++) {
    const base =
      i === toIndex
        ? i > 0
          ? finalSlots[i - 1] + 10
          : Math.max(0, (slots[1] ?? 0) - 10)
        : slots[i];
    finalSlots.push(i === 0 ? Math.max(0, base) : Math.max(base, finalSlots[i - 1] + 10));
  }

  const updates: Array<{ entry: T; sort_order: number }> = [];
  for (let i = 0; i < reordered.length; i++) {
    const targetSort = CUSTOM_SORT_BASE + finalSlots[i];
    if (getSortOrder(reordered[i]) !== targetSort) {
      updates.push({ entry: reordered[i], sort_order: targetSort });
    }
  }
  return updates;
}

/**
 * Given a day's currently displayed (already sorted) items, moves the item at
 * `fromIndex` to `toIndex` and returns the minimal `{ id, sort_order }` updates
 * needed so the new order persists cleanly while staying anchored to clock-time slots.
 */
export function computeReorderedDayUpdates(
  dayItems: ItineraryItem[],
  fromIndex: number,
  toIndex: number
): Array<{ id: number; sort_order: number }> {
  return computeReorderedSlots(
    dayItems,
    fromIndex,
    toIndex,
    getEffectiveSortSlot,
    (it) => it.sort_order
  ).map(({ entry, sort_order }) => ({ id: entry.id, sort_order }));
}

/**
 * Given a day's unified (already sorted) All Trip entries (flights, travel day highlight,
 * and itinerary plans), moves the entry at `fromIndex` to `toIndex` and returns the minimal
 * cross-table `{ kind, id, sort_order }` updates needed to persist the new order.
 */
export function computeReorderedDayEntryUpdates(
  entries: DayEntry[],
  fromIndex: number,
  toIndex: number
): DayEntrySortUpdate[] {
  return computeReorderedSlots(
    entries,
    fromIndex,
    toIndex,
    getDayEntryEffectiveSortSlot,
    getDayEntrySortOrder
  ).map(({ entry, sort_order }) => ({
    kind: entry.kind,
    id: entry.id,
    sort_order
  }));
}
