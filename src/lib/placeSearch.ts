import type { City, ItemCategory } from '../data/types';

export interface PlaceResult {
  id: string;
  name: string;
  address: string;
  fullLabel: string;
  lat: number;
  lng: number;
  suggestedCategory: ItemCategory | null;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    suburb?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_key?: string;
    osm_value?: string;
  };
}

interface NominatimRow {
  place_id?: number;
  name?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  category?: string;
  type?: string;
}

function inferCategory(key?: string, value?: string): ItemCategory | null {
  const v = (value ?? '').toLowerCase();
  const k = (key ?? '').toLowerCase();
  if (['bar', 'pub', 'nightclub', 'biergarten', 'cocktail'].includes(v)) return 'bars';
  if (['restaurant', 'cafe', 'bakery', 'fast_food', 'food_court', 'ice_cream', 'marketplace'].includes(v)) return 'food';
  if (['attraction', 'museum', 'viewpoint', 'temple', 'place_of_worship', 'park', 'artwork', 'monument', 'castle', 'ruins', 'aquarium'].includes(v) || k === 'tourism' || k === 'historic') {
    return 'sight';
  }
  if (['station', 'ferry_terminal', 'aerodrome', 'bus_station', 'subway_entrance'].includes(v) || k === 'aeroway' || k === 'railway') {
    return 'transit';
  }
  return null;
}

function formatPhotonAddress(p: NonNullable<PhotonFeature['properties']>): string {
  const streetLine = [p.housenumber, p.street].filter((x): x is string => Boolean(x)).join(' ');
  const parts = [streetLine, p.district || p.suburb, p.city || p.state, p.country].filter(
    (x): x is string => Boolean(x)
  );
  // Deduplicate adjacent identical tokens (e.g., Hong Kong, Hong Kong)
  return parts.filter((part, idx) => idx === 0 || part.toLowerCase() !== parts[idx - 1].toLowerCase()).join(', ');
}

function isValidCoords(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Extracts lat/lng if the user pastes a Google Maps URL or raw "lat, lng" string.
 */
export function parseCoordsFromText(text: string): { lat: number; lng: number } | null {
  const atMatch = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }
  const qMatch = text.match(/[?&](?:q|ll|query)=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (qMatch) {
    const lat = Number(qMatch[1]);
    const lng = Number(qMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }
  const rawMatch = text.trim().match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
  if (rawMatch) {
    const lat = Number(rawMatch[1]);
    const lng = Number(rawMatch[2]);
    if (isValidCoords(lat, lng)) return { lat, lng };
  }
  return null;
}

export async function searchPlaces(
  query: string,
  city: City | null,
  signal?: AbortSignal,
  options?: { allowNominatimFallback?: boolean }
): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const allowNominatim = options?.allowNominatimFallback ?? true;

  // 1. Try Photon (OpenStreetMap POI + address autocomplete), biased to the selected city if one is chosen
  const cityHintQuery =
    city && !trimmed.toLowerCase().includes(city.name.toLowerCase())
      ? `${trimmed}, ${city.name}`
      : trimmed;

  try {
    const photonUrl = new URL('https://photon.komoot.io/api/');
    photonUrl.searchParams.set('q', trimmed);
    if (city) {
      photonUrl.searchParams.set('lat', String(city.center_lat));
      photonUrl.searchParams.set('lon', String(city.center_lng));
    }
    photonUrl.searchParams.set('limit', '6');

    const res = await fetch(photonUrl.toString(), { signal });
    if (res.ok) {
      const json = (await res.json()) as { features?: PhotonFeature[] };
      const features = json.features ?? [];
      const mapped: PlaceResult[] = features
        .filter((f) => f.geometry?.coordinates && f.properties)
        .map((f, idx) => {
          const [lng, lat] = f.geometry!.coordinates!;
          const p = f.properties!;
          const address = formatPhotonAddress(p);
          const name = p.name || address.split(',')[0] || trimmed;
          const fullLabel = address && !address.toLowerCase().startsWith(name.toLowerCase())
            ? `${name}, ${address}`
            : address || name;
          return {
            id: `photon-${p.osm_id ?? idx}-${lat.toFixed(4)}`,
            name,
            address: address || city?.name || '',
            fullLabel,
            lat,
            lng,
            suggestedCategory: inferCategory(p.osm_key, p.osm_value)
          };
        });

      if (!city) {
        if (mapped.length > 0) return mapped;
      } else {
        // Prefer matches near the chosen city (within ~1.5 degrees) first
        const nearCity = mapped.filter(
          (m) => Math.abs(m.lat - city.center_lat) < 1.5 && Math.abs(m.lng - city.center_lng) < 1.5
        );
        if (nearCity.length > 0) {
          return nearCity;
        }
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  if (!allowNominatim) {
    return [];
  }

  // 2. Fallback to Nominatim on explicit Find (respects Nominatim's no-autocomplete usage policy)
  try {
    const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
    nomUrl.searchParams.set('format', 'jsonv2');
    nomUrl.searchParams.set('addressdetails', '1');
    nomUrl.searchParams.set('limit', '5');
    nomUrl.searchParams.set('q', cityHintQuery);

    const res = await fetch(nomUrl.toString(), {
      signal,
      headers: { Accept: 'application/json' }
    });
    if (res.ok) {
      const rows = (await res.json()) as NominatimRow[];
      return rows
        .filter((r) => r.lat && r.lon)
        .map((r, idx) => {
          const lat = Number(r.lat);
          const lng = Number(r.lon);
          const display = r.display_name ?? trimmed;
          const name = r.name || display.split(',')[0] || trimmed;
          return {
            id: `nom-${r.place_id ?? idx}`,
            name,
            address: display,
            fullLabel: display,
            lat,
            lng,
            suggestedCategory: inferCategory(r.category, r.type)
          };
        });
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  return [];
}
