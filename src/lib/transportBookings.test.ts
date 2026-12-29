import { describe, expect, it } from 'vitest';
import { FALLBACK_CITIES } from '../data/fallbackSeed';
import type { TransportBooking } from '../data/types';
import {
  bookingAppliesToTraveler,
  bookingMatchesCity,
  compareTransportBookings,
  getBookingSpanDays
} from './transportBookings';

function makeBooking(overrides: Partial<TransportBooking>): TransportBooking {
  return {
    id: 1,
    kind: 'bus',
    city_id: null,
    title: 'Sample Transfer',
    provider: null,
    reference_no: null,
    start_date: '2027-01-10',
    end_date: null,
    start_time_label: null,
    end_time_label: null,
    origin_label: null,
    destination_label: null,
    origin_lat: null,
    origin_lng: null,
    seat_or_vehicle: null,
    traveler_ids: [],
    url: null,
    notes: null,
    sort_order: 0,
    ...overrides
  };
}

describe('transportBookings helpers', () => {
  it('sorts bookings chronologically by start_date and start_time_label', () => {
    const late = makeBooking({ id: 1, start_date: '2027-01-08', start_time_label: '3:30 PM' });
    const early = makeBooking({ id: 2, start_date: '2027-01-08', start_time_label: '8:15 AM' });
    const prevDay = makeBooking({ id: 3, start_date: '2027-01-06', start_time_label: '11:00 PM' });

    const sorted = [late, prevDay, early].sort(compareTransportBookings);
    expect(sorted.map((b) => b.id)).toEqual([3, 2, 1]);
  });

  it('treats empty traveler_ids as whole-group and non-empty as scoped', () => {
    const groupBus = makeBooking({ traveler_ids: [] });
    const subsetRental = makeBooking({ kind: 'car_rental', traveler_ids: [1, 3] });

    expect(bookingAppliesToTraveler(groupBus, 5)).toBe(true);
    expect(bookingAppliesToTraveler(subsetRental, 1)).toBe(true);
    expect(bookingAppliesToTraveler(subsetRental, 2)).toBe(false);
  });

  it('matches a booking to a city via explicit city_id or text mention', () => {
    const macau = FALLBACK_CITIES.find((c) => c.slug === 'macau')!;
    const hongKong = FALLBACK_CITIES.find((c) => c.slug === 'hong-kong')!;
    const bangkok = FALLBACK_CITIES.find((c) => c.slug === 'bangkok')!;

    const ferry = makeBooking({
      kind: 'boat',
      city_id: macau.id,
      title: 'Hong Kong → Macau Ferry',
      origin_label: 'Sheung Wan Terminal',
      destination_label: 'Taipa Ferry Terminal'
    });

    expect(bookingMatchesCity(ferry, macau)).toBe(true);
    expect(bookingMatchesCity(ferry, hongKong)).toBe(true);
    expect(bookingMatchesCity(ferry, bangkok)).toBe(false);
  });

  it('computes rental day span cleanly and rejects invalid ranges', () => {
    expect(getBookingSpanDays('2027-01-19', '2027-01-22')).toBe(3);
    expect(getBookingSpanDays('2027-01-19', '2027-01-19')).toBe(1);
    expect(getBookingSpanDays('2027-01-19', '2027-01-18')).toBeNull();
    expect(getBookingSpanDays('2027-01-19', null)).toBeNull();
  });
});
