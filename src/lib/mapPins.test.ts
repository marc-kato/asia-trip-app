import { describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import type { CheckIn, ItineraryItem } from '../data/types';
import {
  buildCityMapPins,
  filterRecentCityCheckIns,
  formatTimeAgo,
  resolveActiveOrigin,
  resolveAutoBaseOrigin,
  sortPinsByDistance
} from './mapPins';

describe('mapPins pure helpers', () => {
  it('formats relative time strings across seconds, minutes, hours, and days', () => {
    const now = Date.parse('2027-03-01T12:00:00Z');
    expect(formatTimeAgo('2027-03-01T11:59:50Z', now)).toBe('just now');
    expect(formatTimeAgo('2027-03-01T11:35:00Z', now)).toBe('25m ago');
    expect(formatTimeAgo('2027-03-01T09:00:00Z', now)).toBe('3h ago');
    expect(formatTimeAgo('2027-02-27T12:00:00Z', now)).toBe('2d ago');
  });

  it('filters check-ins to current city (or global) within the last 24 hours', () => {
    const now = Date.parse('2027-03-02T12:00:00Z');
    const checkIns: CheckIn[] = [
      {
        traveler_id: 1,
        city_id: 1,
        place_name: 'Recent Here',
        lat: 35.68,
        lng: 139.76,
        status: 'here',
        note: null,
        updated_at: '2027-03-02T10:00:00Z'
      },
      {
        traveler_id: 2,
        city_id: 1,
        place_name: 'Stale CheckIn',
        lat: 35.68,
        lng: 139.76,
        status: 'here',
        note: null,
        updated_at: '2027-02-28T10:00:00Z'
      },
      {
        traveler_id: 3,
        city_id: 2,
        place_name: 'Other City',
        lat: 35.0,
        lng: 135.7,
        status: 'here',
        note: null,
        updated_at: '2027-03-02T11:00:00Z'
      }
    ];

    const recent = filterRecentCityCheckIns(checkIns, 1, now);
    expect(recent).toHaveLength(1);
    expect(recent[0].traveler_id).toBe(1);
  });

  it('builds hotel, multi-location itinerary, and check-in pins while sanitizing unsafe URLs', () => {
    const data = createFallbackTripData();
    const city = data.cities[0];
    const multiItem: ItineraryItem = {
      id: 777,
      city_id: city.id,
      item_date: '2027-03-02',
      time_label: '6:00 PM',
      sort_order: 1,
      title: 'Evening Food Crawl',
      category: 'food',
      status: 'confirmed',
      scope: 'all',
      traveler_ids: [],
      location_name: 'Spot A',
      lat: 35.66,
      lng: 139.7,
      locations: [
        { name: 'Spot A', lat: 35.66, lng: 139.7, url: 'javascript:alert(1)' },
        { name: 'Spot B', lat: 35.67, lng: 139.71, url: 'https://example.com/spot-b' }
      ],
      notes: 'Bring cash',
      url: 'https://example.com/fallback',
      created_by: 1,
      updated_at: '2027-03-01T00:00:00Z'
    };

    const pins = buildCityMapPins({
      cityId: city.id,
      stays: data.stays,
      items: [multiItem],
      cityCheckIns: [],
      travelers: data.travelers,
      currentTravelerId: data.travelers[0].id
    });

    const spotA = pins.find((p) => p.name === 'Spot A');
    const spotB = pins.find((p) => p.name === 'Spot B');
    expect(spotA?.kind).toBe('food');
    expect(spotA?.url).toBe('https://example.com/fallback'); // unsafe loc url rejected, fell back to safe item url
    expect(spotB?.url).toBe('https://example.com/spot-b');
  });

  it('resolves origin precedence (GPS > custom > saved pin > user hotel > city center) and sorts by distance', () => {
    const data = createFallbackTripData();
    const city = data.cities[0];
    const pins = buildCityMapPins({
      cityId: city.id,
      stays: data.stays,
      items: data.itineraryItems,
      cityCheckIns: [],
      travelers: data.travelers,
      currentTravelerId: data.travelers[0].id
    });

    const autoOrigin = resolveAutoBaseOrigin(pins, city);
    expect(autoOrigin.isFallbackCenter).toBe(false);

    const gpsOrigin = resolveActiveOrigin({
      useGpsOrigin: true,
      gpsCoords: { lat: 35.68, lng: 139.76 },
      savedOrigin: { type: 'auto' },
      pins,
      autoBaseOrigin: autoOrigin
    });
    expect(gpsOrigin.key).toBe('gps');

    const customOrigin = resolveActiveOrigin({
      useGpsOrigin: false,
      gpsCoords: null,
      savedOrigin: { type: 'custom', name: 'Tokyo Station', lat: 35.6812, lng: 139.7671 },
      pins,
      autoBaseOrigin: autoOrigin
    });
    expect(customOrigin.key).toBe('custom');
    expect(customOrigin.name).toBe('Tokyo Station');

    const sorted = sortPinsByDistance(pins, autoOrigin);
    expect(sorted[0].pin.key).toBe(autoOrigin.key);
    expect(sorted[0].dist).toBeNull();
    for (let i = 2; i < sorted.length; i++) {
      expect(sorted[i].dist!).toBeGreaterThanOrEqual(sorted[i - 1].dist!);
    }
  });
});
