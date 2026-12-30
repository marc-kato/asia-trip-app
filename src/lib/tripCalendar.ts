export interface CalendarMonthGroup {
  monthKey: string;
  monthLabel: string;
  shortRangeLabel: string;
  dates: string[];
  cells: Array<string | null>;
}

function isValidIsoDate(iso: string | null | undefined): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function buildIso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Group sorted trip ISO dates by calendar month (YYYY-MM) and build a 7-column
 * Sun–Sat grid for each month spanning only the weeks containing trip dates.
 */
export function groupTripDatesByMonth(tripDates: string[]): CalendarMonthGroup[] {
  const validDates = tripDates.filter(isValidIsoDate).sort();
  if (validDates.length === 0) return [];

  const grouped = new Map<string, string[]>();
  for (const iso of validDates) {
    const monthKey = iso.slice(0, 7);
    const list = grouped.get(monthKey);
    if (list) {
      if (list[list.length - 1] !== iso) list.push(iso);
    } else {
      grouped.set(monthKey, [iso]);
    }
  }

  const months: CalendarMonthGroup[] = [];
  for (const [monthKey, dates] of grouped.entries()) {
    const [year, month] = monthKey.split('-').map(Number);
    const firstDayNum = Number(dates[0].slice(8, 10));
    const lastDayNum = Number(dates[dates.length - 1].slice(8, 10));

    const firstDt = new Date(Date.UTC(year, month - 1, firstDayNum));
    const lastDt = new Date(Date.UTC(year, month - 1, lastDayNum));

    const monthLabel = firstDt.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC'
    });
    const shortMonth = firstDt.toLocaleDateString('en-US', {
      month: 'short',
      timeZone: 'UTC'
    });
    const shortRangeLabel =
      firstDayNum === lastDayNum
        ? `${shortMonth} ${firstDayNum}`
        : `${shortMonth} ${firstDayNum} – ${lastDayNum}`;

    const dateSet = new Set(dates);
    const firstDow = firstDt.getUTCDay();
    const lastDow = lastDt.getUTCDay();

    const cells: Array<string | null> = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let day = firstDayNum; day <= lastDayNum; day++) {
      const iso = buildIso(year, month, day);
      cells.push(dateSet.has(iso) ? iso : null);
    }
    for (let i = lastDow + 1; i < 7; i++) cells.push(null);

    months.push({
      monthKey,
      monthLabel,
      shortRangeLabel,
      dates,
      cells
    });
  }

  return months;
}

/**
 * Pick the active calendar month index:
 * 1. Honor the user's selectedMonthKey if it exists in the current trip scope.
 * 2. Otherwise default to the month containing todayIso if today is part of the trip.
 * 3. Otherwise default to the first month of the trip (index 0).
 */
export function resolveActiveCalendarMonthIndex(
  months: CalendarMonthGroup[],
  selectedMonthKey: string | null,
  todayIso: string
): number {
  if (months.length === 0) return -1;

  if (selectedMonthKey) {
    const selectedIdx = months.findIndex((m) => m.monthKey === selectedMonthKey);
    if (selectedIdx !== -1) return selectedIdx;
  }

  if (isValidIsoDate(todayIso)) {
    const todayIdx = months.findIndex((m) => m.dates.includes(todayIso));
    if (todayIdx !== -1) return todayIdx;
  }

  return 0;
}
