import type { City, ItemCategory } from '../data/types';
import type { GooglePlacePriceRange } from './placeDetails';
import { isSupabaseConfigured, supabase, supabaseKey, supabaseUrl } from './supabase';

export interface PlaceResult {
  id: string;
  googlePlaceId?: string | null;
  name: string;
  address: string;
  fullLabel: string;
  lat: number;
  lng: number;
  suggestedCategory: ItemCategory | null;
  googleMapsUri?: string | null;
  websiteUri?: string | null;
  businessStatus?: string | null;
  rating?: number | null;
  userRatingCount?: number | null;
  priceLevel?: string | null;
  priceRange?: GooglePlacePriceRange | null;
  source?: 'google' | 'osm';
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

// Session-scoped cache so re-typing / backspacing doesn't burn duplicate API calls
const searchCache = new Map<string, PlaceResult[]>();
const MAX_CACHE_ENTRIES = 100;

// If the Edge Function isn't deployed or secret isn't set yet, skip retrying it briefly
let googleSkipUntil = 0;

export function clearPlaceSearchCache(): void {
  searchCache.clear();
  resolvedPlaceIdCache.clear();
  googleSkipUntil = 0;
}

function getCacheKey(query: string, city: City | null): string {
  return `${city?.id ?? 'any'}::${query.trim().toLowerCase()}`;
}

function setCachedResults(key: string, results: PlaceResult[]) {
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey !== undefined) searchCache.delete(oldestKey);
  }
  searchCache.set(key, results);
}

