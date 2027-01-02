import type { ItineraryItem, ItineraryLocation, LocationVote } from '../data/types';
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

function sanitizeVoterIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const clean: number[] = [];
  for (const val of raw) {
    const id = typeof val === 'number' ? val : Number(val);
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      clean.push(id);
    }
  }
  return clean;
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
    const up_ids = sanitizeVoterIds(entry.up_ids);
    const upSet = new Set(up_ids);
    const down_ids = sanitizeVoterIds(entry.down_ids).filter((id) => !upSet.has(id));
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
      ...(google_maps_uri ? { google_maps_uri } : {}),
      ...(up_ids.length > 0 ? { up_ids } : {}),
      ...(down_ids.length > 0 ? { down_ids } : {})
    });
  }

  return result;
}

/**
 * Toggles a traveler's thumbs-up or thumbs-down vote on the location at `locationIndex`.
 * Tapping the same vote again clears it; tapping the opposite vote switches it.
 */
export function applyLocationVote(
  locations: ReadonlyArray<ItineraryLocation>,
  locationIndex: number,
  travelerId: number,
  vote: LocationVote
): ItineraryLocation[] {
  const normalized = normalizeItineraryLocations(locations);
  if (locationIndex < 0 || locationIndex >= normalized.length) {
    return normalized;
  }

  return normalized.map((loc, idx) => {
    if (idx !== locationIndex) return loc;
    const prevUp = loc.up_ids ?? [];
    const prevDown = loc.down_ids ?? [];
    let nextUp: number[];
    let nextDown: number[];

    if (vote === 'up') {
      if (prevUp.includes(travelerId)) {
        nextUp = prevUp.filter((id) => id !== travelerId);
        nextDown = prevDown.filter((id) => id !== travelerId);
      } else {
        nextUp = [...prevUp, travelerId];
        nextDown = prevDown.filter((id) => id !== travelerId);
      }
    } else {
      if (prevDown.includes(travelerId)) {
        nextDown = prevDown.filter((id) => id !== travelerId);
        nextUp = prevUp.filter((id) => id !== travelerId);
      } else {
        nextDown = [...prevDown, travelerId];
        nextUp = prevUp.filter((id) => id !== travelerId);
      }
    }

    const updated: ItineraryLocation = { ...loc };
    if (nextUp.length > 0) {
      updated.up_ids = nextUp;
    } else {
      delete updated.up_ids;
    }
    if (nextDown.length > 0) {
      updated.down_ids = nextDown;
    } else {
      delete updated.down_ids;
    }
    return updated;
  });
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
