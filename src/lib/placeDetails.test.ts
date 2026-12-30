import { describe, expect, it } from 'vitest';
import {
  evaluatePlaceHoursForPlan,
  formatPriceLevel,
  formatPriceRange,
  getCachedTaxiLocalInfo,
  getTaxiDriverPhrase,
  parseTimeLabelMinutes,
  type GooglePlaceDetails
} from './placeDetails';

function makePlace(overrides: Partial<GooglePlaceDetails> = {}): GooglePlaceDetails {
  return {
    googlePlaceId: 'ChIJtestplaceid1234',
    displayName: 'Test Bar',
    formattedAddress: '123 Test St',
    googleMapsUri: 'https://maps.google.com/?cid=123',
    websiteUri: 'https://example.com',
    internationalPhoneNumber: null,
    businessStatus: 'OPERATIONAL',
    rating: 4.7,
    userRatingCount: 1200,
    priceLevel: 'PRICE_LEVEL_MODERATE',
    priceRange: null,
    regularOpeningHours: null,
    currentOpeningHours: null,
    editorialSummary: null,
    reservable: true,
    photoUri: null,
    photoAuthor: null,
    ...overrides
  };
}

describe('parseTimeLabelMinutes', () => {
  it('parses 12-hour and 24-hour times accurately', () => {
    expect(parseTimeLabelMinutes('6:30 PM')).toBe(18 * 60 + 30);
    expect(parseTimeLabelMinutes('12:00 AM')).toBe(0);
    expect(parseTimeLabelMinutes('12:15 PM')).toBe(12 * 60 + 15);
    expect(parseTimeLabelMinutes('9am')).toBe(9 * 60);
    expect(parseTimeLabelMinutes('18:45')).toBe(18 * 60 + 45);
    expect(parseTimeLabelMinutes('09:05 - 11:00')).toBe(9 * 60 + 5);
  });

  it('ignores non-time labels and plain numbers', () => {
    expect(parseTimeLabelMinutes('')).toBeNull();
    expect(parseTimeLabelMinutes('Evening')).toBeNull();
    expect(parseTimeLabelMinutes('Day 2')).toBeNull();
    expect(parseTimeLabelMinutes('25:00')).toBeNull();
  });
});

describe('formatPriceLevel & formatPriceRange', () => {
  it('formats Google price levels', () => {
    expect(formatPriceLevel('PRICE_LEVEL_FREE')).toBe('Free');
    expect(formatPriceLevel('PRICE_LEVEL_INEXPENSIVE')).toBe('$');
    expect(formatPriceLevel('PRICE_LEVEL_MODERATE')).toBe('$$');
    expect(formatPriceLevel('PRICE_LEVEL_VERY_EXPENSIVE')).toBe('$$$$');
    expect(formatPriceLevel(null)).toBeNull();
  });

  it('formats currency price ranges cleanly', () => {
    expect(
      formatPriceRange({
        startPrice: { currencyCode: 'HKD', amount: 100 },
        endPrice: { currencyCode: 'HKD', amount: 200 }
      })
    ).toBe('HK$100–200');

    expect(
      formatPriceRange({
        startPrice: { currencyCode: 'THB', amount: 300 },
        endPrice: null
      })
    ).toBe('฿300+');

    expect(
      formatPriceRange({
        startPrice: { currencyCode: 'USD', amount: 0 },
        endPrice: { currencyCode: 'USD', amount: 25 }
      })
    ).toBe('Up to $25');
  });
});

