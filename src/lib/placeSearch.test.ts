import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { City } from '../data/types';
import {
  clearPlaceSearchCache,
  extractShortGoogleMapsUrl,
  parseCoordsFromText,
  parsePlaceFromText,
  searchPlaces
} from './placeSearch';

const TOKYO: City = {
  id: 1,
  slug: 'tokyo',
  name: 'Tokyo',
  country: 'Japan',
  start_date: '2027-03-01',
  end_date: '2027-03-06',
  center_lat: 35.6762,
  center_lng: 139.6503,
  sort_order: 1,
  scope: 'all',
  traveler_ids: [],
  transit_tips: null,
  exchange_tips: null
};

describe('parsePlaceFromText & parseCoordsFromText', () => {
  it('prefers exact !3d/!4d pin coordinates over @ viewport coordinates and decodes place name', () => {
    const url =
      'https://www.google.com/maps/place/Senso-ji+Temple/@35.7000,139.7800,15z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d35.7147651!4d139.7966553';
    const parsed = parsePlaceFromText(url);
    expect(parsed).toEqual({
      lat: 35.7147651,
      lng: 139.7966553,
      name: 'Senso-ji Temple'
    });
  });

  it('falls back to @lat,lng and query parameters when pin coords are absent', () => {
    expect(parseCoordsFromText('https://www.google.com/maps/@35.6595,139.7004,17z')).toEqual({
      lat: 35.6595,
      lng: 139.7004
    });
    expect(parseCoordsFromText('https://maps.google.com/?q=22.3193,114.1694')).toEqual({
      lat: 22.3193,
      lng: 114.1694
    });
    expect(parseCoordsFromText('  -33.8688, 151.2093  ')).toEqual({
      lat: -33.8688,
      lng: 151.2093
    });
  });

  it('ignores numeric-only place segments and rejects invalid coordinates', () => {
    const parsed = parsePlaceFromText('https://www.google.com/maps/place/35.6595,139.7004/@35.6595,139.7004,17z');
    expect(parsed).toEqual({ lat: 35.6595, lng: 139.7004, name: null });

    expect(parsePlaceFromText('95.1234, 139.7004')).toBeNull();
    expect(parsePlaceFromText('35.6595, 210.0000')).toBeNull();
    expect(parsePlaceFromText('Ramen near Shinjuku')).toBeNull();
  });
});

describe('extractShortGoogleMapsUrl', () => {
  it('extracts supported short Google Maps share URLs from pasted text', () => {
    expect(
      extractShortGoogleMapsUrl('Check out this spot https://maps.app.goo.gl/AbCdEf12345 tonight!')
    ).toBe('https://maps.app.goo.gl/AbCdEf12345');
    expect(extractShortGoogleMapsUrl('https://goo.gl/maps/XYZ987')).toBe('https://goo.gl/maps/XYZ987');
    expect(extractShortGoogleMapsUrl('https://www.google.com/maps/@35.6,139.7,15z')).toBeNull();
  });
});

describe('searchPlaces OSM fallback, deduplication, and caching', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearPlaceSearchCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns empty array for queries shorter than 2 characters', async () => {
    const spy = vi.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    expect(await searchPlaces('a', TOKYO)).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('deduplicates near-identical Photon and Nominatim places and caches subsequent lookups', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('photon.komoot.io')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [139.7004, 35.6595] },
                properties: {
                  osm_id: 1,
                  name: 'Ichiran Shibuya',
                  city: 'Tokyo',
                  country: 'Japan',
                  osm_key: 'amenity',
                  osm_value: 'restaurant'
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify([
            {
              place_id: 101,
              name: 'Ichiran Shibuya',
              display_name: 'Ichiran Shibuya, Shibuya, Tokyo, Japan',
              lat: '35.6596',
              lon: '139.7005',
              category: 'amenity',
              type: 'restaurant'
            },
            {
              place_id: 102,
              name: 'Ichiran Shinjuku',
              display_name: 'Ichiran Shinjuku, Shinjuku, Tokyo, Japan',
              lat: '35.6910',
              lon: '139.7010',
              category: 'amenity',
              type: 'restaurant'
            }
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const first = await searchPlaces('Ichiran', TOKYO);
    expect(first).toHaveLength(2);
    expect(first[0].name).toBe('Ichiran Shibuya');
    expect(first[0].suggestedCategory).toBe('food');
    expect(first[1].name).toBe('Ichiran Shinjuku');

    const callCountAfterFirst = fetchMock.mock.calls.length;
    const second = await searchPlaces('Ichiran', TOKYO);
    expect(second).toEqual(first);
    expect(fetchMock.mock.calls.length).toBe(callCountAfterFirst);
  });

  it('suggests coffee category for cafe places from OSM search', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('photon.komoot.io')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [139.701, 35.66] },
                properties: {
                  osm_id: 2,
                  name: 'Kurasu Shibuya',
                  city: 'Tokyo',
                  country: 'Japan',
                  osm_key: 'amenity',
                  osm_value: 'cafe'
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response('{}', { status: 404 });
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const results = await searchPlaces('Kurasu', TOKYO);
    expect(results).toHaveLength(1);
    expect(results[0].suggestedCategory).toBe('coffee');
  });
});
