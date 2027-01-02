import { describe, expect, it } from 'vitest';
import type { City, ItineraryItem } from '../data/types';
import {
  evaluateLocationClosedToday,
  evaluateLocationHoursForPlan,
  evaluatePlaceHoursForPlan,
  evaluatePlanHoursSummary,
  formatPriceLevel,
  formatPriceRange,
  getCachedTaxiLocalInfo,
  getCityNowClock,
  getTaxiDriverPhrase,
  getTimeZoneForCity,
  parseClosedWeekdaysFromNote,
  parseTimeLabelMinutes,
  suggestOpenDatesForLocation,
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

  it('uses currentOpeningHours for holiday closures within the next 7 days, and regularOpeningHours further out', () => {
    const place = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 6, hour: 10, minute: 0 }, close: { day: 6, hour: 20, minute: 0 } }],
        weekdayDescriptions: ['Saturday: 10:00 AM – 8:00 PM']
      },
      currentOpeningHours: {
        periods: [],
        weekdayDescriptions: ['Saturday: Closed']
      }
    });

    // Today is Wed 2027-01-06; Sat 2027-01-09 is +3 days (within 7-day current window)
    const holidaySat = evaluatePlaceHoursForPlan(place, '2027-01-09', '1:00 PM', '2027-01-06');
    expect(holidaySat.isUsingCurrentHours).toBe(true);
    expect(holidaySat.dayLabel).toBe('Sat');
    expect(holidaySat.isClosedDay).toBe(true);
    expect(holidaySat.timeConflict).toBe('Closed Sat');

    // Sat 2027-01-16 is +10 days (beyond 7-day window -> uses regularOpeningHours)
    const nextWeekSat = evaluatePlaceHoursForPlan(place, '2027-01-16', '1:00 PM', '2027-01-06');
    expect(nextWeekSat.isUsingCurrentHours).toBe(false);
    expect(nextWeekSat.isClosedDay).toBe(false);
    expect(nextWeekSat.timeConflict).toBeNull();
  });
});

describe('parseClosedWeekdaysFromNote', () => {
  it('extracts single days, lists, and ranges from explicit closed clauses', () => {
    expect(parseClosedWeekdaysFromNote('Closed Mon')).toEqual([1]);
    expect(parseClosedWeekdaysFromNote('Closed on Mondays & Tuesdays')).toEqual([1, 2]);
    expect(parseClosedWeekdaysFromNote('10am-6pm (Closed Wednesday)')).toEqual([3]);
    expect(parseClosedWeekdaysFromNote('Closed Tue–Thu, open Fri–Mon 11am-9pm')).toEqual([2, 3, 4]);
    expect(parseClosedWeekdaysFromNote('Closed Sun/Mon')).toEqual([0, 1]);
    expect(parseClosedWeekdaysFromNote('Closed Sat-Mon')).toEqual([0, 1, 6]);
    expect(parseClosedWeekdaysFromNote('Closed Mon, Wed & Fri')).toEqual([1, 3, 5]);
  });

  it('avoids false positives on non-weekday closed notes and open hours', () => {
    expect(parseClosedWeekdaysFromNote('Open daily 9am–5pm')).toEqual([]);
    expect(parseClosedWeekdaysFromNote('Closed 2–5 PM for lunch break')).toEqual([]);
    expect(parseClosedWeekdaysFromNote('Closed on public holidays')).toEqual([]);
    expect(parseClosedWeekdaysFromNote('Last entry 4:30 PM')).toEqual([]);
    expect(parseClosedWeekdaysFromNote(null)).toEqual([]);
  });
});

