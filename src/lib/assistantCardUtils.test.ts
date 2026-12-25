import { describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import type { City } from '../data/types';
import {
  canCombinePendingPlanCards,
  combinePendingPlanCards,
  getPlanCityWarnings,
  removeLocationFromActionCard,
  restoreLocationToActionCard,
  splitGroupedPlanCard
} from './assistantCardUtils';
import type { ActionCardState } from './assistantService';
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

describe('hybrid recommendation card utilities', () => {
  const tripData = createFallbackTripData();
  const hkCityId = 2;

  const coaPlace = makePlace({
    id: 'gplaces-coa',
    googlePlaceId: 'ChIJCoaHK',
    name: 'COA',
    address: 'Central, Hong Kong',
    lat: 22.2836,
    lng: 114.1526,
    rating: 4.7
  });
  const ironFairiesPlace = makePlace({
    id: 'gplaces-iron',
    googlePlaceId: 'ChIJIronFairiesHK',
    name: 'The Iron Fairies',
    address: 'Hollywood Rd, Central, Hong Kong',
    lat: 22.2814,
    lng: 114.1544,
    rating: 4.5
  });
  const argoPlace = makePlace({
    id: 'gplaces-argo',
    googlePlaceId: 'ChIJArgoHK',
    name: 'ARGO',
    address: 'Four Seasons, Central, Hong Kong',
    lat: 22.2865,
    lng: 114.1569,
    rating: 4.6
  });

  function makeGroupedBarsCard(): ActionCardState {
    return {
      action: {
        id: 'act-lkf-1',
        tool: 'add_plan',
        tier: 'confirm',
        summary: 'Add "Lan Kwai Fong Bars" (3 locations)',
        args: {
          title: 'Lan Kwai Fong Bars',
          city_id: hkCityId,
          category: 'bars',
          status: 'idea',
          scope: 'all',
          locations: [
            { name: 'COA', note: 'Agave-focused craft cocktails' },
            { name: 'The Iron Fairies', note: 'Whimsical live jazz & cocktails' },
            { name: 'ARGO', note: 'Innovative spirits bar' }
          ]
        }
      },
      status: 'pending',
      resolvedPlaces: {
        coa: coaPlace,
        'the iron fairies': ironFairiesPlace,
        argo: argoPlace
      }
    };
  }

  it('removes and restores individual venues on a grouped card while preserving resolved places', () => {
    const initial = makeGroupedBarsCard();

    const afterRemove = removeLocationFromActionCard(initial, 'The Iron Fairies', tripData);
    expect(afterRemove).not.toBeNull();
    expect(afterRemove!.action.summary).toBe('Add "Lan Kwai Fong Bars" (2 locations)');
    expect(afterRemove!.action.args.locations).toEqual([
      { name: 'COA', note: 'Agave-focused craft cocktails' },
      { name: 'ARGO', note: 'Innovative spirits bar' }
    ]);
    expect(afterRemove!.dismissedLocations).toEqual([
      { name: 'The Iron Fairies', note: 'Whimsical live jazz & cocktails' }
    ]);

    // Removing down to 1 location populates resolvedPlace for the remaining venue
    const downToOne = removeLocationFromActionCard(afterRemove!, 'ARGO', tripData);
    expect(downToOne).not.toBeNull();
    expect(downToOne!.action.summary).toBe('Add "Lan Kwai Fong Bars"');
    expect(downToOne!.resolvedPlace).toEqual(coaPlace);

    // Refuses to remove the last remaining location (user should Cancel card instead)
    expect(removeLocationFromActionCard(downToOne!, 'COA', tripData)).toBeNull();

    // Restoring brings the venue back and preserves cached resolvedPlaces
    const restored = restoreLocationToActionCard(afterRemove!, 'The Iron Fairies', tripData);
    expect(restored).not.toBeNull();
    expect(restored!.action.summary).toBe('Add "Lan Kwai Fong Bars" (3 locations)');
    expect(restored!.dismissedLocations).toBeUndefined();
    expect(restored!.resolvedPlaces?.['the iron fairies']).toEqual(ironFairiesPlace);
  });

  it('supports removing a location from update_plan add_locations', () => {
    const updateCard: ActionCardState = {
      action: {
        id: 'act-upd-1',
        tool: 'update_plan',
        tier: 'confirm',
        summary: 'Add 2 locations to "Optional Sights & Nightlife"',
        args: {
          item_id: 4,
          add_locations: [
            { name: 'COA', note: 'Mezcal cocktails' },
            { name: 'ARGO', note: 'Innovative spirits' }
          ]
        }
      },
      status: 'pending'
    };

    const next = removeLocationFromActionCard(updateCard, 'ARGO', tripData);
    expect(next).not.toBeNull();
    expect(next!.action.args.add_locations).toEqual([{ name: 'COA', note: 'Mezcal cocktails' }]);
    expect(next!.dismissedLocations).toEqual([{ name: 'ARGO', note: 'Innovative spirits' }]);
  });

  it('splits a grouped plan card into separate cards and re-combines them preserving group title and places', () => {
    const grouped = makeGroupedBarsCard();
    const split = splitGroupedPlanCard(grouped, tripData);
    expect(split).not.toBeNull();
    expect(split).toHaveLength(3);

    expect(split![0].action.args.title).toBe('COA');
    expect(split![0].action.args.location_name).toBe('COA');
    expect(split![0].action.args.notes).toBe('Agave-focused craft cocktails');
    expect(split![0].action.args.city_id).toBe(hkCityId);
    expect(split![0].action.args.status).toBe('idea');
    expect(split![0].resolvedPlace).toEqual(coaPlace);
    expect(split![0].sourceGroupTitle).toBe('Lan Kwai Fong Bars');

    // Simulate user cancelling one split bar before combining the remaining two
    const withOneCancelled: ActionCardState[] = [
      split![0],
      { ...split![1], status: 'cancelled' },
      split![2]
    ];

    expect(canCombinePendingPlanCards(withOneCancelled)).toBe(true);
    const recombined = combinePendingPlanCards(withOneCancelled, tripData);
    expect(recombined).not.toBeNull();
    // Should contain 1 combined pending card + the 1 cancelled card left in place
    expect(recombined).toHaveLength(2);
    expect(recombined![0].status).toBe('pending');
    expect(recombined![0].action.args.title).toBe('Lan Kwai Fong Bars');
    expect(recombined![0].action.args.locations).toEqual([
      { name: 'COA', note: 'Agave-focused craft cocktails' },
      { name: 'ARGO', note: 'Innovative spirits bar' }
    ]);
    expect(recombined![0].resolvedPlaces?.coa).toEqual(coaPlace);
    expect(recombined![0].resolvedPlaces?.argo).toEqual(argoPlace);
    expect(recombined![1].status).toBe('cancelled');
  });

  it('does not allow combining pending plan cards from different cities', () => {
    const cards: ActionCardState[] = [
      {
        action: {
          id: 'act-1',
          tool: 'add_plan',
          tier: 'confirm',
          summary: 'Add "COA"',
          args: { title: 'COA', city_id: 2, category: 'bars', status: 'idea', location_name: 'COA' }
        },
        status: 'pending'
      },
      {
        action: {
          id: 'act-2',
          tool: 'add_plan',
          tier: 'confirm',
          summary: 'Add "Vida Rica Bar"',
          args: {
            title: 'Vida Rica Bar',
            city_id: 1,
            category: 'bars',
            status: 'idea',
            location_name: 'Vida Rica Bar'
          }
        },
        status: 'pending'
      }
    ];

    expect(canCombinePendingPlanCards(cards)).toBe(false);
    expect(combinePendingPlanCards(cards, tripData)).toBeNull();
  });
});
