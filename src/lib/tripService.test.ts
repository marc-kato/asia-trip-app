import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import { clearOfflineData, loadCachedTrip, saveCachedTrip } from './offlineStore';
import {
  addTraveler,
  batchUpdateDayEntrySortOrder,
  batchUpdateItinerarySortOrder,
  fetchTripData,
  voteItineraryLocation
} from './tripService';

describe('fetchTripData offline & fallback safety', () => {
  beforeEach(async () => {
    await clearOfflineData();
  });

  it('never writes demo fallback data to IndexedDB when useRemote=true and no cache exists', async () => {
    const res = await fetchTripData(true, 'user-real-1');
    expect(res.data).toBeNull();
    expect(res.fromCache).toBe(true);
    expect(res.error).toBeTruthy();
    expect(await loadCachedTrip('user-real-1')).toBeNull();
  });

  it('returns cached trip only for matching owner userId when offline', async () => {
    const trip = createFallbackTripData();
    await saveCachedTrip(trip, 'user-real-1');

    const ownRes = await fetchTripData(true, 'user-real-1');
    expect(ownRes.data?.cities).toHaveLength(trip.cities.length);
    expect(ownRes.fromCache).toBe(true);

    const otherRes = await fetchTripData(true, 'user-real-2');
    expect(otherRes.data).toBeNull();
    expect(otherRes.error).toBeTruthy();
  });

  it('returns in-memory fallback demo data in local preview mode without persisting it to IndexedDB', async () => {
    const res = await fetchTripData(false);
    expect(res.data).not.toBeNull();
    expect(res.data?.cities.length).toBeGreaterThan(0);
    expect(await loadCachedTrip()).toBeNull();
  });
});

describe('batch sort-order updates', () => {
  beforeEach(async () => {
    await clearOfflineData();
  });

  it('batchUpdateItinerarySortOrder updates sort_order for targeted items and returns early on empty updates', async () => {
    const trip = createFallbackTripData();
    const emptyRes = await batchUpdateItinerarySortOrder([], trip, false);
    expect(emptyRes.nextData).toBe(trip);
    expect(emptyRes.error).toBeNull();

    const [first, second] = trip.itineraryItems;
    const res = await batchUpdateItinerarySortOrder(
      [
        { id: first.id, sort_order: 99 },
        { id: second.id, sort_order: 10 }
      ],
      trip,
      false
    );

    expect(res.error).toBeNull();
    expect(res.queued).toBe(false);
    expect(res.nextData.itineraryItems.find((it) => it.id === first.id)?.sort_order).toBe(99);
    expect(res.nextData.itineraryItems.find((it) => it.id === second.id)?.sort_order).toBe(10);
  });

  it('batchUpdateDayEntrySortOrder updates plans, flights, and travel days together', async () => {
    const trip = createFallbackTripData();
    const plan = trip.itineraryItems[0];
    const flight = trip.flights[0];
    const withTravelDay = {
      ...trip,
      travelDays: [
        {
          id: 501,
          day_date: '2027-03-04',
          time_label: '10:00 AM',
          title: 'Shinkansen to Kyoto',
          notes: null,
          icon: 'train' as const,
          scope: 'all' as const,
          traveler_ids: [],
          sort_order: 0,
          created_by: 1,
          updated_at: '2027-03-01T00:00:00Z'
        }
      ]
    };

    const res = await batchUpdateDayEntrySortOrder(
      [
        { kind: 'plan', id: plan.id, sort_order: 3 },
        { kind: 'flight', id: flight.id, sort_order: 1 },
        { kind: 'travel_day', id: 501, sort_order: 2 }
      ],
      withTravelDay,
      false
    );

    expect(res.error).toBeNull();
    expect(res.nextData.itineraryItems.find((it) => it.id === plan.id)?.sort_order).toBe(3);
    expect(res.nextData.flights.find((f) => f.id === flight.id)?.sort_order).toBe(1);
    expect(res.nextData.travelDays?.find((td) => td.id === 501)?.sort_order).toBe(2);
  });
});

describe('addTraveler', () => {
  beforeEach(async () => {
    await clearOfflineData();
  });

  it('adds a normalized traveler in local preview mode and rejects duplicates', async () => {
    const trip = createFallbackTripData();
    const initialCount = trip.travelers.length;

    const added = await addTraveler(
      {
        display_name: '  Kenji Sato ',
        initials: '',
        color: '#0284C7',
        role: 'editor',
        email: '  Kenji@Example.com '
      },
      trip,
      false
    );

    expect(added.error).toBeNull();
    expect(added.traveler).not.toBeNull();
    expect(added.traveler?.display_name).toBe('Kenji Sato');
    expect(added.traveler?.initials).toBe('KS');
    expect(added.traveler?.color).toBe('#0284c7');
    expect(added.traveler?.email).toBe('kenji@example.com');
    expect(added.nextData.travelers).toHaveLength(initialCount + 1);

    const dup = await addTraveler(
      {
        display_name: 'kenji sato',
        initials: 'KS',
        color: '#0f766e',
        role: 'viewer',
        email: null
      },
      added.nextData,
      false
    );
    expect(dup.traveler).toBeNull();
    expect(dup.error).toContain('already exists');
    expect(dup.nextData.travelers).toHaveLength(initialCount + 1);
  });
});

describe('voteItineraryLocation', () => {
  beforeEach(async () => {
    await clearOfflineData();
  });

  it('votes independently on each location in a multi-location plan and materializes legacy locations', async () => {
    const trip = createFallbackTripData();
    const baseItem = trip.itineraryItems[0];
    const barOptionsItem = {
      ...baseItem,
      id: 901,
      title: 'Bar Options',
      location_name: 'Bar One',
      lat: 22.19,
      lng: 113.54,
      locations: [
        { name: 'Bar One', lat: 22.19, lng: 113.54 },
        { name: 'Bar Two', lat: 22.20, lng: 113.55 }
      ]
    };
    const legacyItem = {
      ...baseItem,
      id: 902,
      title: 'Single Spot',
      location_name: 'Solo Cafe',
      lat: 22.21,
      lng: 113.56,
      locations: []
    };
    const seed = {
      ...trip,
      itineraryItems: [...trip.itineraryItems, barOptionsItem, legacyItem]
    };

    const r1 = await voteItineraryLocation(barOptionsItem, 1, 'up', 1, seed, false);
    expect(r1.error).toBeNull();
    const afterR1 = r1.nextData.itineraryItems.find((it) => it.id === 901)!;
    expect(afterR1.locations?.[0].up_ids).toBeUndefined();
    expect(afterR1.locations?.[1].up_ids).toEqual([1]);

    const r2 = await voteItineraryLocation(afterR1, 1, 'down', 1, r1.nextData, false);
    expect(r2.error).toBeNull();
    const afterR2 = r2.nextData.itineraryItems.find((it) => it.id === 901)!;
    expect(afterR2.locations?.[1].up_ids).toBeUndefined();
    expect(afterR2.locations?.[1].down_ids).toEqual([1]);

    const rLegacy = await voteItineraryLocation(legacyItem, 0, 'up', 2, r2.nextData, false);
    expect(rLegacy.error).toBeNull();
    const afterLegacy = rLegacy.nextData.itineraryItems.find((it) => it.id === 902)!;
    expect(afterLegacy.locations).toHaveLength(1);
    expect(afterLegacy.locations?.[0].name).toBe('Solo Cafe');
    expect(afterLegacy.locations?.[0].up_ids).toEqual([2]);
  });
});
