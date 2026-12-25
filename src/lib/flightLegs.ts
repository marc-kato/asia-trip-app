import type { Flight, FlightLeg } from '../data/types';

export interface ParsedFlightRoute {
  from: string;
  to: string;
  via: string[];
}

export interface LayoverInfo {
  airportLabel: string;
  isAirportChange: boolean;
  minutes: number | null;
  durationLabel: string | null;
  isTight: boolean;
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11
};

export function parseFlightRoute(route: string): ParsedFlightRoute {
  const parts = route
    .split(/→|->/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return { from: route.trim(), to: '', via: [] };
  }
  return {
    from: parts[0],
    to: parts[parts.length - 1],
    via: parts.length > 2 ? parts.slice(1, -1) : []
  };
}

/**
 * Parses a user-entered flight number string like "CX873", "TG603 / TG570",
 * or "TG 603, TG 570" into up to 4 normalized flight codes (e.g. ["TG603", "TG570"]).
 */
export function parseFlightNumbersInput(raw: string): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const chunks = raw
    .split(/[/,;+&|\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const out: string[] = [];
  const seen = new Set<string>();

  for (const chunk of chunks) {
    // Allow "TG 603" or "TG603" or "3K 512" (2-3 char airline code + 1-4 digits + optional letter)
    const match = chunk.match(/\b([A-Za-z0-9]{2,3})\s*-?\s*(\d{1,4}[A-Za-z]?)\b/);
    if (!match) continue;
    const carrier = match[1].toUpperCase();
    // Carrier code must have at least one letter (reject pure numbers like "2027")
    if (!/[A-Z]/.test(carrier)) continue;
    const code = `${carrier}${match[2].toUpperCase()}`;
    if (seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= 4) break;
  }

  return out;
}

function cleanAirportCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[A-Za-z]{3}$/.test(trimmed)) return trimmed.toUpperCase();
  return trimmed.slice(0, 40);
}

