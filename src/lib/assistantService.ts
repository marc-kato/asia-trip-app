import type { TripData } from '../data/fallbackSeed';
import type { City, ItineraryLocation } from '../data/types';
import { getCheckInState } from './checkIns';
import { getItemLocations } from './itineraryLocations';
import { searchPlaces, type PlaceResult } from './placeSearch';
import { isSupabaseConfigured, supabase, supabaseKey, supabaseUrl } from './supabase';
import type { CapturedVoiceClip } from './voiceInput';

export type AssistantActionTier = 'auto' | 'confirm';

export type AssistantToolName =
  | 'toggle_rsvp'
  | 'toggle_doc_check'
  | 'add_shopping_item'
  | 'delete_shopping_item'
  | 'check_in'
  | 'clear_check_in'
  | 'navigate_app'
  | 'add_plan'
  | 'update_plan'
  | 'delete_plan'
  | 'save_travel_day'
  | 'save_transport_booking'
  | 'delete_transport_booking';

export interface AssistantLocationInput {
  name: string;
  note?: string;
}

export interface AssistantAction {
  id: string;
  tool: AssistantToolName | string;
  tier: AssistantActionTier;
  summary: string;
  args: Record<string, unknown>;
}

export type ActionCardStatus = 'pending' | 'applying' | 'applied' | 'cancelled' | 'undone' | 'error';

export interface ActionCardState {
  action: AssistantAction;
  status: ActionCardStatus;
  detailText?: string;
  errorMessage?: string;
  resolvedPlace?: PlaceResult | null;
  resolvedPlaces?: Record<string, PlaceResult>;
  dismissedLocations?: AssistantLocationInput[];
  sourceGroupTitle?: string;
  undoLabel?: string;
  undoFn?: () => Promise<string | null>;
  savedItemId?: number;
  savedTravelDayId?: number;
  savedTransportBookingId?: number;
}

export function extractLocationInputs(raw: unknown): AssistantLocationInput[] {
  if (!Array.isArray(raw)) return [];
  const result: AssistantLocationInput[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    let name = '';
    let note: string | undefined;
    if (typeof entry === 'string') {
      name = entry.trim();
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      const rawName = obj.name ?? obj.location_name ?? obj.place_name;
      const rawNote = obj.note ?? obj.notes;
      if (typeof rawName === 'string') name = rawName.trim();
      if (typeof rawNote === 'string' && rawNote.trim()) note = rawNote.trim();
    }
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(note ? { name, note } : { name });
  }

  return result;
}

export function getActionLocationInputs(action: AssistantAction): AssistantLocationInput[] {
  const args = action.args;
  if (action.tool === 'add_plan') {
    const fromArray = extractLocationInputs(args.locations);
    if (fromArray.length > 0) return fromArray;
    if (typeof args.location_name === 'string' && args.location_name.trim()) {
      return [{ name: args.location_name.trim() }];
    }
    return [];
  }
  if (action.tool === 'update_plan') {
    const fromAdd = extractLocationInputs(args.add_locations);
    if (fromAdd.length > 0) return fromAdd;
    const fromReplace = extractLocationInputs(args.locations);
    if (fromReplace.length > 0) return fromReplace;
    if (typeof args.location_name === 'string' && args.location_name.trim()) {
      return [{ name: args.location_name.trim() }];
    }
    return [];
  }
  return [];
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface SearchSuggestionLink {
  label: string;
  uri: string;
}

export interface AssistantVerificationMeta {
  usedPlacesSearch: boolean;
  usedGoogleSearch: boolean;
  googleSearchFallback?: boolean;
  sources?: GroundingSource[];
  searchSuggestions?: SearchSuggestionLink[];
}

export interface AssistantHistoryTurn {
  role: 'user' | 'model';
  text: string;
}

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  actions?: ActionCardState[];
  verification?: AssistantVerificationMeta;
  error?: boolean;
  setupHint?: boolean;
}

export interface AssistantApiResponse {
  configured: boolean;
  model?: string;
  reply: string;
  actions: AssistantAction[];
  verification?: AssistantVerificationMeta;
  error?: string;
  notDeployed?: boolean;
}

