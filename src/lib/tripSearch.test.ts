import { describe, expect, it } from 'vitest';
import { createFallbackTripData } from '../data/fallbackSeed';
import { searchTripData } from './tripSearch';

describe('searchTripData (offline global search)', () => {
  const trip = createFallbackTripData();

  it('returns empty results for blank queries', () => {
    expect(searchTripData(trip, '')).toEqual([]);
    expect(searchTripData(trip, '   ')).toEqual([]);
  });

  it('finds plans by title, multi-location spot names, and city', () => {
    // Matches a secondary location inside the multi-location Macau bar plan
    const barHits = searchTripData(trip, 'vida rica');
    expect(barHits.length).toBeGreaterThan(0);
    expect(barHits[0].kind).toBe('plan');
    expect(barHits[0].title).toBe('Speakeasies & Live Music');
    expect(barHits[0].cityName).toBe('Macau');
  });

  it('supports multi-token queries across stays, guest names, flights, and docs', () => {
    // Guest name + city matches stay
    const stayHits = searchTripData(trip, 'lumpini alex', { kind: 'stay' });
    expect(stayHits).toHaveLength(1);
    expect(stayHits[0].kind).toBe('stay');
    expect(stayHits[0].title).toBe('Lumpini Park Demo Hotel');

    // Flight number & seat lookup
    const flightHits = searchTripData(trip, 'DA101 maya');
    expect(flightHits).toHaveLength(1);
    expect(flightHits[0].kind).toBe('flight');
    expect(flightHits[0].title).toContain('SFO → HKG');

    // Visa lookup
    const docHits = searchTripData(trip, 'TDAC');
    expect(docHits.some((r) => r.kind === 'doc' && r.title.includes('TDAC'))).toBe(true);
  });

  it('ranks title matches above note matches', () => {
    const hits = searchTripData(trip, 'railway');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0].title.toLowerCase()).toContain('railway');
  });

  it('searches bus, boat/ferry, car rental, and train transport bookings', () => {
    const ferryHits = searchTripData(trip, 'cotai water jet', { kind: 'transport' });
    expect(ferryHits).toHaveLength(1);
    expect(ferryHits[0].kind).toBe('transport');
    expect(ferryHits[0].transport?.kind).toBe('boat');

    const rentalHits = searchTripData(trip, 'van rental', { kind: 'transport' });
    expect(rentalHits).toHaveLength(1);
    expect(rentalHits[0].transport?.kind).toBe('car_rental');

    const busHits = searchTripData(trip, 'hzmb bus', { kind: 'transport' });
    expect(busHits).toHaveLength(1);
    expect(busHits[0].transport?.kind).toBe('bus');
  });
});
