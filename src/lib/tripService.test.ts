import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import { clearOfflineData, loadCachedTrip, saveCachedTrip } from './offlineStore';
import { fetchTripData } from './tripService';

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