function truncateText(val: string | null | undefined, maxLen: number): string | undefined {
  if (!val) return undefined;
  const clean = val.trim();
  if (!clean) return undefined;
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

/**
 * Serializes TripData into a compact, token-efficient snapshot for Gemini
 * while keeping exact IDs, dates, times, statuses, RSVPs, check-ins, and checklists.
 */
export function buildCompactTripContext(
  tripData: TripData,
  meta: {
    todayIso: string;
    activeCityId: number | null;
    activeTab: string;
    currentTravelerId: number;
  }
): Record<string, unknown> {
  return {
    todayIso: meta.todayIso,
    activeTab: meta.activeTab,
    activeCityId: meta.activeCityId,
    currentTravelerId: meta.currentTravelerId,
    travelers: tripData.travelers.map((t) => ({
      id: t.id,
      name: t.display_name,
      role: t.role
    })),
    cities: tripData.cities.map((c) => ({
      id: c.id,
      name: c.name,
      country: c.country,
      start_date: c.start_date,
      end_date: c.end_date,
      lat: c.center_lat,
      lng: c.center_lng,
      scope: c.scope ?? 'all',
      ...(c.scope === 'individual' ? { traveler_ids: c.traveler_ids ?? [] } : {})
    })),
    stays: tripData.stays.map((s) => ({
      id: s.id,
      city_id: s.city_id,
      name: s.name,
      address: truncateText(s.address, 120),
      check_in: s.check_in,
      check_out: s.check_out,
      traveler_ids: s.traveler_ids,
      notes: truncateText(s.notes, 140)
    })),
    flights: tripData.flights.map((f) => ({
      id: f.id,
      date: f.flight_date,
      route: f.route,
      airline: f.airline,
      flight_no: f.flight_no,
      depart: f.depart_label,
      arrive: f.arrive_label,
      seats: f.seats,
      baggage: truncateText(f.baggage_note, 100),
      notes: truncateText(f.notes, 140)
    })),
    transportBookings: (tripData.transportBookings ?? []).map((tb) => ({
      id: tb.id,
      kind: tb.kind,
      city_id: tb.city_id,
      title: tb.title,
      provider: tb.provider,
      reference_no: tb.reference_no,
      start_date: tb.start_date,
      end_date: tb.end_date,
      start_time: tb.start_time_label,
      end_time: tb.end_time_label,
      origin: truncateText(tb.origin_label, 120),
      destination: truncateText(tb.destination_label, 120),
      seat_or_vehicle: truncateText(tb.seat_or_vehicle, 100),
      traveler_ids: tb.traveler_ids,
      notes: truncateText(tb.notes, 140)
    })),
    itineraryItems: tripData.itineraryItems.map((it) => {
      const locs = getItemLocations(it);
      return {
        id: it.id,
        city_id: it.city_id,
        date: it.item_date,
        time: it.time_label,
        title: it.title,
        category: it.category,
        ...(it.transit_mode ? { transit_mode: it.transit_mode } : {}),
        status: it.status,
        scope: it.scope,
        ...(it.scope === 'individual' ? { traveler_ids: it.traveler_ids } : {}),
        ...(locs.length > 0
          ? { locations: locs.map((l) => (l.note ? `${l.name} (${l.note})` : l.name)) }
          : {}),
        rsvp_ids: it.rsvp_ids ?? [],
        notes: truncateText(it.notes, 160)
      };
    }),
    travelDays: (tripData.travelDays ?? []).map((td) => ({
      id: td.id,
      date: td.day_date,
      time: td.time_label,
      title: td.title,
      icon: td.icon,
      scope: td.scope,
      ...(td.scope === 'individual' ? { traveler_ids: td.traveler_ids } : {}),
      notes: truncateText(td.notes, 140)
    })),
    docs: tripData.docs.map((d) => ({
      id: d.id,
      kind: d.kind,
      city_id: d.city_id,
      title: d.title,
      due_date: d.due_date,
      remind_date: d.remind_date,
      track_per_person: d.track_per_person,
      traveler_ids: d.traveler_ids,
      responsible_ids: d.responsible_ids,
      checked_by: d.checked_by,
      created_by: d.created_by,
      notes: truncateText(d.notes, 120)
    })),
    checkIns: (tripData.checkIns ?? []).map((ci) => {
      const state = getCheckInState(ci);
      return {
        traveler_id: ci.traveler_id,
        city_id: ci.city_id,
        place_name: ci.place_name,
        phase: state.phase,
        eta_minutes: state.etaMinutes,
        arriving_at: ci.arriving_at ?? null,
        expires_at: ci.expires_at ?? null,
        note: truncateText(ci.note, 100),
        updated_at: ci.updated_at
      };
    })
  };
}

const ASSISTANT_REQUEST_TIMEOUT_MS = 42_000;
const SESSION_LOOKUP_TIMEOUT_MS = 5_000;

function safeHttpUri(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid URLs
  }
  return null;
}

