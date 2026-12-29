import { describe, expect, it } from 'vitest';
import type { Flight, ItineraryItem, TransportBooking, TravelDay } from '../data/types';
import {
  CUSTOM_SORT_BASE,
  compareDayEntries,
  compareItineraryItems,
  computeReorderedDayEntryUpdates,
  computeReorderedDayUpdates,
  parseTimeSlot,
  tryParseTimeSlot,
  type DayEntry
} from './itinerarySort';
import { resolveDayTransitModes } from './transitMode';

function makeItem(overrides: Partial<ItineraryItem> = {}): ItineraryItem {
  return {
    id: 1,
    city_id: 1,
    item_date: '2027-01-07',
    time_label: null,
    sort_order: 0,
    title: 'Sample Plan',
    category: 'activity',
    status: 'confirmed',
    scope: 'all',
    traveler_ids: [],
    location_name: null,
    lat: null,
    lng: null,
    notes: null,
    url: null,
    created_by: 1,
    updated_at: '2027-01-01T00:00:00Z',
    ...overrides
  };
}

describe('tryParseTimeSlot & parseTimeSlot', () => {
  it('parses exact 12h, 24h, and fuzzy labels in chronological order', () => {
    const allDay = parseTimeSlot('All Day');
    const am8 = parseTimeSlot('8:00 AM');
    const morning = parseTimeSlot('Morning');
    const noon = parseTimeSlot('12:00');
    const afternoon = parseTimeSlot('Afternoon');
    const sunset = parseTimeSlot('Sunset');
    const pm7 = parseTimeSlot('7:00 PM');
    const night = parseTimeSlot('Night');
    const flexible = parseTimeSlot('Flexible');

    expect(allDay).toBe(0);
    expect(am8).toBeLessThan(morning);
    expect(morning).toBeLessThan(noon);
    expect(noon).toBeLessThan(afternoon);
    expect(afternoon).toBeLessThan(sunset);
    expect(sunset).toBeLessThan(pm7);
    expect(pm7).toBeLessThan(night);
    expect(night).toBeLessThan(flexible);
  });

  it('returns null from tryParseTimeSlot for empty or unknown strings', () => {
    expect(tryParseTimeSlot('')).toBeNull();
    expect(tryParseTimeSlot('Whenever')).toBeNull();
  });
});

describe('compareItineraryItems & computeReorderedDayUpdates', () => {
  it('sorts scheduled items chronologically and puts unscheduled items last', () => {
    const items = [
      makeItem({ id: 1, item_date: null, title: 'Anytime Idea' }),
      makeItem({ id: 2, item_date: '2027-01-07', time_label: '7:00 PM', title: 'Dinner' }),
      makeItem({ id: 3, item_date: '2027-01-07', time_label: '9:00 AM', title: 'Breakfast' }),
      makeItem({ id: 4, item_date: '2027-01-06', time_label: 'Evening', title: 'Arrival' })
    ];

    const sorted = [...items].sort(compareItineraryItems);
    expect(sorted.map((i) => i.id)).toEqual([4, 3, 2, 1]);
  });

  it('computes a single-row update when moving an item into open space', () => {
    const dayItems = [
      makeItem({ id: 1, time_label: '9:00 AM' }),
      makeItem({ id: 2, time_label: '12:00 PM' }),
      makeItem({ id: 3, time_label: '7:00 PM' })
    ];

    // Move Dinner (index 2) to top (index 0)
    const updates = computeReorderedDayUpdates(dayItems, 2, 0);
    expect(updates).toHaveLength(1);
    expect(updates[0].id).toBe(3);
    expect(updates[0].sort_order).toBeGreaterThanOrEqual(CUSTOM_SORT_BASE);

    const updated = dayItems
      .map((it) => {
        const u = updates.find((x) => x.id === it.id);
        return u ? { ...it, sort_order: u.sort_order } : it;
      })
      .sort(compareItineraryItems);
    expect(updated.map((i) => i.id)).toEqual([3, 1, 2]);
  });

  it('re-spaces monotonically when moving between items with identical time slots', () => {
    const dayItems = [
      makeItem({ id: 10, time_label: 'Afternoon' }),
      makeItem({ id: 11, time_label: 'Afternoon' }),
      makeItem({ id: 12, time_label: 'Afternoon' })
    ];

    // Move index 2 between index 0 and index 1 (both Afternoon = 8400, no gap between them)
    const updates = computeReorderedDayUpdates(dayItems, 2, 1);
    expect(updates.length).toBeGreaterThanOrEqual(2);

    const updated = dayItems
      .map((it) => {
        const u = updates.find((x) => x.id === it.id);
        return u ? { ...it, sort_order: u.sort_order } : it;
      })
      .sort(compareItineraryItems);
    expect(updated.map((i) => i.id)).toEqual([10, 12, 11]);
  });
});

