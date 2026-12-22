// Supabase Edge Function: place-search
// Deploy via Supabase CLI (`supabase functions deploy place-search --no-verify-jwt`)
// or Supabase Dashboard -> Edge Functions -> place-search.
//
// Required secret (for Google Places API (New) search):
//   GOOGLE_PLACES_API_KEY = Google Cloud API key restricted to Places API (New)
//
// Optional secret:
//   ALLOWED_ORIGINS = comma-separated list of allowed web origins
//   (e.g. "https://asia-trip-app.your-domain.workers.dev,http://localhost:5173")
//
// Security & Cost Controls:
// 1. Verifies the caller's JWT via Supabase Auth (`getUser`), checks `email_confirmed_at`,
//    and confirms the caller belongs to public.travelers.
// 2. Keeps GOOGLE_PLACES_API_KEY strictly server-side (never exposed in client JS).
// 3. Supports:
//    - Action A (`resolveUrl`): Safely expands shortened Google Maps share links (SSRF-safe)
//      and enriches with a nearby Google Places match when available.
//    - Action B (`query`): Google Places API (New) Text Search with ratings, price, status, & Maps URI.
//    - Action C (`placeIds`): Batched Place Details (New) lookup (hours, rating, price, summary,
//      reservable, phone, website, photoUri) for itinerary cards & map pin sheets.
//    - Action D (`taxiPlaceId` + `localLanguageCode`): On-demand local-language name & address
//      for the "Show to Taxi" screen.

import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const DEFAULT_DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
const OUTBOUND_FETCH_TIMEOUT_MS = 10_000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 80;
const rateLimitBuckets = new Map<number, number[]>();

function checkRateLimit(travelerId: number): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (rateLimitBuckets.get(travelerId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    rateLimitBuckets.set(travelerId, recent);
    return { allowed: false, retryAfterSeconds };
  }
  recent.push(now);
  rateLimitBuckets.set(travelerId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

const GOOGLE_SEARCH_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.primaryType',
  'places.types',
  'places.googleMapsUri',
  'places.websiteUri',
  'places.businessStatus',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.priceRange'
].join(',');

const GOOGLE_DETAILS_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'googleMapsUri',
  'websiteUri',
  'internationalPhoneNumber',
  'businessStatus',
  'rating',
  'userRatingCount',
  'priceLevel',
  'priceRange',
  'regularOpeningHours',
  'currentOpeningHours',
  'editorialSummary',
  'reservable',
  'photos'
].join(',');

const GOOGLE_TAXI_FIELD_MASK = 'id,displayName,formattedAddress';

const ALLOWED_LOCAL_LANGUAGES = new Set([
  'zh-HK',
  'zh-TW',
  'zh-CN',
  'ja',
  'ko',
  'th',
  'lo',
  'vi',
  'id',
  'ms',
  'km',
  'my',
  'tl',
  'pt',
  'fr',
  'es',
  'de',
  'it'
]);

const PLACE_ID_RE = /^[A-Za-z0-9_-]{8,256}$/;
const PHOTO_NAME_RE = /^places\/[A-Za-z0-9_-]{8,256}\/photos\/[A-Za-z0-9_-]{8,512}$/;

const ALLOWED_MAP_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'maps.google.com',
  'www.google.com',
  'google.com'
]);

type ItemCategory = 'food' | 'bars' | 'sight' | 'transit' | 'special' | 'activity';

interface GoogleOpeningPoint {
  day?: number;
  hour?: number;
  minute?: number;
  date?: { year?: number; month?: number; day?: number };
}

interface GoogleOpeningPeriod {
  open?: GoogleOpeningPoint;
  close?: GoogleOpeningPoint;
}

interface GoogleOpeningHours {
  openNow?: boolean;
  periods?: GoogleOpeningPeriod[];
  weekdayDescriptions?: string[];
}

interface GooglePlacePhoto {
  name?: string;
  authorAttributions?: Array<{ displayName?: string; uri?: string }>;
}