function sanitizeVerificationMeta(raw: unknown): AssistantVerificationMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const usedPlacesSearch = obj.usedPlacesSearch === true;
  const usedGoogleSearch = obj.usedGoogleSearch === true;
  const googleSearchFallback = obj.googleSearchFallback === true;

  const sources: GroundingSource[] = [];
  if (Array.isArray(obj.sources)) {
    for (const s of obj.sources) {
      if (!s || typeof s !== 'object') continue;
      const entry = s as Record<string, unknown>;
      const uri = safeHttpUri(entry.uri);
      const rawTitle = entry.title;
      const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 90) : '';
      if (uri && title) {
        sources.push({ title, uri });
      }
    }
  }

  const searchSuggestions: SearchSuggestionLink[] = [];
  if (Array.isArray(obj.searchSuggestions)) {
    for (const s of obj.searchSuggestions) {
      if (!s || typeof s !== 'object') continue;
      const entry = s as Record<string, unknown>;
      const uri = safeHttpUri(entry.uri);
      const rawLabel = entry.label;
      const label = typeof rawLabel === 'string' ? rawLabel.trim().slice(0, 80) : '';
      if (uri && label) {
        searchSuggestions.push({ label, uri });
      }
    }
  }

  if (!usedPlacesSearch && !usedGoogleSearch && !googleSearchFallback && sources.length === 0) {
    return undefined;
  }

  return {
    usedPlacesSearch,
    usedGoogleSearch,
    ...(googleSearchFallback ? { googleSearchFallback: true } : {}),
    ...(sources.length > 0 ? { sources } : {}),
    ...(searchSuggestions.length > 0 ? { searchSuggestions } : {})
  };
}

async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const result = await Promise.race([
      supabase.auth.getSession(),
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), SESSION_LOOKUP_TIMEOUT_MS))
    ]);
    return result?.data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function sendAssistantMessage(params: {
  message: string;
  history: AssistantHistoryTurn[];
  context: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<AssistantApiResponse> {
  if (!navigator.onLine) {
    return {
      configured: true,
      reply: 'You appear to be offline. Trip Assistant needs an internet connection to talk to Gemini.',
      actions: [],
      error: 'offline'
    };
  }

  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) {
    return {
      configured: false,
      reply:
        'Sign in with your Supabase traveler account to use Trip Assistant. (It runs through your secure Supabase Edge Function so your Gemini API key stays private.)',
      actions: [],
      error: 'auth_required'
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ASSISTANT_REQUEST_TIMEOUT_MS);

  const onParentAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new DOMException('Aborted', 'AbortError');
    }
    params.signal.addEventListener('abort', onParentAbort, { once: true });
  }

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
        message: params.message.trim(),
        history: params.history.slice(-10),
        context: params.context
      })
    });

    if (res.status === 404) {
      return {
        configured: false,
        notDeployed: true,
        reply:
          'The `trip-assistant` Supabase Edge Function is not deployed yet. Deploy it and set `GEMINI_API_KEY` in Supabase Edge Function secrets to enable the assistant.',
        actions: [],
        error: 'not_deployed'
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      configured?: boolean;
      model?: string;
      reply?: string;
      actions?: AssistantAction[];
      verification?: unknown;
      error?: string;
    };

    if (json.configured === false) {
      return {
        configured: false,
        reply:
          json.error ||
          'GEMINI_API_KEY is not set in Supabase Edge Functions yet. Add it in Supabase Dashboard -> Edge Functions -> Secrets.',
        actions: [],
        error: 'not_configured'
      };
    }

    if (!res.ok) {
      return {
        configured: true,
        reply: json.error || `Trip Assistant returned an error (${res.status}). Please try again.`,
        actions: [],
        error: json.error || `http_${res.status}`
      };
    }

    const verification = sanitizeVerificationMeta(json.verification);

    return {
      configured: true,
      model: json.model,
      reply: typeof json.reply === 'string' && json.reply.trim() ? json.reply.trim() : 'Done!',
      actions: Array.isArray(json.actions) ? json.actions : [],
      ...(verification ? { verification } : {})
    };
  } catch (err) {
    if (timedOut) {
      return {
        configured: true,
        reply:
          'Trip Assistant timed out waiting for Gemini. Please try again (and make sure the latest `trip-assistant` Edge Function is deployed in Supabase).',
        actions: [],
        error: 'timeout'
      };
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      configured: true,
      reply: 'Could not reach Trip Assistant right now. Check your connection and try again.',
      actions: [],
      error: 'network_error'
    };
  } finally {
    window.clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

export interface VoiceTranscriptionResult {
  transcript: string;
  error?: string;
}

const TRANSCRIBE_TIMEOUT_MS = 22_000;
const TRANSCRIBE_FALLBACK_PROMPT =
  'TRANSCRIPTION MODE ONLY: Transcribe the attached spoken audio verbatim into plain text with normal punctuation. Output ONLY the exact spoken words — do NOT answer the request, do NOT call any tools, and do NOT add commentary or quotes. If there is no intelligible speech, output exactly [EMPTY].';

function sanitizeTranscriptText(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized || /^\[?empty\]?$/i.test(normalized)) {
    return '';
  }
  // Strip wrapping quotes if the model added them
  if (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith('“') && normalized.endsWith('”'))
  ) {
    const inner = normalized.slice(1, -1).trim();
    if (!inner || /^\[?empty\]?$/i.test(inner)) return '';
    return inner;
  }
  return normalized;
}