describe('evaluateLocationHoursForPlan & suggestOpenDatesForLocation', () => {
  const sampleCity: City = {
    id: 1,
    slug: 'hong-kong',
    name: 'Hong Kong',
    country: 'Hong Kong',
    sort_order: 1,
    start_date: '2027-01-10', // Sun
    end_date: '2027-01-15', // Fri
    center_lat: 22.3193,
    center_lng: 114.1694,
    transit_tips: null,
    exchange_tips: null
  };

  it('flags closed days offline using hours_note when Google details are absent', () => {
    // 2027-01-11 is Monday
    const closedRes = evaluateLocationHoursForPlan({
      location: { hours_note: 'Closed Mon · Open 11am–9pm' },
      details: null,
      itemDate: '2027-01-11',
      timeLabel: '6:00 PM',
      todayIso: '2027-01-06'
    });
    expect(closedRes?.isClosedDay).toBe(true);
    expect(closedRes?.closedSource).toBe('note');
    expect(closedRes?.timeConflict).toBe('Closed Mon');

    // 2027-01-12 is Tuesday (open)
    const openRes = evaluateLocationHoursForPlan({
      location: { hours_note: 'Closed Mon · Open 11am–9pm' },
      details: null,
      itemDate: '2027-01-12',
      timeLabel: '6:00 PM',
      todayIso: '2027-01-06'
    });
    expect(openRes).toBeNull();
  });

  it('suggests up to 3 nearest open dates within the city stay chronologically', () => {
    const place = makePlace({
      regularOpeningHours: {
        periods: [
          { open: { day: 0, hour: 17, minute: 0 }, close: { day: 0, hour: 23, minute: 0 } },
          { open: { day: 2, hour: 17, minute: 0 }, close: { day: 2, hour: 23, minute: 0 } },
          { open: { day: 3, hour: 17, minute: 0 }, close: { day: 3, hour: 23, minute: 0 } },
          { open: { day: 4, hour: 17, minute: 0 }, close: { day: 4, hour: 23, minute: 0 } },
          { open: { day: 5, hour: 17, minute: 0 }, close: { day: 5, hour: 23, minute: 0 } }
        ],
        weekdayDescriptions: [
          'Monday: Closed',
          'Tuesday: 5:00 – 11:00 PM',
          'Wednesday: 5:00 – 11:00 PM',
          'Thursday: 5:00 – 11:00 PM',
          'Friday: 5:00 – 11:00 PM',
          'Saturday: Closed',
          'Sunday: 5:00 – 11:00 PM'
        ]
      }
    });

    // Scheduled on Mon 2027-01-11 (closed) -> nearest open days are Sun Jan 10, Tue Jan 12, Wed Jan 13
    const suggestions = suggestOpenDatesForLocation({
      details: place,
      city: sampleCity,
      excludeDate: '2027-01-11',
      todayIso: '2027-01-01',
      maxSuggestions: 3
    });
    expect(suggestions.map((s) => s.date)).toEqual(['2027-01-10', '2027-01-12', '2027-01-13']);
  });

  it('suggests open dates offline from hours_note alone', () => {
    const suggestions = suggestOpenDatesForLocation({
      details: null,
      hoursNote: 'Closed Mon & Tue',
      city: sampleCity,
      excludeDate: '2027-01-11',
      todayIso: '2027-01-01',
      maxSuggestions: 3
    });
    // Excludes Mon Jan 11 and Tue Jan 12 -> nearest open days are Sun Jan 10, Wed Jan 13, Thu Jan 14
    expect(suggestions.map((s) => s.date)).toEqual(['2027-01-10', '2027-01-13', '2027-01-14']);
  });
});

