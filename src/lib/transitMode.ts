import type { ItineraryItem, TransitMode } from '../data/types';

/**
 * Infers a default transport icon ('plane' | 'car' | 'boat') from a plan's
 * title/notes when the user hasn't picked one manually.
 */
export function inferTransitMode(title: string, notes?: string | null): TransitMode {
  const text = `${title} ${notes ?? ''}`.toLowerCase();

  if (/\b(ferry|boat|ship|cruise|catamaran|turbojet|cotai\s*water|pier|mekong\s*boat)\b/.test(text)) {
    return 'boat';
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
  if (item.transit_mode === 'plane' || item.transit_mode === 'car' || item.transit_mode === 'boat') {
    return item.transit_mode;
  }
  return inferTransitMode(item.title, item.notes);
}
