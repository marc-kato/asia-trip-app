import { describe, expect, it } from 'vitest';
import { createFallbackTripData, type TripData } from '../data/fallbackSeed';
import type { CheckIn, City } from '../data/types';
import { mergeTripDataMutation } from './tripMerge';

function makeBase(): TripData {
  return createFallbackTripData();
}

describe('mergeTripDataMutation', () => {
  it('returns mutated directly when current is null or identical to base', () => {
    const base = makeBase();
    const mutated: TripData = {
      ...base,
      docs: base.docs.map((d, idx) => (idx === 0 ? { ...d, checked_by: [1] } : d))
    };

    expect(mergeTripDataMutation(base, mutated, null)).toBe(mutated);
    expect(mergeTripDataMutation(base, mutated, base)).toBe(mutated);
  });

  it('preserves overlapping RSVP toggles on two different itinerary items', () => {
    const base = makeBase();
    expect(base.itineraryItems.length).toBeGreaterThanOrEqual(2);
    const [first, second] = base.itineraryItems;

    const current: TripData = {
      ...base,
      itineraryItems: base.itineraryItems.map((it) =>
        it.id === first.id ? { ...it, rsvp_ids: [...(it.rsvp_ids ?? []), 1] } : it
      )
    };
    const mutated: TripData = {
      ...base,
      itineraryItems: base.itineraryItems.map((it) =>
        it.id === second.id ? { ...it, rsvp_ids: [...(it.rsvp_ids ?? []), 2] } : it
      )
    };

    const merged = mergeTripDataMutation(base, mutated, current);
    const mergedFirst = merged.itineraryItems.find((it) => it.id === first.id);
    const mergedSecond = merged.itineraryItems.find((it) => it.id === second.id);

    expect(mergedFirst?.rsvp_ids).toContain(1);
    expect(mergedSecond?.rsvp_ids).toContain(2);
  });

  it('preserves concurrent changes across different collections (docs vs stays)', () => {
    const base = makeBase();
    const firstDoc = base.docs[0];
    const firstStay = base.stays[0];

    const current: TripData = {
      ...base,
      docs: base.docs.map((d) => (d.id === firstDoc.id ? { ...d, title: 'Updated Doc Title' } : d))
    };
    const mutated: TripData = {
      ...base,
      stays: base.stays.map((s) => (s.id === firstStay.id ? { ...s, notes: 'Late checkout' } : s))
    };

    const merged = mergeTripDataMutation(base, mutated, current);
    expect(merged.docs.find((d) => d.id === firstDoc.id)?.title).toBe('Updated Doc Title');
    expect(merged.stays.find((s) => s.id === firstStay.id)?.notes).toBe('Late checkout');
  });

  it('applies deletions while preserving concurrent additions in the same collection', () => {
    const base = makeBase();
    const deletedId = base.itineraryItems[0].id;
    const concurrentAddition = {
      ...base.itineraryItems[0],
      id: 99999,
      title: 'Concurrent Night Market'
    };

    const current: TripData = {
      ...base,
      itineraryItems: [...base.itineraryItems, concurrentAddition]
    };
    const mutated: TripData = {
      ...base,
      itineraryItems: base.itineraryItems.filter((it) => it.id !== deletedId)
    };

    const merged = mergeTripDataMutation(base, mutated, current);
    expect(merged.itineraryItems.some((it) => it.id === deletedId)).toBe(false);
    expect(merged.itineraryItems.some((it) => it.id === 99999)).toBe(true);
  });

  it('re-sorts cities by start_date then sort_order when cities are mutated', () => {
    const base = makeBase();
    const earlierCity: City = {
      ...base.cities[0],
      id: 888,
      name: 'Seoul Pre-Trip',
      start_date: '2026-01-01',
      end_date: '2026-01-03',
      sort_order: 0
    };
    const current: TripData = {
      ...base,
      docs: [...base.docs]
    };
    const mutated: TripData = {
      ...base,
      cities: [...base.cities, earlierCity]
    };

    const merged = mergeTripDataMutation(base, mutated, current);
    expect(merged.cities[0].id).toBe(888);
  });

  it('merges check-ins per traveler_id without clobbering another traveler check-in', () => {
    const base: TripData = {
      ...makeBase(),
      checkIns: []
    };
    const checkInA: CheckIn = {
      traveler_id: 1,
      city_id: base.cities[0].id,
      place_name: 'Shibuya Crossing',
      lat: 35.6595,
      lng: 139.7004,
      status: 'here',
      note: null,
      updated_at: '2027-03-01T10:00:00Z'
    };
    const checkInB: CheckIn = {
      traveler_id: 2,
      city_id: base.cities[0].id,
      place_name: 'Senso-ji',
      lat: 35.7148,
      lng: 139.7967,
      status: 'here',
      note: 'By the gate',
      updated_at: '2027-03-01T10:01:00Z'
    };

    const current: TripData = { ...base, checkIns: [checkInA] };
    const mutated: TripData = { ...base, checkIns: [checkInB] };

    const merged = mergeTripDataMutation(base, mutated, current);
    expect(merged.checkIns).toHaveLength(2);
    expect(merged.checkIns?.find((c) => c.traveler_id === 1)?.place_name).toBe('Shibuya Crossing');
    expect(merged.checkIns?.find((c) => c.traveler_id === 2)?.place_name).toBe('Senso-ji');
  });

  it('keeps the newer lastSyncedAt timestamp', () => {
    const base: TripData = { ...makeBase(), lastSyncedAt: '2027-03-01T10:00:00.000Z' };
    const current: TripData = { ...base, lastSyncedAt: '2027-03-01T10:05:00.000Z' };
    const mutated: TripData = { ...base, lastSyncedAt: '2027-03-01T10:02:00.000Z' };

    const merged = mergeTripDataMutation(base, mutated, current);
    expect(merged.lastSyncedAt).toBe('2027-03-01T10:05:00.000Z');
  });

  it('merges concurrent transportBookings edits without clobbering stays', () => {
    const base = makeBase();
    const firstTransport = (base.transportBookings ?? [])[0];
    const firstStay = base.stays[0];

    const current: TripData = {
      ...base,
      stays: base.stays.map((s) => (s.id === firstStay.id ? { ...s, notes: 'Early check-in' } : s))
    };
    const mutated: TripData = {
      ...base,
      transportBookings: (base.transportBookings ?? []).map((tb) =>
        tb.id === firstTransport.id ? { ...tb, reference_no: 'NEW-REF-99' } : tb
      )
    };

    const merged = mergeTripDataMutation(base, mutated, current);
    expect(merged.stays.find((s) => s.id === firstStay.id)?.notes).toBe('Early check-in');
    expect(merged.transportBookings?.find((tb) => tb.id === firstTransport.id)?.reference_no).toBe(
      'NEW-REF-99'
    );
  });
});