describe('cross-table DayEntry sorting & reordering', () => {
  it('interleaves flights, travel days, and plans chronologically and reorders them', () => {
    const flight: Flight = {
      id: 1,
      route: 'HKG → VTE',
      flight_date: '2027-01-11',
      airline: 'Thai Airways',
      flight_no: 'TG603',
      depart_label: 'Mon Jan 11 · 8:00 AM',
      arrive_label: 'Mon Jan 11 · 1:05 PM',
      seats: [],
      baggage_note: null,
      notes: null,
      sort_order: 0
    };
    const travelDay: TravelDay = {
      id: 2,
      day_date: '2027-01-11',
      time_label: '1:30 PM',
      sort_order: 0,
      title: 'Hotel Check-in',
      notes: null,
      icon: 'car',
      scope: 'all',
      traveler_ids: [],
      created_by: 1,
      updated_at: '2027-01-01T00:00:00Z'
    };
    const plan = makeItem({ id: 3, item_date: '2027-01-11', time_label: '7:00 PM', title: 'Night Market' });

    const unsorted: DayEntry[] = [
      { kind: 'plan', id: 3, item: plan },
      { kind: 'flight', id: 1, flight },
      { kind: 'travel_day', id: 2, travelDay }
    ];
    const entries = unsorted.sort(compareDayEntries);

    expect(entries.map((e) => e.kind)).toEqual(['flight', 'travel_day', 'plan']);

    const updates = computeReorderedDayEntryUpdates(entries, 2, 1);
    expect(updates).toHaveLength(1);
    expect(updates[0].kind).toBe('plan');
    expect(updates[0].id).toBe(3);
  });

  it('interleaves booked transport entries chronologically, reorders them, and resolves calendar transit icons', () => {
    const train: TransportBooking = {
      id: 9,
      kind: 'train',
      city_id: 3,
      title: 'Vientiane → Luang Prabang',
      provider: 'Laos-China Railway',
      reference_no: 'C82',
      start_date: '2027-01-14',
      end_date: null,
      start_time_label: '12:00 PM',
      end_time_label: '2:00 PM',
      origin_label: 'Vientiane Station',
      destination_label: 'Luang Prabang Station',
      origin_lat: null,
      origin_lng: null,
      seat_or_vehicle: 'Car 4',
      traveler_ids: [],
      url: null,
      notes: null,
      sort_order: 0
    };
    const breakfast = makeItem({ id: 10, item_date: '2027-01-14', time_label: '8:30 AM', title: 'Breakfast' });
    const dinner = makeItem({ id: 11, item_date: '2027-01-14', time_label: '6:30 PM', title: 'Dinner' });

    const unsorted: DayEntry[] = [
      { kind: 'plan', id: 11, item: dinner },
      { kind: 'transport', id: 9, booking: train },
      { kind: 'plan', id: 10, item: breakfast }
    ];
    const entries = unsorted.sort(compareDayEntries);

    expect(entries.map((e) => e.kind)).toEqual(['plan', 'transport', 'plan']);
    expect(entries[0].id).toBe(10);
    expect(entries[1].id).toBe(9);
    expect(entries[2].id).toBe(11);

    const modes = resolveDayTransitModes({
      inFlightFlights: [],
      dayEntries: entries,
      headerTravelDay: null
    });
    expect(modes).toEqual(['train']);

    const updates = computeReorderedDayEntryUpdates(entries, 1, 0);
    expect(updates).toHaveLength(1);
    expect(updates[0].kind).toBe('transport');
    expect(updates[0].id).toBe(9);
    expect(updates[0].sort_order).toBeGreaterThanOrEqual(CUSTOM_SORT_BASE);
  });
});
