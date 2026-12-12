export type TravelMode = 'walking' | 'driving';

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
}

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoJSON.LineString;
  steps: RouteStep[];
  isEstimate: boolean;
}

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
  const km = meters / 1000;
  const miles = meters / 1609.344;
  if (meters < 1000) {
    return `${Math.round(meters)} m (${miles.toFixed(2)} mi)`;
  }
  return `${km.toFixed(1)} km (${miles.toFixed(1)} mi)`;
}

export function formatShortDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${h} hr` : `${h} hr ${rem} min`;
}

interface OsrmStep {
  distance?: number;
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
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
  // Approximate street detour factor (~1.25x straight line)
  const estMeters = straight * 1.25;
  const speedMps = mode === 'walking' ? 1.3 : 6.5; // ~4.7 km/h walk, ~23 km/h city traffic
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
    steps: [],
    isEstimate: true
  };
}

export async function fetchDirections(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  mode: TravelMode,
  signal?: AbortSignal
): Promise<RouteResult> {
  if (!navigator.onLine) {
    return buildOfflineEstimate(from, to, mode);
  }

  // OSRM public server supports driving & foot profiles (note: public demo server uses 'driving' / 'foot')
  const profile = mode === 'walking' ? 'foot' : 'driving';
  const url = `https://router.project-osrm.org/route/v1/${profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;

  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return buildOfflineEstimate(from, to, mode);
    const json = (await res.json()) as OsrmResponse;
    const route = json.routes?.[0];
    if (!route || !route.geometry) {
      return buildOfflineEstimate(from, to, mode);
    }

    const rawSteps = route.legs?.[0]?.steps ?? [];
    const steps: RouteStep[] = rawSteps
      .filter((s) => (s.distance ?? 0) > 0 || s.maneuver?.type === 'arrive')
      .map((s) => ({
        instruction: buildStepInstruction(s),
        distanceMeters: s.distance ?? 0
      }));

    // OSRM's public 'foot' endpoint occasionally mirrors driving speed; ensure realistic walking time (~4.8 km/h)
    const durationSeconds =
      mode === 'walking' ? Math.max(route.duration, route.distance / 1.33) : route.duration;

    return {
      distanceMeters: route.distance,
      durationSeconds,
      geometry: route.geometry,
      steps,
      isEstimate: false
    };
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return buildOfflineEstimate(from, to, mode);
  }
}
