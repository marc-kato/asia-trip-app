export type TravelMode = 'walking' | 'driving';

export type TurnIconKind = 'left' | 'right' | 'straight' | 'uturn' | 'arrive';

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  lat: number;
  lng: number;
  turnKind: TurnIconKind;
}

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoJSON.LineString;
  steps: RouteStep[];
  isEstimate: boolean;
}

const ROUTE_CACHE_KEY = 'asia-2027-route-cache-v2';

/**
 * Great-circle Haversine distance in meters (works 100% offline).
 */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistance(meters: number): string {
  const feet = meters * 3.28084;
  if (feet < 528) {
    const rounded = Math.max(10, Math.round(feet / 10) * 10);
    return `${rounded} ft`;
  }
  const miles = meters / 1609.344;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

export function formatShortDistance(meters: number): string {
  return formatDistance(meters);
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${h} hr` : `${h} hr ${rem} min`;
}

export interface ExternalDirectionsParams {
  to: { lat: number; lng: number };
  /** Omit or pass null to let the native maps app start from the device's live current location. */
  from?: { lat: number; lng: number } | null;
  mode: TravelMode;
}

/**
 * Builds a Google Maps turn-by-turn directions URL.
 * Omitting `from` tells Google Maps to route from the user's live current location.
 */
export function buildGoogleMapsDirectionsUrl({ to, from, mode }: ExternalDirectionsParams): string {
  const params = new URLSearchParams({
    api: '1',
    destination: `${to.lat},${to.lng}`,
    travelmode: mode
  });
  if (from) {
    params.set('origin', `${from.lat},${from.lng}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

/**
 * Builds an Apple Maps turn-by-turn directions URL.
 * Omitting `from` tells Apple Maps to route from the user's live current location.
 */
export function buildAppleMapsDirectionsUrl({ to, from, mode }: ExternalDirectionsParams): string {
  const params = new URLSearchParams({
    daddr: `${to.lat},${to.lng}`,
    dirflg: mode === 'walking' ? 'w' : 'd'
  });
  if (from) {
    params.set('saddr', `${from.lat},${from.lng}`);
  }
  return `https://maps.apple.com/?${params.toString()}`;
}

interface OsrmStep {
  distance?: number;
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    location?: [number, number];
  };
}

interface OsrmResponse {
  routes?: Array<{
    distance: number;
    duration: number;
    geometry: GeoJSON.LineString;
    legs?: Array<{
      steps?: OsrmStep[];
    }>;
  }>;
}

function inferTurnKind(type?: string, modifier?: string): TurnIconKind {
  if (type === 'arrive') return 'arrive';
  const m = (modifier ?? '').toLowerCase();
  if (m.includes('uturn')) return 'uturn';
  if (m.includes('left')) return 'left';
  if (m.includes('right')) return 'right';
  return 'straight';
}

function buildStepInstruction(step: OsrmStep): string {
  const type = step.maneuver?.type ?? 'continue';
  const mod = step.maneuver?.modifier ? step.maneuver.modifier.replace(/_/g, ' ') : '';
  const road = step.name ? ` onto ${step.name}` : '';

  if (type === 'depart') return `Head ${mod || 'out'}${road}`;
  if (type === 'arrive') return 'Arrive at destination';
  if (type === 'turn') return `Turn ${mod || ''}${road}`.trim();
  if (type === 'roundabout' || type === 'rotary') return `Take roundabout${road}`;
  if (type === 'fork') return `Keep ${mod || 'straight'} at fork${road}`;
  if (type === 'merge') return `Merge ${mod || ''}${road}`.trim();
  return `${mod ? `Continue ${mod}` : 'Continue'}${road}`;
}

export function buildOfflineEstimate(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TravelMode
): RouteResult {
  const straight = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  const estMeters = straight * 1.25;
  const speedMps = mode === 'walking' ? 1.3 : 6.5;
  return {
    distanceMeters: estMeters,
    durationSeconds: estMeters / speedMps,
    geometry: {
      type: 'LineString',
      coordinates: [
        [from.lng, from.lat],
        [to.lng, to.lat]
      ]
    },
    steps: [
      {
        instruction: 'Head toward destination (offline estimate)',
        distanceMeters: estMeters,
        lat: to.lat,
        lng: to.lng,
        turnKind: 'straight'
      },
      {
        instruction: 'Arrive at destination',
        distanceMeters: 0,
        lat: to.lat,
        lng: to.lng,
        turnKind: 'arrive'
      }
    ],
    isEstimate: true
  };
}

function cacheKey(from: { lat: number; lng: number }, to: { lat: number; lng: number }, mode: TravelMode): string {
  return `${mode}:${from.lat.toFixed(3)},${from.lng.toFixed(3)}->${to.lat.toFixed(3)},${to.lng.toFixed(3)}`;
}

function readCachedRoute(key: string): RouteResult | null {
  try {
    const raw = localStorage.getItem(ROUTE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, RouteResult>;
    return map[key] ?? null;
  } catch {
    return null;
  }
}

function writeCachedRoute(key: string, route: RouteResult): void {
  try {
    const raw = localStorage.getItem(ROUTE_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, RouteResult>) : {};
    const keys = Object.keys(map);
    if (keys.length > 25) {
      delete map[keys[0]];
    }
    map[key] = route;
    localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota issues
  }
}

export async function fetchDirections(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TravelMode,
  signal?: AbortSignal
): Promise<RouteResult> {
  const key = cacheKey(from, to, mode);

  if (!navigator.onLine) {
    return readCachedRoute(key) ?? buildOfflineEstimate(from, to, mode);
  }

  // Dedicated FOSSGIS OSRM servers (true pedestrian footpaths for 'foot' vs car roads for 'car'),
  // with OSRM demo server as secondary fallback if unreachable.
  const endpoints =
    mode === 'walking'
      ? [
          `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`,
          `https://router.project-osrm.org/route/v1/foot/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`
        ]
      : [
          `https://routing.openstreetmap.de/routed-car/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`,
          `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`
        ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const json = (await res.json()) as OsrmResponse;
      const route = json.routes?.[0];
      if (!route || !route.geometry) continue;

      const rawSteps = route.legs?.[0]?.steps ?? [];
      const steps: RouteStep[] = rawSteps
        .filter((s) => (s.distance ?? 0) > 0 || s.maneuver?.type === 'arrive')
        .map((s) => {
          const loc = s.maneuver?.location;
          return {
            instruction: buildStepInstruction(s),
            distanceMeters: s.distance ?? 0,
            lat: loc ? loc[1] : to.lat,
            lng: loc ? loc[0] : to.lng,
            turnKind: inferTurnKind(s.maneuver?.type, s.maneuver?.modifier)
          };
        });

      const durationSeconds =
        mode === 'walking' ? Math.max(route.duration, route.distance / 1.33) : route.duration;

      const result: RouteResult = {
        distanceMeters: route.distance,
        durationSeconds,
        geometry: route.geometry,
        steps,
        isEstimate: false
      };
      writeCachedRoute(key, result);
      return result;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
    }
  }

  return readCachedRoute(key) ?? buildOfflineEstimate(from, to, mode);
}
