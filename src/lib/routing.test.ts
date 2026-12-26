import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAppleMapsDirectionsUrl,
  buildGoogleMapsDirectionsUrl,
  buildOfflineEstimate,
  fetchDirections,
  formatDistance,
  formatDuration,
  haversineMeters
} from './routing';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    }
  };
}

describe('routing distance and duration utilities', () => {
  it('computes accurate great-circle Haversine distances', () => {
    expect(haversineMeters(35.6812, 139.7671, 35.6812, 139.7671)).toBe(0);
    // 1 degree of latitude at the equator is ~111.195 km
    const oneDeg = haversineMeters(0, 0, 1, 0);
    expect(oneDeg).toBeGreaterThan(111_000);
    expect(oneDeg).toBeLessThan(111_400);

    // Tokyo Station -> Shibuya Station is ~6.3 km straight line
    const tokyoToShibuya = haversineMeters(35.6812, 139.7671, 35.658, 139.7016);
    expect(tokyoToShibuya).toBeGreaterThan(6000);
    expect(tokyoToShibuya).toBeLessThan(7000);
  });

  it('formats short and long distances in feet and miles', () => {
    expect(formatDistance(1)).toBe('10 ft');
    expect(formatDistance(100)).toBe('330 ft');
    expect(formatDistance(804.672)).toBe('0.5 mi');
    expect(formatDistance(20_000)).toBe('12 mi');
  });

  it('formats durations into minutes and hours', () => {
    expect(formatDuration(10)).toBe('1 min');
    expect(formatDuration(900)).toBe('15 min');
    expect(formatDuration(3600)).toBe('1 hr');
    expect(formatDuration(5400)).toBe('1 hr 30 min');
  });

  it('builds Google Maps and Apple Maps directions URLs with optional origin', () => {
    const to = { lat: 35.658, lng: 139.7016 };
    const from = { lat: 35.6812, lng: 139.7671 };

    // Live GPS handoff (omits origin/saddr so native maps uses current location)
    const gmapsGps = new URL(buildGoogleMapsDirectionsUrl({ to, from: null, mode: 'walking' }));
    expect(gmapsGps.origin + gmapsGps.pathname).toBe('https://www.google.com/maps/dir/');
    expect(gmapsGps.searchParams.get('api')).toBe('1');
    expect(gmapsGps.searchParams.get('destination')).toBe('35.658,139.7016');
    expect(gmapsGps.searchParams.get('travelmode')).toBe('walking');
    expect(gmapsGps.searchParams.has('origin')).toBe(false);

    const appleGps = new URL(buildAppleMapsDirectionsUrl({ to, from: null, mode: 'walking' }));
    expect(appleGps.origin).toBe('https://maps.apple.com');
    expect(appleGps.searchParams.get('daddr')).toBe('35.658,139.7016');
    expect(appleGps.searchParams.get('dirflg')).toBe('w');
    expect(appleGps.searchParams.has('saddr')).toBe(false);

    // Explicit origin (hotel / custom area) with driving mode
    const gmapsExplicit = new URL(buildGoogleMapsDirectionsUrl({ to, from, mode: 'driving' }));
    expect(gmapsExplicit.searchParams.get('origin')).toBe('35.6812,139.7671');
    expect(gmapsExplicit.searchParams.get('travelmode')).toBe('driving');

    const appleExplicit = new URL(buildAppleMapsDirectionsUrl({ to, from, mode: 'driving' }));
    expect(appleExplicit.searchParams.get('saddr')).toBe('35.6812,139.7671');
    expect(appleExplicit.searchParams.get('dirflg')).toBe('d');
  });

  it('builds realistic straight-line offline estimates for walking and driving', () => {
    const from = { lat: 35.6812, lng: 139.7671 };
    const to = { lat: 35.658, lng: 139.7016 };
    const walk = buildOfflineEstimate(from, to, 'walking');
    const drive = buildOfflineEstimate(from, to, 'driving');

    expect(walk.isEstimate).toBe(true);
    expect(walk.distanceMeters).toBeCloseTo(haversineMeters(from.lat, from.lng, to.lat, to.lng) * 1.25, 1);
    expect(walk.durationSeconds).toBeGreaterThan(drive.durationSeconds);
    expect(walk.geometry.coordinates).toEqual([
      [from.lng, from.lat],
      [to.lng, to.lat]
    ]);
    expect(walk.steps).toHaveLength(2);
    expect(walk.steps[1].turnKind).toBe('arrive');
  });
});

describe('fetchDirections', () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = globalThis.localStorage;
  const originalNavigator = globalThis.navigator;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true
    });
    vi.restoreAllMocks();
  });

  it('returns offline estimate without fetching when navigator.onLine is false', async () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true
    });
    const spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;

    const route = await fetchDirections(
      { lat: 35.6812, lng: 139.7671 },
      { lat: 35.658, lng: 139.7016 },
      'walking'
    );

    expect(spy).not.toHaveBeenCalled();
    expect(route.isEstimate).toBe(true);
  });

  it('parses OSRM response, applies walking pace floor, and caches for later offline use', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          routes: [
            {
              distance: 1330,
              duration: 500, // unrealistically fast for walking -> floor is 1330 / 1.33 = 1000s
              geometry: {
                type: 'LineString',
                coordinates: [
                  [139.7671, 35.6812],
                  [139.7600, 35.6750]
                ]
              },
              legs: [
                {
                  steps: [
                    {
                      distance: 800,
                      name: 'Chuo Dori',
                      maneuver: { type: 'depart', modifier: 'south', location: [139.7671, 35.6812] }
                    },
                    {
                      distance: 530,
                      name: 'Harumi Dori',
                      maneuver: { type: 'turn', modifier: 'left', location: [139.762, 35.678] }
                    },
                    {
                      distance: 0,
                      maneuver: { type: 'arrive', location: [139.76, 35.675] }
                    }
                  ]
                }
              ]
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as unknown as typeof fetch;

    const from = { lat: 35.6812, lng: 139.7671 };
    const to = { lat: 35.675, lng: 139.76 };
    const online = await fetchDirections(from, to, 'walking');

    expect(online.isEstimate).toBe(false);
    expect(online.distanceMeters).toBe(1330);
    expect(online.durationSeconds).toBeCloseTo(1000, 1);
    expect(online.steps).toHaveLength(3);
    expect(online.steps[1].turnKind).toBe('left');
    expect(online.steps[2].turnKind).toBe('arrive');

    // Now go offline and verify the cached route is returned instead of an estimate
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true
    });
    const offlineCached = await fetchDirections(from, to, 'walking');
    expect(offlineCached.isEstimate).toBe(false);
    expect(offlineCached.steps).toHaveLength(3);
  });

  it('re-throws AbortError when the request is aborted', async () => {
    const abortErr = new DOMException('Aborted', 'AbortError');
    globalThis.fetch = vi.fn(async () => {
      throw abortErr;
    }) as unknown as typeof fetch;

    await expect(
      fetchDirections({ lat: 35.68, lng: 139.76 }, { lat: 35.66, lng: 139.7 }, 'driving')
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