function inferCategory(key?: string, value?: string): ItemCategory | null {
  const v = (value ?? '').toLowerCase();
  const k = (key ?? '').toLowerCase();
  if (['bar', 'pub', 'nightclub', 'biergarten', 'cocktail'].includes(v)) return 'bars';
  if (['cafe', 'coffee_shop', 'tea'].includes(v)) return 'coffee';
  if (['restaurant', 'bakery', 'fast_food', 'food_court', 'ice_cream', 'marketplace'].includes(v)) return 'food';
  if (
    [
      'attraction',
      'museum',
      'viewpoint',
      'temple',
      'place_of_worship',
      'park',
      'artwork',
      'monument',
      'castle',
      'ruins',
      'aquarium'
    ].includes(v) ||
    k === 'tourism' ||
    k === 'historic'
  ) {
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

function isValidCoord(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

/**
 * Extracts coordinates (and optional place name) if the user pastes a Google Maps URL or raw "lat, lng" string.
 * Prefers exact pin coordinates (!3d<lat>!4d<lng>) over map viewport center (@<lat>,<lng>).
 */
export function parsePlaceFromText(text: string): { lat: number; lng: number; name: string | null } | null {
  let lat: number | null = null;
  let lng: number | null = null;

  const pinMatch = text.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (pinMatch) {
    lat = Number(pinMatch[1]);
    lng = Number(pinMatch[2]);
  } else {
    const atMatch = text.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (atMatch) {
      lat = Number(atMatch[1]);
      lng = Number(atMatch[2]);
    } else {
      const qMatch = text.match(/[?&](?:q|ll|query)=(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (qMatch) {
        lat = Number(qMatch[1]);
        lng = Number(qMatch[2]);
      } else {
        const rawMatch = text.trim().match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
        if (rawMatch) {
          lat = Number(rawMatch[1]);
          lng = Number(rawMatch[2]);
        }
      }
    }
  }

  if (lat === null || lng === null || !isValidCoord(lat, lng)) {
    return null;
  }

  let name: string | null = null;
  const placePathMatch = text.match(/\/maps\/place\/([^/?#]+)/);
  if (placePathMatch && placePathMatch[1]) {
    try {
      const decoded = decodeURIComponent(placePathMatch[1].replace(/\+/g, ' ')).trim();
      if (decoded && !/^-?\d+\.\d+,-?\d+\.\d+$/.test(decoded)) {
        name = decoded;
      }
    } catch {
      // Ignore malformed encoding
    }
  }

  return { lat, lng, name };
}

/**
 * Extracts lat/lng if the user pastes a Google Maps URL or raw "lat, lng" string.
 */
export function parseCoordsFromText(text: string): { lat: number; lng: number } | null {
  const parsed = parsePlaceFromText(text);
  return parsed ? { lat: parsed.lat, lng: parsed.lng } : null;
}

/**
 * Detects shortened Google Maps share links (e.g. https://maps.app.goo.gl/... or https://goo.gl/maps/...).
 */
export function extractShortGoogleMapsUrl(text: string): string | null {
  const match = text.trim().match(/https:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps)\/[^\s]+/i);
  return match ? match[0] : null;
}

async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase || !supabaseUrl || !supabaseKey) return null;
  try {
    const {
      data: { session }
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolves a shortened Google Maps share link via the `place-search` Edge Function,
 * and returns an enriched Google PlaceResult when a close match is found.
 */
export async function resolveShortGoogleMapsUrl(
  rawUrl: string,
  signal?: AbortSignal
): Promise<{ lat: number; lng: number; name: string | null; place: PlaceResult | null } | null> {
  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/place-search`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey
      },
      body: JSON.stringify({ resolveUrl: rawUrl })
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      resolved?: { lat?: number; lng?: number; name?: string | null } | null;
      place?: PlaceResult | null;
    };
    const r = json.resolved;
    if (r && typeof r.lat === 'number' && typeof r.lng === 'number' && isValidCoord(r.lat, r.lng)) {
      const place =
        json.place && typeof json.place.lat === 'number' && typeof json.place.lng === 'number'
          ? { ...json.place, source: 'google' as const }
          : null;
      return { lat: r.lat, lng: r.lng, name: r.name ?? null, place };
    }
    return null;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return null;
  }
}

/**
 * Enriches a pasted full Google Maps URL (or existing location name + coords)
 * with its matching Google Place ID and metadata.
 */
export async function enrichPlaceFromCoords(
  name: string,
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<PlaceResult | null> {
  if (!name.trim() || !isValidCoord(lat, lng) || !navigator.onLine) return null;
  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/place-search`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey
      },
      body: JSON.stringify({ enrichName: name.trim(), lat, lng })
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { place?: PlaceResult | null };
    if (json.place && typeof json.place.lat === 'number' && typeof json.place.lng === 'number') {
      return { ...json.place, source: 'google' as const };
    }
    return null;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return null;
  }
}

const resolvedPlaceIdCache = new Map<string, string | null>();
const MAX_RESOLVED_PLACE_ID_CACHE = 100;

function approxMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function setCachedResolvedPlaceId(key: string, value: string | null) {
  if (resolvedPlaceIdCache.size >= MAX_RESOLVED_PLACE_ID_CACHE) {
    const oldest = resolvedPlaceIdCache.keys().next().value;
    if (oldest !== undefined) resolvedPlaceIdCache.delete(oldest);
  }
  resolvedPlaceIdCache.set(key, value);
}

/**
 * Resolves a Google Place ID on demand for a place that doesn't store one
 * (such as a Stay/hotel) so features like the local-language Taxi Card can
 * fetch localized names and addresses.
 */
export async function resolveGooglePlaceIdForTarget(
  params: {
    name: string;
    address?: string | null;
    lat?: number | null;
    lng?: number | null;
    city: City | null;
  },
  signal?: AbortSignal
): Promise<string | null> {
  if (!navigator.onLine) return null;

  const cleanName = params.name.trim();
  const cleanAddress = params.address?.trim() ?? '';
  if (!cleanName && !cleanAddress) return null;

  const hasCoords =
    typeof params.lat === 'number' &&
    typeof params.lng === 'number' &&
    isValidCoord(params.lat, params.lng);

  const cacheKey = [
    params.city?.id ?? 'any',
    cleanName.toLowerCase(),
    cleanAddress.toLowerCase(),
    hasCoords ? `${params.lat!.toFixed(4)},${params.lng!.toFixed(4)}` : ''
  ].join('::');

  if (resolvedPlaceIdCache.has(cacheKey)) {
    return resolvedPlaceIdCache.get(cacheKey) ?? null;
  }

  // 1. Most accurate: coordinate-biased Google Place lookup within 600m
  if (hasCoords) {
    const primaryQuery = cleanName || cleanAddress;
    const enriched = await enrichPlaceFromCoords(primaryQuery, params.lat!, params.lng!, signal);
    if (enriched?.googlePlaceId) {
      setCachedResolvedPlaceId(cacheKey, enriched.googlePlaceId);
      return enriched.googlePlaceId;
    }
    if (cleanAddress && cleanAddress.toLowerCase() !== primaryQuery.toLowerCase()) {
      const enrichedByAddr = await enrichPlaceFromCoords(
        cleanAddress,
        params.lat!,
        params.lng!,
        signal
      );
      if (enrichedByAddr?.googlePlaceId) {
        setCachedResolvedPlaceId(cacheKey, enrichedByAddr.googlePlaceId);
        return enrichedByAddr.googlePlaceId;
      }
    }
  }

  // 2. Fallback: Google Places Text Search biased to the city
  const queries: string[] = [];
  if (cleanName && cleanAddress && !cleanAddress.toLowerCase().includes(cleanName.toLowerCase())) {
    queries.push(`${cleanName}, ${cleanAddress}`.slice(0, 180));
  }
  if (cleanName.length >= 2) queries.push(cleanName.slice(0, 180));
  if (cleanAddress.length >= 2 && cleanAddress.toLowerCase() !== cleanName.toLowerCase()) {
    queries.push(cleanAddress.slice(0, 180));
  }

  let attemptedGoogleSearch = false;
  for (const q of queries) {
    if (Date.now() < googleSkipUntil) break;
    const results = await searchGooglePlaces(q, params.city, signal);
    if (results === null) continue;
    attemptedGoogleSearch = true;

    const googleMatches = results.filter(
      (r): r is PlaceResult & { googlePlaceId: string } =>
        Boolean(r.googlePlaceId && r.googlePlaceId.trim().length > 0)
    );
    if (googleMatches.length === 0) continue;

    if (hasCoords) {
      let best: (PlaceResult & { googlePlaceId: string }) | null = null;
      let bestDist = Infinity;
      for (const candidate of googleMatches) {
        if (!isValidCoord(candidate.lat, candidate.lng)) continue;
        const d = approxMeters(params.lat!, params.lng!, candidate.lat, candidate.lng);
        if (d <= 5000 && d < bestDist) {
          bestDist = d;
          best = candidate;
        }
      }
      if (best) {
        setCachedResolvedPlaceId(cacheKey, best.googlePlaceId);
        return best.googlePlaceId;
      }
      continue;
    }

    if (params.city && isValidCoord(params.city.center_lat, params.city.center_lng)) {
      const inCity = googleMatches.find(
        (candidate) =>
          isValidCoord(candidate.lat, candidate.lng) &&
          approxMeters(
            params.city!.center_lat,
            params.city!.center_lng,
            candidate.lat,
            candidate.lng
          ) <= 50_000
      );
      if (inCity) {
        setCachedResolvedPlaceId(cacheKey, inCity.googlePlaceId);
        return inCity.googlePlaceId;
      }
      continue;
    }

    setCachedResolvedPlaceId(cacheKey, googleMatches[0].googlePlaceId);
    return googleMatches[0].googlePlaceId;
  }

  if (attemptedGoogleSearch && !signal?.aborted) {
    setCachedResolvedPlaceId(cacheKey, null);
  }
  return null;
}

async function searchGooglePlaces(
  query: string,
  city: City | null,
  signal?: AbortSignal
): Promise<PlaceResult[] | null> {
  if (Date.now() < googleSkipUntil) return null;

  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/place-search`, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey
      },
      body: JSON.stringify({
        query,
        cityName: city?.name ?? null,
        lat: city?.center_lat ?? null,
        lng: city?.center_lng ?? null
      })
    });

    if (res.status === 404) {
      // Edge function not deployed yet — pause retries briefly so typing stays fast
      googleSkipUntil = Date.now() + 60_000;
      return null;
    }

    if (!res.ok) {
      return null;
    }

    const json = (await res.json()) as {
      configured?: boolean;
      fallback?: boolean;
      results?: PlaceResult[];
    };

    if (json.configured === false) {
      googleSkipUntil = Date.now() + 60_000;
      return null;
    }

    if (json.fallback) {
      return null;
    }

    const rows = Array.isArray(json.results) ? json.results : [];
    return rows.map((r) => ({ ...r, source: 'google' as const }));
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return null;
  }
}

async function queryPhoton(
  query: string,
  city: City | null,
  useBbox: boolean,
  signal?: AbortSignal
): Promise<PlaceResult[]> {
  const photonUrl = new URL('https://photon.komoot.io/api/');
  photonUrl.searchParams.set('q', query);
  photonUrl.searchParams.set('lang', 'en');
  photonUrl.searchParams.set('limit', '12');

  if (city) {
    photonUrl.searchParams.set('lat', String(city.center_lat));
    photonUrl.searchParams.set('lon', String(city.center_lng));
    if (useBbox) {
      const delta = 0.6;
      const bbox = [
        (city.center_lng - delta).toFixed(4),
        (city.center_lat - delta).toFixed(4),
        (city.center_lng + delta).toFixed(4),
        (city.center_lat + delta).toFixed(4)
      ].join(',');
      photonUrl.searchParams.set('bbox', bbox);
    }
  }

  const res = await fetch(photonUrl.toString(), { signal });
  if (!res.ok) return [];

  const json = (await res.json()) as { features?: PhotonFeature[] };
  const features = json.features ?? [];
  const mapped: PlaceResult[] = features
    .filter((f) => f.geometry?.coordinates && f.properties)
    .map((f, idx) => {
      const [lng, lat] = f.geometry!.coordinates!;
      const p = f.properties!;
      const address = formatPhotonAddress(p);
      const name = p.name || address.split(',')[0] || query;
      const fullLabel =
        address && !address.toLowerCase().startsWith(name.toLowerCase())
          ? `${name}, ${address}`
          : address || name;
      return {
        id: `photon-${p.osm_id ?? idx}-${lat.toFixed(4)}`,
        name,
        address: address || city?.name || '',
        fullLabel,
        lat,
        lng,
        suggestedCategory: inferCategory(p.osm_key, p.osm_value),
        source: 'osm' as const
      };
    });

  if (!city) return mapped;
  return mapped.filter(
    (m) => Math.abs(m.lat - city.center_lat) < 1.5 && Math.abs(m.lng - city.center_lng) < 1.5
  );
}

async function queryNominatim(
  query: string,
  city: City | null,
  bounded: boolean,
  signal?: AbortSignal
): Promise<PlaceResult[]> {
  const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
  nomUrl.searchParams.set('format', 'jsonv2');
  nomUrl.searchParams.set('addressdetails', '1');
  nomUrl.searchParams.set('accept-language', 'en');
  nomUrl.searchParams.set('limit', '6');
  nomUrl.searchParams.set('q', query);

  if (city) {
    const delta = 0.6;
    const viewbox = [
      (city.center_lng - delta).toFixed(4),
      (city.center_lat + delta).toFixed(4),
      (city.center_lng + delta).toFixed(4),
      (city.center_lat - delta).toFixed(4)
    ].join(',');
    nomUrl.searchParams.set('viewbox', viewbox);
    if (bounded) {
      nomUrl.searchParams.set('bounded', '1');
    }
  }

  const res = await fetch(nomUrl.toString(), {
    signal,
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) return [];

  const rows = (await res.json()) as NominatimRow[];
  return rows
    .filter((r) => r.lat && r.lon)
    .map((r, idx) => {
      const lat = Number(r.lat);
      const lng = Number(r.lon);
      const display = r.display_name ?? query;
      const name = r.name || display.split(',')[0] || query;
      return {
        id: `nom-${r.place_id ?? idx}`,
        name,
        address: display,
        fullLabel: display,
        lat,
        lng,
        suggestedCategory: inferCategory(r.category, r.type),
        source: 'osm' as const
      };
    });
}

function deduplicatePlaces(list: PlaceResult[]): PlaceResult[] {
  const out: PlaceResult[] = [];
  for (const item of list) {
    const isDup = out.some(
      (existing) =>
        existing.name.toLowerCase() === item.name.toLowerCase() &&
        Math.abs(existing.lat - item.lat) < 0.001 &&
        Math.abs(existing.lng - item.lng) < 0.001
    );
    if (!isDup) out.push(item);
  }
  return out;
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

  const cacheKey = getCacheKey(trimmed, city);
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  // 1. Primary: Google Places API (New) via authenticated Supabase Edge Function
  const googleResults = await searchGooglePlaces(trimmed, city, signal);
  if (googleResults && googleResults.length > 0) {
    setCachedResults(cacheKey, googleResults);
    return googleResults;
  }

  // 2. Fallback: Improved Photon (city-bounded bbox first, then biased) + Nominatim (viewbox bounded)
  const combined: PlaceResult[] = [];

  try {
    const boundedPhoton = await queryPhoton(trimmed, city, Boolean(city), signal);
    combined.push(...boundedPhoton);

    if (combined.length === 0 && city) {
      const biasedPhoton = await queryPhoton(trimmed, city, false, signal);
      combined.push(...biasedPhoton);
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  // Query Nominatim on explicit Find when Photon returned fewer than 3 local matches
  // (respects Nominatim's no-autocomplete usage policy)
  if (allowNominatim && combined.length < 3) {
    try {
      const nomBounded = await queryNominatim(trimmed, city, Boolean(city), signal);
      combined.push(...nomBounded);

      if (combined.length === 0 && city) {
        const cityHintQuery = !trimmed.toLowerCase().includes(city.name.toLowerCase())
          ? `${trimmed}, ${city.name}`
          : trimmed;
        const nomFallback = await queryNominatim(cityHintQuery, city, false, signal);
        combined.push(...nomFallback);
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
    }
  }

  const finalResults = deduplicatePlaces(combined).slice(0, 8);
  if (finalResults.length > 0) {
    setCachedResults(cacheKey, finalResults);
  }
  return finalResults;
}
