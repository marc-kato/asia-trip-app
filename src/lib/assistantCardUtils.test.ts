import { describe, expect, it } from 'vitest';
import type { City } from '../data/types';
import { getPlanCityWarnings } from './assistantCardUtils';
import type { PlaceResult } from './placeSearch';

const MACAU: City = {
  id: 1,
  slug: 'macau',
  name: 'Macau',
  country: 'Macau SAR',
  start_date: '2027-01-04',
  end_date: '2027-01-06',
  center_lat: 22.1987,
  center_lng: 113.5439,
  sort_order: 1,
  transit_tips: null,
  exchange_tips: null
};

const BANGKOK: City = {
  id: 2,
  slug: 'bangkok',
  name: 'Bangkok',
  country: 'Thailand',
  start_date: '2027-01-17',
  end_date: '2027-01-21',
  center_lat: 13.7563,
  center_lng: 100.5018,
  sort_order: 2,
  transit_tips: null,
  exchange_tips: null
};

function makePlace(overrides: Partial<PlaceResult> = {}): PlaceResult {
  return {
    id: 'gplaces-test-1',
    googlePlaceId: 'ChIJTestPlace123456',
    name: 'Macallan Whisky Bar & Lounge',
    address: 'Galaxy Macau, Cotai',
    fullLabel: 'Macallan Whisky Bar & Lounge, Galaxy Macau, Cotai',
    lat: 22.1489,
    lng: 113.5533,
    suggestedCategory: 'bars',
    businessStatus: 'OPERATIONAL',
    source: 'google',
    ...overrides
  };
}

describe('getPlanCityWarnings — closed business verification', () => {
  it('flags permanently closed venues as an error warning before confirm', () => {
    const warnings = getPlanCityWarnings({
      cityId: MACAU.id,
      itemDate: '2027-01-05',
      locations: [{ name: 'Macallan Whisky Bar & Lounge' }],
      resolvedPlace: makePlace({ businessStatus: 'CLOSED_PERMANENTLY' }),
      cities: [MACAU, BANGKOK]
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBe('business_closed');
    expect(warnings[0].severity).toBe('error');
    expect(warnings[0].message).toContain('Macallan Whisky Bar & Lounge');
    expect(warnings[0].message).toContain('permanently closed');
  });

  it('flags temporarily closed venues as an error warning', () => {
    const warnings = getPlanCityWarnings({
      cityId: MACAU.id,
      itemDate: '2027-01-05',
      locations: [{ name: 'Vida Rica Bar' }],
      resolvedPlace: makePlace({
        name: 'Vida Rica Bar',
        businessStatus: 'CLOSED_TEMPORARILY'
      }),
      cities: [MACAU, BANGKOK]
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBe('business_closed');
    expect(warnings[0].severity).toBe('error');
    expect(warnings[0].message).toContain('temporarily closed');
  });

  it('does not warn when a venue is operational and matches the city/date', () => {
    const warnings = getPlanCityWarnings({
      cityId: MACAU.id,
      itemDate: '2027-01-05',
      locations: [{ name: 'Vida Rica Bar' }],
      resolvedPlace: makePlace({
        name: 'Vida Rica Bar',
        businessStatus: 'OPERATIONAL'
      }),
      cities: [MACAU, BANGKOK]
    });

    expect(warnings).toEqual([]);
  });

  it('still flags closed venues on trip-wide plans with cityId = null', () => {
    const warnings = getPlanCityWarnings({
      cityId: null,
      itemDate: null,
      locations: [{ name: 'Macallan Whisky Bar & Lounge' }],
      resolvedPlace: makePlace({ businessStatus: 'CLOSED_PERMANENTLY' }),
      cities: [MACAU, BANGKOK]
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0].kind).toBe('business_closed');
    expect(warnings[0].severity).toBe('error');
  });

  it('flags only closed stops on multi-location plans and orders them ahead of city warnings', () => {
    const openBar = makePlace({
      id: 'gplaces-open',
      googlePlaceId: 'ChIJOpenBar111111',
      name: 'Vida Rica Bar',
      businessStatus: 'OPERATIONAL'
    });
    const closedBar = makePlace({
      id: 'gplaces-closed',
      googlePlaceId: 'ChIJClosedBar22222',
      name: 'Macallan Whisky Bar & Lounge',
      businessStatus: 'CLOSED_PERMANENTLY'
    });

    const warnings = getPlanCityWarnings({
      cityId: MACAU.id,
      itemDate: '2027-01-18', // Bangkok dates -> triggers date_city_mismatch too
      locations: [
        { name: 'Vida Rica Bar' },
        { name: 'Macallan Whisky Bar & Lounge' }
      ],
      resolvedPlaces: {
        'vida rica bar': openBar,
        'macallan whisky bar & lounge': closedBar
      },
      cities: [MACAU, BANGKOK]
    });

    expect(warnings).toHaveLength(2);
    expect(warnings[0].kind).toBe('business_closed');
    expect(warnings[0].severity).toBe('error');
    expect(warnings[1].kind).toBe('date_city_mismatch');
    expect(warnings[1].severity).toBe('warning');
  });
});
