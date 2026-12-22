import type { ItineraryItem, ItineraryLocation } from '../data/types';
import { safeHttpUrl } from './url';

function isValidCoordPair(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Sanitizes a raw location list into clean ItineraryLocation entries,
 * dropping completely blank rows and malformed coordinates.
 */
export function normalizeItineraryLocations(
  raw: ReadonlyArray<Partial<ItineraryLocation>> | null | undefined
): ItineraryLocation[] {
  if (!Array.isArray(raw)) return [];
  const result: ItineraryLocation[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    const note = typeof entry.note === 'string' ? entry.note.trim() || null : null;
    const url = typeof entry.url === 'string' ? safeHttpUrl(entry.url) : null;
    const hours_note = typeof entry.hours_note === 'string' ? entry.hours_note.trim() || null : null;
    const google_place_id =
      typeof entry.google_place_id === 'string' && /^[A-Za-z0-9_-]{8,256}$/.test(entry.google_place_id.trim())
        ? entry.google_place_id.trim()
        : null;
    const google_maps_uri =
      typeof entry.google_maps_uri === 'string' ? safeHttpUrl(entry.google_maps_uri) : null;
    const validCoords = isValidCoordPair(entry.lat, entry.lng);
    const lat = validCoords ? (entry.lat as number) : null;
    const lng = validCoords ? (entry.lng as number) : null;

    if (!name && lat === null && !note && !url && !hours_note && !google_place_id) continue;

    result.push({
      name: name || (lat !== null ? 'Pinned Location' : ''),
      lat,
      lng,
      ...(note ? { note } : {}),
      ...(url ? { url } : {}),
      ...(hours_note ? { hours_note } : {}),
      ...(google_place_id ? { google_place_id } : {}),
      ...(google_maps_uri ? { google_maps_uri } : {})
    });
  }

  return result;
}

/**
 * Resolves all locations attached to an itinerary item, falling back to
 * legacy single location_name / lat / lng columns when `locations` is empty.
 */
export function getItemLocations(
  item: Pick<ItineraryItem, 'location_name' | 'lat' | 'lng' | 'locations'>
): ItineraryLocation[] {
  const fromArray = normalizeItineraryLocations(item.locations);
  if (fromArray.length > 0) {
    return fromArray;
  }

  const legacyName = item.location_name?.trim() ?? '';
  const hasLegacyCoords = isValidCoordPair(item.lat, item.lng);
  if (!legacyName && !hasLegacyCoords) {
    return [];
  }

  return [
    {
      name: legacyName || 'Pinned Location',
      lat: hasLegacyCoords ? item.lat : null,
      lng: hasLegacyCoords ? item.lng : null
    }
  ];
}

/**
 * Builds both the `locations` jsonb array and synced primary `location_name`/`lat`/`lng`
 * fields so legacy clients and rollbacks continue to read the first location.
 */
export function buildLocationFields(raw: ReadonlyArray<Partial<ItineraryLocation>>): {
  locations: ItineraryLocation[];
  location_name: string | null;
  lat: number | null;
  lng: number | null;
} {
  const locations = normalizeItineraryLocations(raw);
  const primary = locations[0] ?? null;

  return {
    locations,
    location_name: primary?.name || null,
    lat: primary?.lat ?? null,
    lng: primary?.lng ?? null
  };
}

/**
 * Stable map pin key for an itinerary item's location at `locationIndex`.
 * Index 0 uses the legacy `item-<id>` key for backwards compatibility.
 */
export function getLocationPinKey(itemId: number, locationIndex = 0): string {
  return locationIndex <= 0 ? `item-${itemId}` : `item-${itemId}-loc-${locationIndex}`;
}