describe('evaluatePlanHoursSummary', () => {
  function makeItem(overrides: Partial<ItineraryItem> = {}): ItineraryItem {
    return {
      id: 1,
      city_id: 1,
      item_date: '2027-01-11', // Monday
      time_label: '7:00 PM',
      sort_order: 0,
      title: 'Cocktail Night',
      category: 'bars',
      status: 'confirmed',
      scope: 'all',
      traveler_ids: [],
      location_name: 'Bar Leone',
      lat: 22.28,
      lng: 114.15,
      locations: [
        {
          name: 'Bar Leone',
          lat: 22.28,
          lng: 114.15,
          google_place_id: 'ChIJbarleone'
        }
      ],
      notes: null,
      url: null,
      created_by: 1,
      updated_at: '2027-01-01T00:00:00Z',
      ...overrides
    };
  }

  const closedMonPlace = makePlace({
    googlePlaceId: 'ChIJbarleone',
    displayName: 'Bar Leone',
    regularOpeningHours: {
      periods: [{ open: { day: 2, hour: 17, minute: 0 }, close: { day: 2, hour: 23, minute: 0 } }],
      weekdayDescriptions: ['Monday: Closed', 'Tuesday: 5:00 – 11:00 PM']
    }
  });

  it('surfaces closed-day conflicts across collapsed spots on multi-location plans', () => {
    const item = makeItem({
      locations: [
        { name: 'Spot 1', lat: 22.28, lng: 114.15 },
        { name: 'Spot 2', lat: 22.28, lng: 114.15 },
        { name: 'Spot 3', lat: 22.28, lng: 114.15 },
        { name: 'Bar Leone', lat: 22.28, lng: 114.15, google_place_id: 'ChIJbarleone' }
      ]
    });

    const summary = evaluatePlanHoursSummary(item, { ChIJbarleone: closedMonPlace }, '2027-01-06');
    expect(summary.hasClosedDayConflict).toBe(true);
    expect(summary.primaryBadge).toEqual({ kind: 'closed_day', label: '1 spot closed Mon' });
    expect(summary.conflicts[0]?.spotIndex).toBe(3);
    expect(summary.conflicts[0]?.spotName).toBe('Bar Leone');
  });

  it('labels closed plans scheduled for today as "Closed today"', () => {
    const item = makeItem({ item_date: '2027-01-11' });
    const summary = evaluatePlanHoursSummary(item, { ChIJbarleone: closedMonPlace }, '2027-01-11');
    expect(summary.hasClosedDayConflict).toBe(true);
    expect(summary.primaryBadge).toEqual({ kind: 'closed_day', label: 'Closed today' });
  });

  it('flags Anytime ideas closed today separately from scheduled conflicts', () => {
    const item = makeItem({ item_date: null });
    const summary = evaluatePlanHoursSummary(item, { ChIJbarleone: closedMonPlace }, '2027-01-11');
    expect(summary.hasClosedDayConflict).toBe(false);
    expect(summary.hasClosedTodayUnscheduled).toBe(true);
    expect(summary.primaryBadge).toBeNull();
  });
});

