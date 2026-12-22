import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import {
  clearOfflineData,
  enqueueMutation,
  loadCachedTrip,
  loadPendingMutations,
  removeMutation,
  removeQueuedInsert,
  saveCachedTrip,
  updateQueuedInsertPayload
} from './offlineStore';

describe('offlineStore (IndexedDB snapshot & mutation queue)', () => {
  beforeEach(async () => {
    await clearOfflineData();
  });

  it('saves, loads, and clears the cached trip snapshot', async () => {
    expect(await loadCachedTrip()).toBeNull();
    const trip = createFallbackTripData();
    await saveCachedTrip(trip);

    const loaded = await loadCachedTrip();
    expect(loaded?.cities).toHaveLength(trip.cities.length);
    expect(loaded?.itineraryItems[0].title).toBe(trip.itineraryItems[0].title);

    await clearOfflineData();
    expect(await loadCachedTrip()).toBeNull();
  });

  it('orders queued mutations chronologically by createdAt', async () => {
    await enqueueMutation({
      id: 'm2',
      table: 'itinerary_items',
      action: 'update',
      rowId: 10,
      payload: { title: 'Second' },
      createdAt: '2027-01-06T10:00:02.000Z'
    });
    await enqueueMutation({
      id: 'm1',
      table: 'itinerary_items',
      action: 'insert',
      payload: { title: 'First' },
      tempId: -101,
      createdAt: '2027-01-06T10:00:01.000Z'
    });

    const pending = await loadPendingMutations();
    expect(pending.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('merges edits into a queued offline insert and removes offline-deleted inserts', async () => {
    await enqueueMutation({
      id: 'ins-1',
      table: 'itinerary_items',
      action: 'insert',
      payload: { title: 'Draft Lunch', status: 'idea' },
      tempId: -555,
      createdAt: '2027-01-06T12:00:00.000Z'
    });

    const patched = await updateQueuedInsertPayload('itinerary_items', -555, {
      title: 'Confirmed Lunch',
      status: 'confirmed'
    });
    expect(patched).toBe(true);

    const afterPatch = await loadPendingMutations();
    expect(afterPatch).toHaveLength(1);
    expect(afterPatch[0].action === 'insert' && afterPatch[0].payload.title).toBe('Confirmed Lunch');

    const removed = await removeQueuedInsert('itinerary_items', -555);
    expect(removed).toBe(true);
    expect(await loadPendingMutations()).toHaveLength(0);
  });

  it('removes individual mutations by id', async () => {
    await enqueueMutation({
      id: 'rsvp-1',
      table: 'itinerary_items',
      action: 'rpc_toggle_rsvp',
      rowId: 4,
      travelerId: 1,
      createdAt: '2027-01-06T12:00:00.000Z'
    });
    await removeMutation('rsvp-1');
    expect(await loadPendingMutations()).toHaveLength(0);
  });
});
