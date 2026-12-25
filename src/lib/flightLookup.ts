import type { FlightLeg } from '../data/types';
import { normalizeFlightLegs, parseFlightNumbersInput } from './flightLegs';
import { isSupabaseConfigured, supabase, supabaseKey, supabaseUrl } from './supabase';
import { safeHttpUrl } from './url';

export interface FlightLookupSource {
  title: string;
  uri: string;
}

export interface FlightLookupData {
  airline: string;
  flight_no: string;
  route: string;
  depart_label: string;
  arrive_label: string;
  legs: FlightLeg[];
  baggage_note?: string | null;
  note?: string | null;
}

export interface FlightLookupResponse {
  ok: boolean;
  flight?: FlightLookupData;
  usedGoogleSearch?: boolean;
  googleSearchFallback?: boolean;
  sources?: FlightLookupSource[];
  error?: string;
}

const LOOKUP_TIMEOUT_MS = 30_000;
const SESSION_TIMEOUT_MS = 5_000;

async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const result = await Promise.race([
      supabase.auth.getSession(),
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), SESSION_TIMEOUT_MS))
    ]);
    return result?.data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

function sanitizeSources(raw: unknown): FlightLookupSource[] {
  if (!Array.isArray(raw)) return [];
  const out: FlightLookupSource[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const uri = typeof obj.uri === 'string' ? safeHttpUrl(obj.uri) : null;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 90) : '';
    if (uri && title) out.push({ title, uri });
    if (out.length >= 4) break;
  }
  return out;
}

export async function lookupFlightByNumber(params: {
  flightNumbersInput: string;
  flightDate?: string;
  routeHint?: string;
}): Promise<FlightLookupResponse> {
  const flightNumbers = parseFlightNumbersInput(params.flightNumbersInput);
  if (flightNumbers.length === 0) {
    return {
      ok: false,
      error: 'Enter a flight # like CX873 or connecting flight #s like TG603 / TG570 first.'
    };
  }

  if (!navigator.onLine) {
    return {
      ok: false,
      error: 'You appear to be offline. Connect to the internet to auto-fill flight details.'
    };
  }

  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) {
    return {
      ok: false,
      error: 'Sign in with your Supabase traveler account to use Flight # Auto-fill.'
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, LOOKUP_TIMEOUT_MS);

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/trip-assistant`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey
      },
      body: JSON.stringify({
        mode: 'flight_lookup',
        flightNumbers,
        flightDate: params.flightDate?.trim() || undefined,
        routeHint: params.routeHint?.trim() || undefined
      })
    });

    if (res.status === 404) {
      return {
        ok: false,
        error: 'Deploy the updated trip-assistant Edge Function in Supabase to enable Flight # Auto-fill.'
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      configured?: boolean;
      found?: boolean;
      flight?: {
        airline?: unknown;
        flight_no?: unknown;
        route?: unknown;
        depart_label?: unknown;
        arrive_label?: unknown;
        legs?: unknown;
        baggage_note?: unknown;
        note?: unknown;
      };
      usedGoogleSearch?: boolean;
      googleSearchFallback?: boolean;
      sources?: unknown;
      error?: string;
    };

    if (json.configured === false) {
      return {
        ok: false,
        error: json.error || 'Trip Assistant / Gemini is not configured in Supabase yet.'
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        error: json.error || `Flight lookup failed (${res.status}). Please enter details manually.`
      };
    }

    const sources = sanitizeSources(json.sources);

    if (!json.found || !json.flight) {
      return {
        ok: false,
        usedGoogleSearch: json.usedGoogleSearch === true,
        googleSearchFallback: json.googleSearchFallback === true,
        sources,
        error:
          json.error ||
          `Could not find schedule details for ${flightNumbers.join(' / ')}. Please enter them manually.`
      };
    }

    const legs = normalizeFlightLegs(
      Array.isArray(json.flight.legs) ? (json.flight.legs as Partial<FlightLeg>[]) : []
    );

    const flight: FlightLookupData = {
      airline: typeof json.flight.airline === 'string' ? json.flight.airline.trim() : '',
      flight_no:
        typeof json.flight.flight_no === 'string' && json.flight.flight_no.trim()
          ? json.flight.flight_no.trim()
          : flightNumbers.join(' / '),
      route: typeof json.flight.route === 'string' ? json.flight.route.trim() : '',
      depart_label: typeof json.flight.depart_label === 'string' ? json.flight.depart_label.trim() : '',
      arrive_label: typeof json.flight.arrive_label === 'string' ? json.flight.arrive_label.trim() : '',
      legs,
      baggage_note:
        typeof json.flight.baggage_note === 'string' && json.flight.baggage_note.trim()
          ? json.flight.baggage_note.trim()
          : null,
      note:
        typeof json.flight.note === 'string' && json.flight.note.trim()
          ? json.flight.note.trim()
          : null
    };

    return {
      ok: true,
      flight,
      usedGoogleSearch: json.usedGoogleSearch === true,
      googleSearchFallback: json.googleSearchFallback === true,
      sources
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError' && timedOut) {
      return {
        ok: false,
        error: 'Flight lookup timed out. Please try again or enter details manually.'
      };
    }
    return {
      ok: false,
      error: 'Could not reach flight lookup service. Check your connection and try again.'
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}