describe('evaluatePlaceHoursForPlan', () => {
  it('flags scheduled plans on a closed weekday', () => {
    // 2027-01-11 is a Monday (day 1)
    const place = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 2, hour: 17, minute: 0 }, close: { day: 2, hour: 23, minute: 0 } }],
        weekdayDescriptions: [
          'Monday: Closed',
          'Tuesday: 5:00 – 11:00 PM'
        ]
      }
    });

    const res = evaluatePlaceHoursForPlan(place, '2027-01-11', '7:00 PM', '2027-01-06');
    expect(res.isClosedDay).toBe(true);
    expect(res.timeConflict).toBe('Closed Mon');
    expect(res.dayLabel).toBe('Mon');
  });

  it('flags time conflicts outside regular opening periods and clears when open', () => {
    // 2027-01-12 is a Tuesday (day 2)
    const place = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 2, hour: 17, minute: 0 }, close: { day: 2, hour: 23, minute: 0 } }],
        weekdayDescriptions: ['Tuesday: 5:00 – 11:00 PM']
      }
    });

    const tooEarly = evaluatePlaceHoursForPlan(place, '2027-01-12', '2:00 PM', '2027-01-06');
    expect(tooEarly.timeConflict).toBe('May be closed at 2:00 PM');

    const whileOpen = evaluatePlaceHoursForPlan(place, '2027-01-12', '7:30 PM', '2027-01-06');
    expect(whileOpen.timeConflict).toBeNull();
  });

  it('handles overnight periods wrapping from Saturday night into Sunday morning', () => {
    // 2027-01-10 is Sunday (day 0)
    const bar = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 6, hour: 18, minute: 0 }, close: { day: 0, hour: 2, minute: 0 } }],
        weekdayDescriptions: ['Saturday: 6:00 PM – 2:00 AM', 'Sunday: 6:00 PM – 11:00 PM']
      }
    });

    const at1AmSun = evaluatePlaceHoursForPlan(bar, '2027-01-10', '1:00 AM', '2027-01-06');
    expect(at1AmSun.timeConflict).toBeNull();

    const at3AmSun = evaluatePlaceHoursForPlan(bar, '2027-01-10', '3:00 AM', '2027-01-06');
    expect(at3AmSun.timeConflict).toBe('May be closed at 3:00 AM');
  });

  it('handles 24/7 venues and business closure warnings', () => {
    const alwaysOpen = makePlace({
      businessStatus: 'CLOSED_TEMPORARILY',
      regularOpeningHours: {
        periods: [{ open: { day: 0, hour: 0, minute: 0 } }],
        weekdayDescriptions: ['Monday: Open 24 hours']
      }
    });

    const res = evaluatePlaceHoursForPlan(alwaysOpen, '2027-01-11', '3:00 AM', '2027-01-06');
    expect(res.businessStatusWarning).toBe('Temporarily closed');
    expect(res.timeConflict).toBeNull();
  });

  it('prefers currentOpeningHours when evaluating today', () => {
    const place = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 3, hour: 10, minute: 0 }, close: { day: 3, hour: 22, minute: 0 } }],
        weekdayDescriptions: ['Wednesday: 10:00 AM – 10:00 PM']
      },
      currentOpeningHours: {
        periods: [],
        weekdayDescriptions: ['Wednesday: Closed']
      }
    });

    // 2027-01-06 is Wednesday
    const res = evaluatePlaceHoursForPlan(place, '2027-01-06', '12:00 PM', '2027-01-06');
    expect(res.isUsingCurrentHours).toBe(true);
    expect(res.dayLabel).toBe('Today');
    expect(res.isClosedDay).toBe(true);
    expect(res.timeConflict).toBe('Closed Wed');
  });
});

describe('offline taxi driver phrases & cache lookup', () => {
  it('returns polite local-script driver phrases for trip languages', () => {
    expect(getTaxiDriverPhrase('zh-HK')?.local).toBeTruthy();
    expect(getTaxiDriverPhrase('lo')?.local).toBeTruthy();
    expect(getTaxiDriverPhrase('th')?.local).toBeTruthy();
    expect(getTaxiDriverPhrase(null)).toBeNull();
    expect(getTaxiDriverPhrase('unknown-lang')).toBeNull();
  });

  it('returns null safely for uncached taxi place lookups', () => {
    expect(getCachedTaxiLocalInfo('ChIJuncached', 'th')).toBeNull();
    expect(getCachedTaxiLocalInfo(null, 'th')).toBeNull();
  });
});