describe('evaluateLocationClosedToday', () => {
  it('flags places closed all day today via Google hours, business status, or offline hours_note', () => {
    const closedMonPlace = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 2, hour: 17, minute: 0 }, close: { day: 2, hour: 23, minute: 0 } }],
        weekdayDescriptions: ['Monday: Closed', 'Tuesday: 5:00 – 11:00 PM']
      }
    });

    // 2027-01-11 is Monday
    expect(
      evaluateLocationClosedToday({ details: closedMonPlace, todayIso: '2027-01-11' })
    ).toEqual({
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_today',
      label: 'Closed today',
      shortLabel: 'Closed today',
      source: 'google'
    });

    // 2027-01-12 is Tuesday (open, no minute passed & no openNow flag -> neutral open)
    expect(
      evaluateLocationClosedToday({ details: closedMonPlace, todayIso: '2027-01-12' }).isClosed
    ).toBe(false);

    // Offline hours_note without Google details
    expect(
      evaluateLocationClosedToday({
        location: { hours_note: 'Closed Mon & Tue' },
        details: null,
        todayIso: '2027-01-12'
      })
    ).toEqual({
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_today',
      label: 'Closed today',
      shortLabel: 'Closed today',
      source: 'note'
    });

    // Permanently closed business status takes precedence
    const permClosed = makePlace({ businessStatus: 'CLOSED_PERMANENTLY' });
    expect(
      evaluateLocationClosedToday({ details: permClosed, todayIso: '2027-01-12' })
    ).toEqual({
      isClosed: true,
      isOpenNow: false,
      kind: 'business_closed',
      label: 'Permanently closed',
      shortLabel: 'Perm. closed',
      source: 'google'
    });
  });

  it('flags places closed right now due to store hours with next opening time, or Open now when open', () => {
    // 2027-01-12 is Tuesday (day 2), open 5:30 PM – 11:00 PM
    const dinnerSpot = makePlace({
      regularOpeningHours: {
        periods: [{ open: { day: 2, hour: 17, minute: 30 }, close: { day: 2, hour: 23, minute: 0 } }],
        weekdayDescriptions: ['Tuesday: 5:30 – 11:00 PM']
      }
    });

    // At 2:30 PM (14:30) -> Closed now · Opens 5:30 PM
    expect(
      evaluateLocationClosedToday({
        details: dinnerSpot,
        todayIso: '2027-01-12',
        currentMinuteOfDay: 14 * 60 + 30
      })
    ).toEqual({
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_now',
      label: 'Closed now · Opens 5:30 PM',
      shortLabel: 'Opens 5:30 PM',
      source: 'google'
    });

    // At 7:30 PM (19:30) -> Open now
    expect(
      evaluateLocationClosedToday({
        details: dinnerSpot,
        todayIso: '2027-01-12',
        currentMinuteOfDay: 19 * 60 + 30
      })
    ).toEqual({
      isClosed: false,
      isOpenNow: true,
      kind: null,
      label: 'Open now',
      shortLabel: null,
      source: 'google'
    });

    // At 11:30 PM (23:30) -> Closed now (already closed for the night)
    expect(
      evaluateLocationClosedToday({
        details: dinnerSpot,
        todayIso: '2027-01-12',
        currentMinuteOfDay: 23 * 60 + 30
      })
    ).toEqual({
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_now',
      label: 'Closed now',
      shortLabel: 'Closed now',
      source: 'google'
    });

    // Fallback to Google's server-computed openNow when currentMinuteOfDay is null
    const serverClosed = makePlace({
      currentOpeningHours: {
        openNow: false,
        periods: [],
        weekdayDescriptions: ['Tuesday: 8:00 AM – 6:00 PM']
      }
    });
    expect(
      evaluateLocationClosedToday({ details: serverClosed, todayIso: '2027-01-12' })
    ).toEqual({
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_now',
      label: 'Closed now',
      shortLabel: 'Closed now',
      source: 'google'
    });
  });

  it('resolves city timezones and computes local city clock accurately', () => {
    expect(getTimeZoneForCity({ name: 'Hong Kong', country: 'Hong Kong', slug: 'hong-kong' })).toBe(
      'Asia/Hong_Kong'
    );
    expect(getTimeZoneForCity({ name: 'Bangkok', country: 'Thailand', slug: 'bangkok' })).toBe(
      'Asia/Bangkok'
    );
    expect(getTimeZoneForCity({ name: 'Tokyo', country: 'Japan', slug: 'tokyo' })).toBe('Asia/Tokyo');
    expect(getTimeZoneForCity({ name: 'Paris', country: 'France', slug: 'paris' })).toBeNull();

    // 2027-01-11T06:30:00Z = 2027-01-11 14:30 in Hong Kong (UTC+8)
    const hkClock = getCityNowClock(
      { name: 'Hong Kong', country: 'Hong Kong', slug: 'hong-kong' },
      Date.UTC(2027, 0, 11, 6, 30, 0)
    );
    expect(hkClock.todayIso).toBe('2027-01-11');
    expect(hkClock.minuteOfDay).toBe(14 * 60 + 30);
    expect(hkClock.timeZone).toBe('Asia/Hong_Kong');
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
