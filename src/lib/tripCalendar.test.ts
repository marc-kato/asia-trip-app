import { describe, expect, it } from 'vitest';
import {
  groupTripDatesByMonth,
  resolveActiveCalendarMonthIndex
} from './tripCalendar';

function makeDateRange(startIso: string, endIso: string): string[] {
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const cur = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  const out: string[] = [];
  while (cur <= end) {
    out.push(
      `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}-${String(cur.getUTCDate()).padStart(2, '0')}`
    );
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

describe('groupTripDatesByMonth', () => {
  it('returns an empty list for empty or invalid dates', () => {
    expect(groupTripDatesByMonth([])).toEqual([]);
    expect(groupTripDatesByMonth(['not-a-date', '2027-02-30'])).toEqual([]);
  });

  it('builds a single padded Sun-Sat grid for a single-month trip', () => {
    const dates = makeDateRange('2027-01-04', '2027-01-21');
    const months = groupTripDatesByMonth(dates);

    expect(months).toHaveLength(1);
    expect(months[0].monthKey).toBe('2027-01');
    expect(months[0].monthLabel).toBe('January 2027');
    expect(months[0].shortRangeLabel).toBe('Jan 4 – 21');
    expect(months[0].dates).toHaveLength(18);
    // Jan 4, 2027 is Monday (1 leading null); Jan 21 is Thursday (2 trailing nulls)
    expect(months[0].cells).toHaveLength(21);
    expect(months[0].cells[0]).toBeNull();
    expect(months[0].cells[1]).toBe('2027-01-04');
    expect(months[0].cells[18]).toBe('2027-01-21');
    expect(months[0].cells[19]).toBeNull();
    expect(months[0].cells[20]).toBeNull();
  });

  it('splits multi-month trips into cleanly padded monthly groups', () => {
    const dates = makeDateRange('2027-01-04', '2027-03-28');
    const months = groupTripDatesByMonth(dates);

    expect(months.map((m) => m.monthKey)).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(months.map((m) => m.monthLabel)).toEqual([
      'January 2027',
      'February 2027',
      'March 2027'
    ]);
    expect(months.map((m) => m.shortRangeLabel)).toEqual([
      'Jan 4 – 31',
      'Feb 1 – 28',
      'Mar 1 – 28'
    ]);

    for (const m of months) {
      expect(m.cells.length % 7).toBe(0);
      const nonNull = m.cells.filter((c): c is string => c !== null);
      expect(nonNull).toEqual(m.dates);
    }
  });

  it('handles cross-year trips and single-day months', () => {
    const dates = makeDateRange('2026-12-31', '2027-01-05');
    const months = groupTripDatesByMonth(dates);

    expect(months).toHaveLength(2);
    expect(months[0].monthKey).toBe('2026-12');
    expect(months[0].monthLabel).toBe('December 2026');
    expect(months[0].shortRangeLabel).toBe('Dec 31');
    expect(months[0].cells).toHaveLength(7);
    expect(months[0].cells.filter(Boolean)).toEqual(['2026-12-31']);

    expect(months[1].monthKey).toBe('2027-01');
    expect(months[1].shortRangeLabel).toBe('Jan 1 – 5');
  });
});

describe('resolveActiveCalendarMonthIndex', () => {
  const months = groupTripDatesByMonth(makeDateRange('2027-01-04', '2027-03-28'));

  it('returns -1 when there are no months', () => {
    expect(resolveActiveCalendarMonthIndex([], null, '2027-01-10')).toBe(-1);
  });

  it('prefers the user-selected month when present in the active scope', () => {
    expect(resolveActiveCalendarMonthIndex(months, '2027-03', '2027-01-10')).toBe(2);
  });

  it('defaults to the month containing todayIso when no month is selected', () => {
    expect(resolveActiveCalendarMonthIndex(months, null, '2027-02-14')).toBe(1);
  });

  it('falls back to todayIso month when selectedMonthKey is outside the current scope', () => {
    expect(resolveActiveCalendarMonthIndex(months, '2026-12', '2027-02-14')).toBe(1);
  });

  it('falls back to the first month when todayIso is outside the trip', () => {
    expect(resolveActiveCalendarMonthIndex(months, null, '2026-12-30')).toBe(0);
    expect(resolveActiveCalendarMonthIndex(months, '2027-06', '2026-12-30')).toBe(0);
  });
});
