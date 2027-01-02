import { describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import type { ItineraryItem } from '../data/types';
import {
  buildCityMapPins,
  buildShortPinLabelMap,
  formatShortPinName,
  formatTimeAgo,
  isCoffeePlaceText,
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

  it('builds hotel and multi-location itinerary pins while sanitizing unsafe URLs', () => {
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
      travelers: data.travelers,
      currentTravelerId: data.travelers[0].id
    });

    const spotA = pins.find((p) => p.name === 'Spot A');
    const spotB = pins.find((p) => p.name === 'Spot B');
    expect(spotA?.kind).toBe('food');
    expect(spotA?.url).toBe('https://example.com/fallback'); // unsafe loc url rejected, fell back to safe item url
    expect(spotB?.url).toBe('https://example.com/spot-b');
  });

  it('distinguishes bars, explicit coffee items, and keyword-detected coffee spots from food', () => {
    expect(isCoffeePlaceText('Café Kitsuné')).toBe(true);
    expect(isCoffeePlaceText('Omotesando Koffee')).toBe(true);
    expect(isCoffeePlaceText('Best Matcha & Boba')).toBe(true);
    expect(isCoffeePlaceText('Wagyu Steakhouse')).toBe(false);

    const data = createFallbackTripData();
    const city = data.cities[0];
    const baseItem = {
      city_id: city.id,
      item_date: '2027-03-02',
      time_label: null,
      sort_order: 1,
      status: 'idea' as const,
      scope: 'all' as const,
      traveler_ids: [],
      notes: null,
      url: null,
      created_by: 1,
      updated_at: '2027-03-01T00:00:00Z'
    };

    const items: ItineraryItem[] = [
      {
        ...baseItem,
        id: 801,
        title: 'COA Cocktail Bar',
        category: 'bars',
        location_name: 'COA',
        lat: 22.28,
        lng: 114.15
      },
      {
        ...baseItem,
        id: 802,
        title: 'Kurasu',
        category: 'coffee',
        location_name: 'Kurasu',
        lat: 22.281,
        lng: 114.151
      },
      {
        ...baseItem,
        id: 803,
        title: 'Afternoon Pick-Me-Up',
        category: 'food',
        location_name: 'Café Kitsuné',
        lat: 22.282,
        lng: 114.152
      },
      {
        ...baseItem,
        id: 804,
        title: 'Lunch & Coffee',
        category: 'food',
        location_name: 'Ichiran Ramen',
        lat: 22.283,
        lng: 114.153,
        locations: [
          { name: 'Ichiran Ramen', lat: 22.283, lng: 114.153 },
          { name: '% Arabica Coffee', lat: 22.284, lng: 114.154 }
        ]
      },
      {
        ...baseItem,
        id: 805,
        title: 'Morning Coffee Crawl',
        category: 'food',
        location_name: 'Glitch',
        lat: 22.285,
        lng: 114.155,
        locations: [
          { name: 'Glitch', lat: 22.285, lng: 114.155 },
          { name: 'Fuglen', lat: 22.286, lng: 114.156 }
        ]
      }
    ];

    const pins = buildCityMapPins({
      cityId: city.id,
      stays: [],
      items,
      travelers: data.travelers,
      currentTravelerId: data.travelers[0].id
    });

    expect(pins.find((p) => p.name === 'COA')?.kind).toBe('bars');
    expect(pins.find((p) => p.name === 'Kurasu')?.kind).toBe('coffee');
    expect(pins.find((p) => p.name === 'Café Kitsuné')?.kind).toBe('coffee');
    expect(pins.find((p) => p.name === 'Ichiran Ramen')?.kind).toBe('food');
    expect(pins.find((p) => p.name === '% Arabica Coffee')?.kind).toBe('coffee');
    expect(pins.find((p) => p.name === 'Glitch')?.kind).toBe('coffee');
    expect(pins.find((p) => p.name === 'Fuglen')?.kind).toBe('coffee');
  });

  it('resolves origin precedence (GPS > custom > saved pin > user hotel > city center) and sorts by distance', () => {
    const data = createFallbackTripData();
    const city = data.cities[0];
    const pins = buildCityMapPins({
      cityId: city.id,
      stays: data.stays,
      items: data.itineraryItems,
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

  it('trims street addresses from full place labels while preserving normal names and disambiguating branches', () => {
    expect(formatShortPinName('Bakehouse, 5 Staunton St, Central, Hong Kong')).toBe('Bakehouse');
    expect(formatShortPinName('The St. Regis Macao, Estrada do Istmo, Cotai, Macao')).toBe(
      'The St. Regis Macao'
    );
    expect(formatShortPinName("Lord Stow's Bakery, 1 Rua do Tassara, Coloane, Macao")).toBe(
      "Lord Stow's Bakery"
    );
    expect(formatShortPinName('G/F, 11-15 Bridges St, Central, Hong Kong')).toBe(
      'G/F, 11-15 Bridges St'
    );
    expect(formatShortPinName('Dinner, Drinks')).toBe('Dinner, Drinks');
    expect(formatShortPinName("Ruins of St. Paul's")).toBe("Ruins of St. Paul's");

    const labels = buildShortPinLabelMap([
      { key: 'a', name: 'Bakehouse, 5 Staunton St, Central, Hong Kong' },
      { key: 'b', name: 'Bakehouse, 14 Tai Wong St East, Wan Chai, Hong Kong' },
      { key: 'c', name: 'Bar Leone, 11-15 Bridges St, Central, Hong Kong' }
    ]);

    expect(labels.get('a')).toBe('Bakehouse · Central');
    expect(labels.get('b')).toBe('Bakehouse · Wan Chai');
    expect(labels.get('c')).toBe('Bar Leone');
  });
});
