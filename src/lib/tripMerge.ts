import type { TripData } from '../data/fallbackSeed';

function mergeCollectionByKey<T>(
  base: T[],
  mutated: T[],
  current: T[],
  getKey: (item: T) => number
): T[] {
  if (mutated === base) return current;
  if (current === base) return mutated;

  const baseByKey = new Map<number, T>();
  for (const item of base) {
    baseByKey.set(getKey(item), item);
  }

  const mutatedByKey = new Map<number, T>();
  for (const item of mutated) {
    mutatedByKey.set(getKey(item), item);
  }

  const removedKeys = new Set<number>();
  for (const key of baseByKey.keys()) {
    if (!mutatedByKey.has(key)) {
      removedKeys.add(key);
    }
  }

  const updatedByKey = new Map<number, T>();
  const addedItems: T[] = [];
  for (const item of mutated) {
    const key = getKey(item);
    const prev = baseByKey.get(key);
    if (prev === undefined) {
      addedItems.push(item);
    } else if (prev !== item) {
      updatedByKey.set(key, item);
    }
  }

  const merged: T[] = [];
  const seenKeys = new Set<number>();
  for (const item of current) {
    const key = getKey(item);
    if (removedKeys.has(key)) continue;
    const replacement = updatedByKey.get(key);
    merged.push(replacement ?? item);
    seenKeys.add(key);
  }

  for (const item of addedItems) {
    const key = getKey(item);
    if (!seenKeys.has(key)) {
      merged.push(item);
      seenKeys.add(key);
    }
  }

  return merged;
}

/**
 * Merges a single mutation's entity-level diff (`base` -> `mutated`) onto the latest
 * `current` TripData snapshot so overlapping async mutations (e.g., rapid RSVP/checkbox
 * toggles or edits completing during a background sync) never clobber one another.
 */
export function mergeTripDataMutation(
  base: TripData,
  mutated: TripData,
  current: TripData | null
): TripData {
  if (!current || current === base) {
    return mutated;
  }

  const nextCities = mergeCollectionByKey(base.cities, mutated.cities, current.cities, (c) => c.id);
  const sortedCities =
    mutated.cities !== base.cities
      ? [...nextCities].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order)
      : nextCities;

  const nextTravelDays = mergeCollectionByKey(
    base.travelDays ?? [],
    mutated.travelDays ?? [],
    current.travelDays ?? [],
    (td) => td.id
  );
  const sortedTravelDays =
    mutated.travelDays !== base.travelDays
      ? [...nextTravelDays].sort((a, b) => a.day_date.localeCompare(b.day_date))
      : nextTravelDays;

  const latestSyncedAt =
    mutated.lastSyncedAt && current.lastSyncedAt
      ? mutated.lastSyncedAt > current.lastSyncedAt
        ? mutated.lastSyncedAt
        : current.lastSyncedAt
      : (mutated.lastSyncedAt ?? current.lastSyncedAt);

  return {
    travelers: mergeCollectionByKey(base.travelers, mutated.travelers, current.travelers, (t) => t.id),
    cities: sortedCities,
    stays: mergeCollectionByKey(base.stays, mutated.stays, current.stays, (s) => s.id),
    itineraryItems: mergeCollectionByKey(
      base.itineraryItems,
      mutated.itineraryItems,
      current.itineraryItems,
      (it) => it.id
    ),
    flights: mergeCollectionByKey(base.flights, mutated.flights, current.flights, (f) => f.id),
    transportBookings: mergeCollectionByKey(
      base.transportBookings ?? [],
      mutated.transportBookings ?? [],
      current.transportBookings ?? [],
      (tb) => tb.id
    ),
    docs: mergeCollectionByKey(base.docs, mutated.docs, current.docs, (d) => d.id),
    checkIns: mergeCollectionByKey(
      base.checkIns ?? [],
      mutated.checkIns ?? [],
      current.checkIns ?? [],
      (c) => c.traveler_id
    ),
    travelDays: sortedTravelDays,
    lastSyncedAt: latestSyncedAt
  };
}