export async function transcribeVoiceClip(params: {
  clip: CapturedVoiceClip;
  cityNames?: string[];
  signal?: AbortSignal;
}): Promise<VoiceTranscriptionResult> {
  if (!navigator.onLine) {
    return {
      transcript: '',
      error: 'You appear to be offline. Voice-to-text needs an internet connection.'
    };
  }

  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) {
    return {
      transcript: '',
      error: 'Sign in with your Supabase traveler account to use voice-to-text.'
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TRANSCRIBE_TIMEOUT_MS);

  const onParentAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new DOMException('Aborted', 'AbortError');
    }
    params.signal.addEventListener('abort', onParentAbort, { once: true });
  }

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
        mode: 'transcribe',
        audio: { data: params.clip.data, mimeType: params.clip.mimeType },
        message: TRANSCRIBE_FALLBACK_PROMPT,
        history: [],
        context: {
          cityNames: (params.cityNames ?? []).slice(0, 20)
        }
      })
    });

    if (res.status === 404) {
      return {
        transcript: '',
        error: 'The trip-assistant Edge Function is not deployed yet.'
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      configured?: boolean;
      transcript?: string;
      reply?: string;
      error?: string;
    };

    if (json.configured === false) {
      return {
        transcript: '',
        error: json.error || 'GEMINI_API_KEY is not configured in Supabase Edge Functions.'
      };
    }

    if (!res.ok) {
      return {
        transcript: '',
        error: json.error || `Could not transcribe voice (${res.status}). Please try again.`
      };
    }

    const raw =
      typeof json.transcript === 'string'
        ? json.transcript
        : typeof json.reply === 'string'
          ? json.reply
          : '';
    const transcript = sanitizeTranscriptText(raw);
    if (!transcript) {
      return {
        transcript: '',
        error: 'Didn’t catch any speech. Tap the mic and try speaking again.'
      };
    }

    return { transcript };
  } catch (err) {
    if (timedOut) {
      return {
        transcript: '',
        error: 'Voice-to-text timed out. Please try again.'
      };
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      transcript: '',
      error: 'Could not reach voice-to-text right now. Check your connection and try again.'
    };
  } finally {
    window.clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Resolves coordinates & Google Place metadata for a venue name mentioned by the assistant.
 * Checks existing stays and itinerary locations first, then falls back to `searchPlaces` (Google Places / OSM).
 */
export async function resolveLocationForAssistant(
  placeName: string,
  city: City | null,
  tripData: TripData
): Promise<{ location: ItineraryLocation; matchedPlace: PlaceResult | null }> {
  const cleanName = placeName.trim();
  const lower = cleanName.toLowerCase();

  // 1. Check existing stays for an exact or substring match (instant, offline-friendly)
  const matchingStay = tripData.stays.find(
    (s) =>
      s.lat !== null &&
      s.lng !== null &&
      (!city || s.city_id === city.id) &&
      (s.name.toLowerCase().includes(lower) || lower.includes(s.name.toLowerCase()))
  );
  if (matchingStay && matchingStay.lat !== null && matchingStay.lng !== null) {
    return {
      location: {
        name: matchingStay.name,
        lat: matchingStay.lat,
        lng: matchingStay.lng
      },
      matchedPlace: null
    };
  }

  // 2. Check existing itinerary locations
  for (const item of tripData.itineraryItems) {
    if (city && item.city_id !== null && item.city_id !== city.id) continue;
    for (const loc of getItemLocations(item)) {
      if (
        loc.lat !== null &&
        loc.lng !== null &&
        (loc.name.toLowerCase().includes(lower) || lower.includes(loc.name.toLowerCase()))
      ) {
        return { location: loc, matchedPlace: null };
      }
    }
  }

  // 3. Look up via existing placeSearch (Google Places Edge Function -> Photon/Nominatim fallback)
  if (navigator.onLine && cleanName.length >= 2) {
    try {
      const results = await searchPlaces(cleanName, city, undefined, { allowNominatimFallback: false });
      const top = results[0] ?? null;
      if (top) {
        return {
          location: {
            name: top.name || cleanName,
            lat: top.lat,
            lng: top.lng,
            ...(top.googlePlaceId ? { google_place_id: top.googlePlaceId } : {}),
            ...(top.googleMapsUri ? { google_maps_uri: top.googleMapsUri } : {}),
            ...(top.websiteUri ? { url: top.websiteUri } : {})
          },
          matchedPlace: top
        };
      }
    } catch {
      // Fall back to name-only location
    }
  }

  return {
    location: {
      name: cleanName,
      lat: null,
      lng: null
    },
    matchedPlace: null
  };
}