interface GooglePlaceMoney {
  currencyCode?: string;
  units?: string | number;
  nanos?: number;
}

interface GooglePlacePriceRange {
  startPrice?: GooglePlaceMoney;
  endPrice?: GooglePlaceMoney;
}

interface GooglePlaceItem {
  id?: string;
  displayName?: { text?: string; languageCode?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  primaryType?: string;
  types?: string[];
  googleMapsUri?: string;
  websiteUri?: string;
  internationalPhoneNumber?: string;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  priceRange?: GooglePlacePriceRange;
  regularOpeningHours?: GoogleOpeningHours;
  currentOpeningHours?: GoogleOpeningHours;
  editorialSummary?: { text?: string; languageCode?: string };
  reservable?: boolean;
  photos?: GooglePlacePhoto[];
}

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false;
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured.includes(origin);
  }

  console.warn('place-search: ALLOWED_ORIGINS secret is not set; set it in Supabase Function secrets for strict CORS.');
  if (DEFAULT_DEV_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname.endsWith('.workers.dev') ||
      parsed.hostname.endsWith('.pages.dev') ||
      parsed.hostname.endsWith('.vercel.app')
    );
  } catch {
    return false;
  }
}

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
  if (origin && isOriginAllowed(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(body: Record<string, unknown>, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...buildCorsHeaders(origin), 'Content-Type': 'application/json' }
  });
}

function inferGoogleCategory(primaryType?: string, types?: string[]): ItemCategory | null {
  const all = [primaryType, ...(types ?? [])]
    .filter((t): t is string => typeof t === 'string' && t.length > 0)
    .map((t) => t.toLowerCase());

  if (
    all.some((t) =>
      ['bar', 'pub', 'night_club', 'cocktail_bar', 'wine_bar', 'brewery', 'karaoke'].includes(t)
    )
  ) {
    return 'bars';
  }
  if (
    all.some(
      (t) =>
        t.endsWith('_restaurant') ||
        [
          'restaurant',
          'cafe',
          'coffee_shop',
          'bakery',
          'food_court',
          'ice_cream_shop',
          'dessert_shop',
          'tea_house',
          'meal_takeaway',
          'ramen_restaurant',
          'noodle_shop',
          'sandwich_shop',
          'brunch_restaurant',
          'breakfast_restaurant',
          'market',
          'night_market'
        ].includes(t)
    )
  ) {
    return 'food';
  }
  if (
    all.some((t) =>
      [
        'tourist_attraction',
        'museum',
        'art_gallery',
        'hindu_temple',
        'buddhist_temple',
        'place_of_worship',
        'church',
        'mosque',
        'park',
        'national_park',
        'historical_landmark',
        'cultural_landmark',
        'monument',
        'observation_deck',
        'performing_arts_theater',
        'aquarium',
        'zoo',
        'amusement_park',
        'botanical_garden',
        'garden',
        'plaza',
        'scenic_spot',
        'hiking_area',
        'beach'
      ].includes(t)
    )
  ) {
    return 'sight';
  }
  if (
    all.some((t) =>
      [
        'airport',
        'international_airport',
        'train_station',
        'subway_station',
        'transit_station',
        'bus_station',
        'ferry_terminal',
        'light_rail_station'
      ].includes(t)
    )
  ) {
    return 'transit';
  }
  return null;
}

function isAllowedGoogleMapsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.port !== '' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_MAP_HOSTS.has(host)) return true;
    // Allow regional Google Maps domains like maps.google.co.th, www.google.com.hk
    if (/^(?:www\.|maps\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2})$/.test(host)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function extractPlaceFromGoogleUrl(urlStr: string): { lat: number; lng: number; name: string | null } | null {
  let lat: number | null = null;
  let lng: number | null = null;

  // Prefer exact pin coordinates (!3d<lat>!4d<lng>) over viewport center (@<lat>,<lng>)
  const pinMatch = urlStr.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (pinMatch) {
    lat = Number(pinMatch[1]);
    lng = Number(pinMatch[2]);
  } else {
    const atMatch = urlStr.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (atMatch) {
      lat = Number(atMatch[1]);
      lng = Number(atMatch[2]);
    } else {
      const qMatch = urlStr.match(/[?&](?:q|ll|query)=(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (qMatch) {
        lat = Number(qMatch[1]);
        lng = Number(qMatch[2]);
      }
    }
  }

  if (
    lat === null ||
    lng === null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  let name: string | null = null;
  const placePathMatch = urlStr.match(/\/maps\/place\/([^/?#]+)/);
  if (placePathMatch && placePathMatch[1]) {
    try {
      const decoded = decodeURIComponent(placePathMatch[1].replace(/\+/g, ' ')).trim();
      if (decoded && !/^-?\d+\.\d+,-?\d+\.\d+$/.test(decoded)) {
        name = decoded;
      }
    } catch {
      // Ignore malformed encoding
    }
  }

  return { lat, lng, name };
}

function safeHttpsUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeOpeningHours(raw?: GoogleOpeningHours | null) {
  if (!raw || typeof raw !== 'object') return null;
  const periods = Array.isArray(raw.periods)
    ? raw.periods
        .filter((p) => p && typeof p.open?.day === 'number' && typeof p.open?.hour === 'number')
        .map((p) => ({
          open: {
            day: p.open!.day!,
            hour: p.open!.hour!,
            minute: typeof p.open!.minute === 'number' ? p.open!.minute : 0
          },
          ...(p.close && typeof p.close.day === 'number' && typeof p.close.hour === 'number'
            ? {
                close: {
                  day: p.close.day,
                  hour: p.close.hour,
                  minute: typeof p.close.minute === 'number' ? p.close.minute : 0
                }
              }
            : {})
        }))
    : [];

  const weekdayDescriptions = Array.isArray(raw.weekdayDescriptions)
    ? raw.weekdayDescriptions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  if (periods.length === 0 && weekdayDescriptions.length === 0 && typeof raw.openNow !== 'boolean') {
    return null;
  }

  return {
    ...(typeof raw.openNow === 'boolean' ? { openNow: raw.openNow } : {}),
    periods,
    weekdayDescriptions
  };
}

function sanitizeMoney(raw?: GooglePlaceMoney | null): { currencyCode: string; amount: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const currencyCode = typeof raw.currencyCode === 'string' ? raw.currencyCode.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(currencyCode)) return null;
  const unitsNum =
    typeof raw.units === 'number'
      ? raw.units
      : typeof raw.units === 'string' && raw.units.trim().length > 0
        ? Number(raw.units.trim())
        : 0;
  const nanosNum = typeof raw.nanos === 'number' && Number.isFinite(raw.nanos) ? raw.nanos : 0;
  if (!Number.isFinite(unitsNum)) return null;
  const amount = unitsNum + nanosNum / 1e9;
  if (!Number.isFinite(amount) || amount < 0) return null;
  return { currencyCode, amount };
}

function sanitizePriceRange(raw?: GooglePlacePriceRange | null) {
  if (!raw || typeof raw !== 'object') return null;
  const startPrice = sanitizeMoney(raw.startPrice);
  const endPrice = sanitizeMoney(raw.endPrice);
  if (!startPrice && !endPrice) return null;
  if (!endPrice && startPrice && startPrice.amount <= 0) return null;
  if (endPrice && endPrice.amount <= 0 && (!startPrice || startPrice.amount <= 0)) return null;
  return {
    ...(startPrice ? { startPrice } : {}),
    ...(endPrice ? { endPrice } : {})
  };
}

function mapSearchPlace(p: GooglePlaceItem, idx: number, fallbackName: string, cityName: string) {
  const pLat = p.location!.latitude!;
  const pLng = p.location!.longitude!;
  const address = (p.formattedAddress ?? '').trim();
  const name = (p.displayName?.text ?? address.split(',')[0] ?? fallbackName).trim();
  const fullLabel =
    address && !address.toLowerCase().startsWith(name.toLowerCase())
      ? `${name}, ${address}`
      : address || name;
  const googlePlaceId = typeof p.id === 'string' && PLACE_ID_RE.test(p.id) ? p.id : null;

  return {
    id: `gplaces-${googlePlaceId ?? idx}`,
    googlePlaceId,
    name,
    address: address || cityName,
    fullLabel,
    lat: pLat,
    lng: pLng,
    suggestedCategory: inferGoogleCategory(p.primaryType, p.types),
    googleMapsUri: safeHttpsUrl(p.googleMapsUri),
    websiteUri: safeHttpsUrl(p.websiteUri),
    businessStatus: typeof p.businessStatus === 'string' ? p.businessStatus : null,
    rating: typeof p.rating === 'number' && Number.isFinite(p.rating) ? p.rating : null,
    userRatingCount:
      typeof p.userRatingCount === 'number' && Number.isFinite(p.userRatingCount)
        ? p.userRatingCount
        : null,
    priceLevel: typeof p.priceLevel === 'string' ? p.priceLevel : null,
    priceRange: sanitizePriceRange(p.priceRange),
    source: 'google' as const
  };
}

function approxMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * 111_320;
  const dLng = (lng2 - lng1) * 111_320 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

async function lookupGooglePlaceNearCoords(
  googleApiKey: string,
  name: string,
  lat: number,
  lng: number
) {
  try {
    const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleApiKey,
        'X-Goog-FieldMask': GOOGLE_SEARCH_FIELD_MASK
      },
      body: JSON.stringify({
        textQuery: name,
        languageCode: 'en',
        pageSize: 3,
        locationBias: {
          circle: {
            center: { latitude: lat, longitude: lng },
            radius: 500.0
          }
        }
      })
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { places?: GooglePlaceItem[] };
    const candidates = (json.places ?? []).filter(
      (p) =>
        typeof p.location?.latitude === 'number' &&
        typeof p.location?.longitude === 'number' &&
        typeof p.id === 'string' &&
        PLACE_ID_RE.test(p.id)
    );
    if (candidates.length === 0) return null;

    // Pick closest match within 600m so we never attach an unrelated branch
    let best: GooglePlaceItem | null = null;
    let bestDist = Infinity;
    for (const c of candidates) {
      const dist = approxMeters(lat, lng, c.location!.latitude!, c.location!.longitude!);
      if (dist < bestDist) {
        bestDist = dist;
        best = c;
      }
    }
    if (!best || bestDist > 600) return null;
    return mapSearchPlace(best, 0, name, '');
  } catch {
    return null;
  }
}

async function resolvePhotoUri(googleApiKey: string, photoName: string): Promise<string | null> {
  if (!PHOTO_NAME_RE.test(photoName)) return null;
  try {
    const res = await fetch(
      `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=480&skipHttpRedirect=true`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
        headers: {
          'X-Goog-Api-Key': googleApiKey
        }
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { photoUri?: string };
    const uri = safeHttpsUrl(json.photoUri);
    if (!uri || !uri.startsWith('https://')) return null;
    return uri;
  } catch {
    return null;
  }
}

async function fetchPlaceDetailsById(googleApiKey: string, placeId: string) {
  if (!PLACE_ID_RE.test(placeId)) return null;
  try {
    const res = await fetch(`https://places.googleapis.com/v1/places/${placeId}?languageCode=en`, {
      method: 'GET',
      signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
      headers: {
        'X-Goog-Api-Key': googleApiKey,
        'X-Goog-FieldMask': GOOGLE_DETAILS_FIELD_MASK
      }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('place-search: Place Details error', placeId, res.status, errText.slice(0, 200));
      return null;
    }

    const p = (await res.json()) as GooglePlaceItem;
    const firstPhoto = Array.isArray(p.photos) ? p.photos[0] : null;
    const photoUri =
      firstPhoto?.name && PHOTO_NAME_RE.test(firstPhoto.name)
        ? await resolvePhotoUri(googleApiKey, firstPhoto.name)
        : null;
    const photoAuthor = firstPhoto?.authorAttributions?.[0]?.displayName?.trim() || null;

    return {
      googlePlaceId: p.id ?? placeId,
      displayName: p.displayName?.text?.trim() || null,
      formattedAddress: p.formattedAddress?.trim() || null,
      googleMapsUri: safeHttpsUrl(p.googleMapsUri),
      websiteUri: safeHttpsUrl(p.websiteUri),
      internationalPhoneNumber: p.internationalPhoneNumber?.trim() || null,
      businessStatus: typeof p.businessStatus === 'string' ? p.businessStatus : null,
      rating: typeof p.rating === 'number' && Number.isFinite(p.rating) ? p.rating : null,
      userRatingCount:
        typeof p.userRatingCount === 'number' && Number.isFinite(p.userRatingCount)
          ? p.userRatingCount
          : null,
      priceLevel: typeof p.priceLevel === 'string' ? p.priceLevel : null,
      priceRange: sanitizePriceRange(p.priceRange),
      regularOpeningHours: sanitizeOpeningHours(p.regularOpeningHours),
      currentOpeningHours: sanitizeOpeningHours(p.currentOpeningHours),
      editorialSummary: p.editorialSummary?.text?.trim() || null,
      reservable: typeof p.reservable === 'boolean' ? p.reservable : null,
      photoUri,
      photoAuthor
    };
  } catch (err) {
    console.error('place-search: Place Details fetch failed', placeId, err);
    return null;
  }
}

async function fetchTaxiLocalInfo(
  googleApiKey: string,
  placeId: string,
  languageCode: string
) {
  if (!PLACE_ID_RE.test(placeId) || !ALLOWED_LOCAL_LANGUAGES.has(languageCode)) {
    return null;
  }
  try {
    const res = await fetch(
      `https://places.googleapis.com/v1/places/${placeId}?languageCode=${encodeURIComponent(languageCode)}`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
        headers: {
          'X-Goog-Api-Key': googleApiKey,
          'X-Goog-FieldMask': GOOGLE_TAXI_FIELD_MASK
        }
      }
    );
    if (!res.ok) return null;
    const p = (await res.json()) as GooglePlaceItem;
    return {
      googlePlaceId: p.id ?? placeId,
      languageCode,
      localName: p.displayName?.text?.trim() || null,
      localAddress: p.formattedAddress?.trim() || null
    };
  } catch {
    return null;
  }
}

async function resolveShortGoogleMapsLink(
  rawUrl: string
): Promise<{ lat: number; lng: number; name: string | null } | null> {
  if (!isAllowedGoogleMapsUrl(rawUrl)) return null;

  // Check if coordinates are already present in the input URL
  const direct = extractPlaceFromGoogleUrl(rawUrl);
  if (direct) return direct;

  let current = rawUrl;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AsiaTripApp/1.0)'
      }
    });

    const loc = res.headers.get('location');
    if (loc && res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const nextUrl = new URL(loc, current).toString();
      if (!isAllowedGoogleMapsUrl(nextUrl)) return null;
      const parsed = extractPlaceFromGoogleUrl(nextUrl);
      if (parsed) return parsed;
      current = nextUrl;
      continue;
    }

    // Some goo.gl responses return an HTML meta/JS redirect or canonical link
    if (res.ok) {
      const text = (await res.text()).slice(0, 20000);
      const parsed = extractPlaceFromGoogleUrl(text);
      if (parsed) return parsed;
    } else {
      await res.body?.cancel().catch(() => {});
    }
    break;
  }

  return extractPlaceFromGoogleUrl(current);
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin)) {
      return new Response('Forbidden origin', { status: 403, headers: { Vary: 'Origin' } });
    }
    return new Response('ok', { headers: buildCorsHeaders(origin) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, origin);
  }

  if (origin && !isOriginAllowed(origin)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, origin);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401, origin);
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return jsonResponse({ error: 'Missing bearer token' }, 401, origin);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      console.error('place-search: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      return jsonResponse({ error: 'Server configuration error' }, 500, origin);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    // 1. Verify caller's JWT & confirmed email
    const {
      data: { user: caller },
      error: callerErr
    } = await supabaseAdmin.auth.getUser(token);

    if (callerErr || !caller || !caller.email) {
      return jsonResponse({ error: 'Invalid or expired session' }, 401, origin);
    }
    if (!caller.email_confirmed_at) {
      return jsonResponse({ error: 'Email confirmation required' }, 403, origin);
    }

    const normalizedCallerEmail = caller.email.trim().toLowerCase();

    // 2. Confirm caller is an allowed trip traveler
    let { data: callerRow, error: travelerErr } = await supabaseAdmin
      .from('travelers')
      .select('id')
      .eq('auth_user_id', caller.id)
      .maybeSingle();

    if (!callerRow && !travelerErr) {
      const byEmail = await supabaseAdmin
        .from('travelers')
        .select('id')
        .is('auth_user_id', null)
        .eq('email', normalizedCallerEmail)
        .maybeSingle();
      callerRow = byEmail.data;
      travelerErr = byEmail.error;
    }

    if (travelerErr) {
      console.error('place-search: traveler lookup failed', travelerErr);
      return jsonResponse({ error: 'Could not verify traveler access' }, 500, origin);
    }
    if (!callerRow) {
      return jsonResponse({ error: 'Forbidden: traveler account required' }, 403, origin);
    }

    const limit = checkRateLimit(Number(callerRow.id));
    if (!limit.allowed) {
      return jsonResponse(
        {
          error: `Too many place search requests. Try again in ${limit.retryAfterSeconds}s.`,
          retryAfterSeconds: limit.retryAfterSeconds
        },
        429,
        origin
      );
    }

    // 3. Parse request payload
    let body: {
      query?: unknown;
      cityName?: unknown;
      lat?: unknown;
      lng?: unknown;
      resolveUrl?: unknown;
      placeIds?: unknown;
      taxiPlaceId?: unknown;
      localLanguageCode?: unknown;
      enrichName?: unknown;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400, origin);
    }

    const googleApiKey = (Deno.env.get('GOOGLE_PLACES_API_KEY') ?? '').trim();

    // Action A: Resolve shortened Google Maps share link & auto-enrich with Google Place ID when possible
    if (typeof body.resolveUrl === 'string' && body.resolveUrl.trim().length > 0) {
      const rawUrl = body.resolveUrl.trim();
      if (!isAllowedGoogleMapsUrl(rawUrl)) {
        return jsonResponse({ error: 'Only Google Maps links can be resolved' }, 400, origin);
      }
      const resolved = await resolveShortGoogleMapsLink(rawUrl);
      if (!resolved) {
        return jsonResponse({ resolved: null }, 200, origin);
      }
      let place = null;
      if (googleApiKey && resolved.name) {
        place = await lookupGooglePlaceNearCoords(googleApiKey, resolved.name, resolved.lat, resolved.lng);
      }
      return jsonResponse({ resolved, place }, 200, origin);
    }

    // Action A2: Enrich a pasted full Google Maps URL (name + coords) with a Google Place ID
    if (typeof body.enrichName === 'string' && body.enrichName.trim().length > 0) {
      const cleanName = body.enrichName.trim().slice(0, 200);
      const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
      const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
      const validCoords =
        lat !== null && lng !== null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
      if (!googleApiKey || !validCoords) {
        return jsonResponse({ configured: Boolean(googleApiKey), place: null }, 200, origin);
      }
      const place = await lookupGooglePlaceNearCoords(googleApiKey, cleanName, lat, lng);
      return jsonResponse({ configured: true, place }, 200, origin);
    }

    // Action C: Batched Place Details (New) lookup (hours, ratings, price, summary, reservable, phone, photo)
    if (Array.isArray(body.placeIds)) {
      if (!googleApiKey) {
        return jsonResponse({ configured: false, details: {} }, 200, origin);
      }
      const uniqueIds = Array.from(
        new Set(
          body.placeIds
            .filter((id): id is string => typeof id === 'string')
            .map((id) => id.trim())
            .filter((id) => PLACE_ID_RE.test(id))
        )
      ).slice(0, 20);

      if (uniqueIds.length === 0) {
        return jsonResponse({ configured: true, details: {} }, 200, origin);
      }

      const settled = await Promise.all(
        uniqueIds.map(async (id) => [id, await fetchPlaceDetailsById(googleApiKey, id)] as const)
      );
      const details: Record<string, unknown> = {};
      for (const [id, data] of settled) {
        if (data) {
          details[id] = data;
        }
      }
      return jsonResponse({ configured: true, details }, 200, origin);
    }

    // Action D: On-demand local-language place name & address for "Show to Taxi"
    if (typeof body.taxiPlaceId === 'string' && body.taxiPlaceId.trim().length > 0) {
      const placeId = body.taxiPlaceId.trim();
      const lang = typeof body.localLanguageCode === 'string' ? body.localLanguageCode.trim() : '';
      if (!googleApiKey) {
        return jsonResponse({ configured: false, local: null }, 200, origin);
      }
      if (!PLACE_ID_RE.test(placeId) || !ALLOWED_LOCAL_LANGUAGES.has(lang)) {
        return jsonResponse({ error: 'Invalid placeId or languageCode' }, 400, origin);
      }
      const local = await fetchTaxiLocalInfo(googleApiKey, placeId, lang);
      return jsonResponse({ configured: true, local }, 200, origin);
    }

    // Action B: Google Places API (New) Text Search
    const rawQuery = typeof body.query === 'string' ? body.query.trim() : '';
    if (rawQuery.length < 2 || rawQuery.length > 200) {
      return jsonResponse({ configured: true, results: [] }, 200, origin);
    }

    if (!googleApiKey) {
      return jsonResponse({ configured: false, results: [] }, 200, origin);
    }

    const cityName = typeof body.cityName === 'string' ? body.cityName.trim().slice(0, 100) : '';
    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;

    // Include city name hint when not already present so landmark/restaurant searches stay relevant
    const textQuery =
      cityName && !rawQuery.toLowerCase().includes(cityName.toLowerCase())
        ? `${rawQuery} ${cityName}`
        : rawQuery;

    const requestBody: Record<string, unknown> = {
      textQuery,
      languageCode: 'en',
      pageSize: 8
    };

    if (lat !== null && lng !== null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      requestBody.locationBias = {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: 25000.0
        }
      };
    }

    const googleRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleApiKey,
        'X-Goog-FieldMask': GOOGLE_SEARCH_FIELD_MASK
      },
      body: JSON.stringify(requestBody)
    });

    if (!googleRes.ok) {
      const errText = await googleRes.text().catch(() => '');
      console.error('place-search: Google Places error', googleRes.status, errText.slice(0, 300));
      return jsonResponse({ configured: true, fallback: true, results: [] }, 200, origin);
    }

    const googleJson = (await googleRes.json()) as { places?: GooglePlaceItem[] };
    const places = googleJson.places ?? [];

    const results = places
      .filter(
        (p) =>
          typeof p.location?.latitude === 'number' &&
          typeof p.location?.longitude === 'number'
      )
      .map((p, idx) => mapSearchPlace(p, idx, rawQuery, cityName));

    return jsonResponse({ configured: true, results }, 200, origin);
  } catch (err) {
    console.error('place-search: unexpected error', err);
    return jsonResponse({ error: 'Internal server error' }, 500, origin);
  }
});