function cleanOptionalText(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

export function normalizeFlightLegs(
  raw: ReadonlyArray<Partial<FlightLeg>> | null | undefined
): FlightLeg[] {
  if (!Array.isArray(raw)) return [];
  const result: FlightLeg[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const from_code = cleanAirportCode(entry.from_code);
    const to_code = cleanAirportCode(entry.to_code);
    const flight_no = cleanOptionalText(entry.flight_no, 24)?.toUpperCase() ?? null;
    const airline = cleanOptionalText(entry.airline, 80);
    const depart_label = typeof entry.depart_label === 'string' ? entry.depart_label.trim().slice(0, 80) : '';
    const arrive_label = typeof entry.arrive_label === 'string' ? entry.arrive_label.trim().slice(0, 80) : '';
    const depart_terminal = cleanOptionalText(entry.depart_terminal, 24);
    const arrive_terminal = cleanOptionalText(entry.arrive_terminal, 24);

    if (!from_code && !to_code && !flight_no && !depart_label && !arrive_label) continue;

    result.push({
      flight_no,
      airline,
      from_code,
      to_code,
      depart_label,
      arrive_label,
      ...(depart_terminal ? { depart_terminal } : {}),
      ...(arrive_terminal ? { arrive_terminal } : {})
    });
    if (result.length >= 6) break;
  }

  return result;
}

export function getFlightLegs(flight: Pick<Flight, 'legs'>): FlightLeg[] {
  return normalizeFlightLegs(flight.legs);
}

/**
 * Derives synced top-level summary fields (`route`, `flight_no`, `airline`,
 * `depart_label`, `arrive_label`) from structured legs so older views,
 * search, and Trip Overview stay automatically in sync.
 */
export function buildSummaryFromLegs(legs: ReadonlyArray<FlightLeg>): {
  route: string;
  flight_no: string | null;
  airline: string | null;
  depart_label: string;
  arrive_label: string;
} | null {
  const clean = normalizeFlightLegs(legs);
  if (clean.length === 0) return null;

  const routeSegments: string[] = [];
  for (let i = 0; i < clean.length; i += 1) {
    const leg = clean[i];
    if (i === 0) {
      if (leg.from_code) routeSegments.push(leg.from_code);
      if (leg.to_code) routeSegments.push(leg.to_code);
    } else {
      const prevTo = clean[i - 1].to_code.toUpperCase();
      const curFrom = leg.from_code.toUpperCase();
      if (curFrom && prevTo && curFrom !== prevTo) {
        // Open-jaw or airport change (e.g. BKK / DMK)
        routeSegments[routeSegments.length - 1] = `${routeSegments[routeSegments.length - 1]}/${leg.from_code}`;
      } else if (curFrom && !prevTo) {
        routeSegments.push(leg.from_code);
      }
      if (leg.to_code) routeSegments.push(leg.to_code);
    }
  }

  const flightNos = clean
    .map((l) => l.flight_no)
    .filter((v): v is string => Boolean(v));
  const airlines = Array.from(
    new Set(
      clean
        .map((l) => l.airline)
        .filter((v): v is string => Boolean(v))
    )
  );

  return {
    route: routeSegments.join(' → '),
    flight_no: flightNos.length > 0 ? flightNos.join(' / ') : null,
    airline: airlines.length > 0 ? airlines.join(' / ') : null,
    depart_label: clean[0].depart_label,
    arrive_label: clean[clean.length - 1].arrive_label
  };
}

interface ParsedLocalTimestamp {
  dayOffset: number | null;
  monthDayUtcMs: number | null;
  minutesOfDay: number;
}

function parseLabelTimestamp(label: string, baseYear: number): ParsedLocalTimestamp | null {
  if (!label || !label.trim()) return null;

  // Extract 12h or 24h clock time
  let minutesOfDay: number | null = null;
  const ampm = label.match(/\b(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)\b/i);
  if (ampm) {
    let hour = Number(ampm[1]);
    const min = Number(ampm[2]);
    const meridiem = ampm[3].toUpperCase();
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (meridiem === 'PM' && hour !== 12) hour += 12;
    minutesOfDay = hour * 60 + min;
  } else {
    const h24 = label.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (h24) {
      minutesOfDay = Number(h24[1]) * 60 + Number(h24[2]);
    }
  }

  if (minutesOfDay === null) return null;

  let dayOffset: number | null = null;
  const plusMatch = label.match(/\(\+(\d+)\)/);
  if (plusMatch) {
    const n = Number(plusMatch[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 5) dayOffset = n;
  }

  let monthDayUtcMs: number | null = null;
  const dateMatch = label.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/i
  );
  if (dateMatch) {
    const month = MONTH_INDEX[dateMatch[1].toLowerCase().slice(0, 3)];
    const day = Number(dateMatch[2]);
    if (month !== undefined && day >= 1 && day <= 31) {
      monthDayUtcMs = Date.UTC(baseYear, month, day);
    }
  }

  return { dayOffset, monthDayUtcMs, minutesOfDay };
}

export function formatLayoverDuration(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Computes layover info between two consecutive flight legs (local time at the connecting airport).
 */
export function computeLayoverBetweenLegs(
  prev: FlightLeg,
  next: FlightLeg,
  flightDateIso?: string
): LayoverInfo {
  const prevAirport = prev.to_code.trim();
  const nextAirport = next.from_code.trim();
  const isAirportChange =
    Boolean(prevAirport && nextAirport && prevAirport.toUpperCase() !== nextAirport.toUpperCase());
  const airportLabel = isAirportChange
    ? `${prevAirport} → ${nextAirport}`
    : prevAirport || nextAirport || 'Connection';

  const baseYear =
    flightDateIso && /^\d{4}-/.test(flightDateIso) ? Number(flightDateIso.slice(0, 4)) : 2027;
  const arr = parseLabelTimestamp(prev.arrive_label, baseYear);
  const dep = parseLabelTimestamp(next.depart_label, baseYear);

  let minutes: number | null = null;
  if (arr && dep) {
    if (arr.monthDayUtcMs !== null && dep.monthDayUtcMs !== null) {
      let dayDiff = Math.round((dep.monthDayUtcMs - arr.monthDayUtcMs) / 86400000);
      // Handle Dec -> Jan year rollover
      if (dayDiff < -300) dayDiff += 365;
      minutes = dayDiff * 1440 + (dep.minutesOfDay - arr.minutesOfDay);
    } else if (arr.dayOffset !== null || dep.dayOffset !== null) {
      const arrDay = arr.dayOffset ?? 0;
      const depDay = dep.dayOffset ?? arrDay;
      minutes = (depDay - arrDay) * 1440 + (dep.minutesOfDay - arr.minutesOfDay);
      if (minutes < 0 && dep.dayOffset === null) {
        minutes += 1440;
      }
    } else {
      minutes = dep.minutesOfDay - arr.minutesOfDay;
      if (minutes < 0) {
        // Overnight connection across midnight
        minutes += 1440;
      }
    }

    // Reject implausible negative or >36h gaps
    if (minutes < 0 || minutes > 36 * 60) {
      minutes = null;
    }
  }

  return {
    airportLabel,
    isAirportChange,
    minutes,
    durationLabel: minutes !== null ? formatLayoverDuration(minutes) : null,
    isTight: minutes !== null && minutes < 75
  };
}

/**
 * Builds a free Google Flight Status search link for a flight number (e.g. "TG603").
 */
export function getFlightStatusUrl(flightNo: string): string | null {
  const codes = parseFlightNumbersInput(flightNo);
  const first = codes[0];
  if (!first) return null;
  return `https://www.google.com/search?q=${encodeURIComponent(`${first} flight status`)}`;
}
