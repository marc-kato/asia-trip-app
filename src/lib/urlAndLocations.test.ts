import { describe, expect, it } from 'vitest';
import { applyLocationVote, buildLocationFields, normalizeItineraryLocations } from './itineraryLocations';
import { normalizeUserUrlInput, safeHttpUrl } from './url';

describe('safeHttpUrl & normalizeUserUrlInput', () => {
  it('accepts valid http and https links and rejects dangerous protocols', () => {
    expect(safeHttpUrl('https://example.com/path?a=1')).toBe('https://example.com/path?a=1');
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com/');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHttpUrl('ftp://files.example.com')).toBeNull();
  });

  it('prepends https:// for bare domains and rejects unsafe schemes', () => {
    expect(normalizeUserUrlInput('')).toEqual({ value: null, error: null });
    expect(normalizeUserUrlInput('example.com/tickets')).toEqual({
      value: 'https://example.com/tickets',
      error: null
    });
    expect(normalizeUserUrlInput('javascript:void(0)').error).not.toBeNull();
  });
});

describe('normalizeItineraryLocations & buildLocationFields', () => {
  it('sanitizes URLs, validates coordinates & Google Place IDs, and drops empty rows', () => {
    const normalized = normalizeItineraryLocations([
      { name: '   ', lat: null, lng: null },
      {
        name: 'Bar Leone',
        lat: 22.281,
        lng: 114.152,
        url: 'javascript:alert(1)',
        google_maps_uri: 'https://maps.google.com/?cid=456',
        google_place_id: 'ChIJvalidPlaceId12345',
        up_ids: [1, 2, 2, -5],
        down_ids: [2, 3]
      },
      {
        name: 'Bad Coords Spot',
        lat: 999,
        lng: 114.15,
        google_place_id: 'bad id with spaces!'
      }
    ]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0].url).toBeUndefined();
    expect(normalized[0].google_maps_uri).toBe('https://maps.google.com/?cid=456');
    expect(normalized[0].google_place_id).toBe('ChIJvalidPlaceId12345');
    expect(normalized[0].up_ids).toEqual([1, 2]);
    expect(normalized[0].down_ids).toEqual([3]);

    expect(normalized[1].lat).toBeNull();
    expect(normalized[1].lng).toBeNull();
    expect(normalized[1].google_place_id).toBeUndefined();

    const fields = buildLocationFields(normalized);
    expect(fields.location_name).toBe('Bar Leone');
    expect(fields.lat).toBe(22.281);
    expect(fields.lng).toBe(114.152);
  });

  it('toggles and switches thumbs up / thumbs down per location independently', () => {
    const initial = [
      { name: 'Bar A', lat: 22.19, lng: 113.54 },
      { name: 'Bar B', lat: 22.20, lng: 113.55 }
    ];

    // Traveler 1 votes up on Bar B
    const step1 = applyLocationVote(initial, 1, 1, 'up');
    expect(step1[0].up_ids).toBeUndefined();
    expect(step1[1].up_ids).toEqual([1]);
    expect(step1[1].down_ids).toBeUndefined();

    // Traveler 2 votes down on Bar B
    const step2 = applyLocationVote(step1, 1, 2, 'down');
    expect(step2[1].up_ids).toEqual([1]);
    expect(step2[1].down_ids).toEqual([2]);

    // Traveler 1 switches from up to down on Bar B
    const step3 = applyLocationVote(step2, 1, 1, 'down');
    expect(step3[1].up_ids).toBeUndefined();
    expect(step3[1].down_ids).toEqual([2, 1]);

    // Traveler 1 taps down again to clear their vote
    const step4 = applyLocationVote(step3, 1, 1, 'down');
    expect(step4[1].up_ids).toBeUndefined();
    expect(step4[1].down_ids).toEqual([2]);
  });
});
