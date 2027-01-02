import { useEffect, useMemo, useState } from 'react';
import type { City, ItineraryItem, ItineraryLocation } from '../data/types';
import { getItemLocations } from './itineraryLocations';
import { isSupabaseConfigured, supabase, supabaseKey, supabaseUrl } from './supabase';

export interface GoogleOpeningPoint {
  day: number; // 0 = Sunday .. 6 = Saturday
  hour: number; // 0..23
  minute: number; // 0..59
}

export interface GoogleOpeningPeriod {
  open: GoogleOpeningPoint;
  close?: GoogleOpeningPoint;
}

export interface GoogleOpeningHours {
  openNow?: boolean;
  periods: GoogleOpeningPeriod[];
  weekdayDescriptions: string[];
}

export interface GooglePlaceMoney {
  currencyCode: string;
  amount: number;
}

export interface GooglePlacePriceRange {
  startPrice?: GooglePlaceMoney | null;
  endPrice?: GooglePlaceMoney | null;
}

export interface GooglePlaceDetails {
  googlePlaceId: string;
  displayName: string | null;
  formattedAddress: string | null;
  googleMapsUri: string | null;
  websiteUri: string | null;
  internationalPhoneNumber: string | null;
  businessStatus: string | null;
  rating: number | null;
  userRatingCount: number | null;
  priceLevel: string | null;
  priceRange?: GooglePlacePriceRange | null;
  regularOpeningHours: GoogleOpeningHours | null;
  currentOpeningHours: GoogleOpeningHours | null;
  editorialSummary: string | null;
  reservable: boolean | null;
  photoUri: string | null;
  photoAuthor: string | null;
}

export interface TaxiLocalInfo {
  googlePlaceId: string;
  languageCode: string;
  localName: string | null;
  localAddress: string | null;
}

export interface EvaluatedPlaceHours {
  dayLabel: string;
  dayHoursText: string | null;
  isClosedDay: boolean;
  closedSource?: 'google' | 'note' | null;
  timeConflict: string | null;
  businessStatusWarning: string | null;
  isUsingCurrentHours: boolean;
  weekdayDescriptions: string[];
}

export interface OpenDateSuggestion {
  date: string;
  label: string;
}

export interface PlanSpotConflict {
  spotIndex: number;
  spotName: string;
  kind: 'business_closed' | 'closed_day' | 'time_conflict';
  label: string;
  source: 'google' | 'note';
}

export interface PlanHoursSummary {
  conflicts: PlanSpotConflict[];
  hasBusinessClosed: boolean;
  hasClosedDayConflict: boolean;
  hasClosedTodayUnscheduled: boolean;
  hasTimeConflict: boolean;
  primaryBadge: {
    kind: 'business_closed' | 'closed_day' | 'time_conflict';
    label: string;
  } | null;
}

export interface LocationClosedTodayStatus {
  isClosed: boolean;
  isOpenNow: boolean;
  kind: 'business_closed' | 'closed_today' | 'closed_now' | null;
  label: string | null;
  shortLabel: string | null;
  source: 'google' | 'note' | null;
}

// Session-scoped in-memory caches (ToS-compliant: never persisted permanently to DB)
const detailsCache = new Map<string, GooglePlaceDetails | null>();
const inflightDetails = new Map<string, Promise<GooglePlaceDetails | null>>();
const taxiCache = new Map<string, TaxiLocalInfo | null>();
let detailsDisabledUntil = 0;

export function clearPlaceDetailsCache(): void {
  detailsCache.clear();
  inflightDetails.clear();
  taxiCache.clear();
  detailsDisabledUntil = 0;
}

async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase || !supabaseUrl || !supabaseKey) return null;
  try {
    const {
      data: { session }
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  } catch {
    return null;
  }
}

export function formatPriceLevel(priceLevel?: string | null): string | null {
  switch (priceLevel) {
    case 'PRICE_LEVEL_FREE':
      return 'Free';
    case 'PRICE_LEVEL_INEXPENSIVE':
      return '$';
    case 'PRICE_LEVEL_MODERATE':
      return '$$';
    case 'PRICE_LEVEL_EXPENSIVE':
      return '$$$';
    case 'PRICE_LEVEL_VERY_EXPENSIVE':
      return '$$$$';
    default:
      return null;
  }
}

const CURRENCY_PREFIXES: Record<string, string> = {
  USD: '$',
  HKD: 'HK$',
  MOP: 'MOP ',
  THB: '฿',
  LAK: '₭',
  JPY: '¥',
  CNY: '¥',
  TWD: 'NT$',
  KRW: '₩',
  SGD: 'S$',
  VND: '₫',
  MYR: 'RM',
  IDR: 'Rp',
  PHP: '₱',
  EUR: '€',
  GBP: '£'
};

function formatCurrencyAmount(amount: number): string {
  const isWhole = Math.abs(amount - Math.round(amount)) < 0.005;
  return isWhole
    ? Math.round(amount).toLocaleString('en-US')
    : amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function getCurrencyPrefix(currencyCode: string): string {
  const code = currencyCode.trim().toUpperCase();
  return CURRENCY_PREFIXES[code] ?? `${code} `;
}

export function formatPriceRange(priceRange?: GooglePlacePriceRange | null): string | null {
  if (!priceRange) return null;
  const start =
    priceRange.startPrice &&
    typeof priceRange.startPrice.amount === 'number' &&
    Number.isFinite(priceRange.startPrice.amount) &&
    priceRange.startPrice.amount >= 0 &&
    typeof priceRange.startPrice.currencyCode === 'string' &&
    priceRange.startPrice.currencyCode.trim().length > 0
      ? priceRange.startPrice
      : null;
  const end =
    priceRange.endPrice &&
    typeof priceRange.endPrice.amount === 'number' &&
    Number.isFinite(priceRange.endPrice.amount) &&
    priceRange.endPrice.amount > 0 &&
    typeof priceRange.endPrice.currencyCode === 'string' &&
    priceRange.endPrice.currencyCode.trim().length > 0
      ? priceRange.endPrice
      : null;

  if (start && end) {
    if (start.amount <= 0) {
      return `Up to ${getCurrencyPrefix(end.currencyCode)}${formatCurrencyAmount(end.amount)}`;
    }
    const startPrefix = getCurrencyPrefix(start.currencyCode);
    const startText = `${startPrefix}${formatCurrencyAmount(start.amount)}`;
    if (start.currencyCode.toUpperCase() === end.currencyCode.toUpperCase()) {
      if (Math.abs(start.amount - end.amount) < 0.005) {
        return startText;
      }
      return `${startText}–${formatCurrencyAmount(end.amount)}`;
    }
    return `${startText}–${getCurrencyPrefix(end.currencyCode)}${formatCurrencyAmount(end.amount)}`;
  }

  if (start && start.amount > 0) {
    return `${getCurrencyPrefix(start.currencyCode)}${formatCurrencyAmount(start.amount)}+`;
  }

  if (end) {
    return `Up to ${getCurrencyPrefix(end.currencyCode)}${formatCurrencyAmount(end.amount)}`;
  }

  return null;
}

export function formatRatingCount(count?: number | null): string | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return null;
  if (count >= 1000) {
    const k = count / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1)}k`;
  }
  return String(count);
}

export function formatBusinessStatusWarning(status?: string | null): string | null {
  if (status === 'CLOSED_TEMPORARILY') return 'Temporarily closed';
  if (status === 'CLOSED_PERMANENTLY') return 'Permanently closed';
  return null;
}

export function getLocalLanguageForCity(city: City | null): { code: string; label: string } | null {
  if (!city) return null;
  const hay = `${city.name} ${city.country} ${city.slug}`.toLowerCase();
  if (hay.includes('hong kong') || hay.includes('macau') || hay.includes('macao')) {
    return { code: 'zh-HK', label: 'Traditional Chinese' };
  }
  if (hay.includes('taiwan') || hay.includes('taipei') || hay.includes('kaohsiung') || hay.includes('taichung')) {
    return { code: 'zh-TW', label: 'Traditional Chinese' };
  }
  if (hay.includes('china') || hay.includes('shanghai') || hay.includes('beijing') || hay.includes('shenzhen') || hay.includes('guangzhou') || hay.includes('chengdu')) {
    return { code: 'zh-CN', label: 'Simplified Chinese' };
  }
  if (hay.includes('thailand') || hay.includes('bangkok') || hay.includes('chiang mai') || hay.includes('phuket') || hay.includes('krabi')) {
    return { code: 'th', label: 'Thai' };
  }
  if (hay.includes('laos') || hay.includes('vientiane') || hay.includes('luang prabang')) {
    return { code: 'lo', label: 'Lao' };
  }
  if (hay.includes('japan') || hay.includes('tokyo') || hay.includes('kyoto') || hay.includes('osaka') || hay.includes('sapporo') || hay.includes('fukuoka')) {
    return { code: 'ja', label: 'Japanese' };
  }
  if (hay.includes('korea') || hay.includes('seoul') || hay.includes('busan') || hay.includes('jeju')) {
    return { code: 'ko', label: 'Korean' };
  }
  if (hay.includes('vietnam') || hay.includes('hanoi') || hay.includes('ho chi minh') || hay.includes('saigon') || hay.includes('da nang') || hay.includes('hoi an')) {
    return { code: 'vi', label: 'Vietnamese' };
  }
  if (hay.includes('cambodia') || hay.includes('phnom penh') || hay.includes('siem reap')) {
    return { code: 'km', label: 'Khmer' };
  }
  if (hay.includes('indonesia') || hay.includes('bali') || hay.includes('jakarta')) {
    return { code: 'id', label: 'Indonesian' };
  }
  if (hay.includes('malaysia') || hay.includes('kuala lumpur') || hay.includes('penang')) {
    return { code: 'ms', label: 'Malay' };
  }
  return null;
}

export function getTimeZoneForCity(
  city: Pick<City, 'name' | 'country' | 'slug'> | null
): string | null {
  if (!city) return null;
  const hay = `${city.name} ${city.country} ${city.slug}`.toLowerCase();
  if (hay.includes('hong kong')) return 'Asia/Hong_Kong';
  if (hay.includes('macau') || hay.includes('macao')) return 'Asia/Macau';
  if (hay.includes('taiwan') || hay.includes('taipei') || hay.includes('kaohsiung') || hay.includes('taichung')) {
    return 'Asia/Taipei';
  }
  if (hay.includes('china') || hay.includes('shanghai') || hay.includes('beijing') || hay.includes('shenzhen') || hay.includes('guangzhou') || hay.includes('chengdu')) {
    return 'Asia/Shanghai';
  }
  if (hay.includes('singapore')) return 'Asia/Singapore';
  if (hay.includes('thailand') || hay.includes('bangkok') || hay.includes('chiang mai') || hay.includes('phuket') || hay.includes('krabi')) {
    return 'Asia/Bangkok';
  }
  if (hay.includes('laos') || hay.includes('vientiane') || hay.includes('luang prabang')) {
    return 'Asia/Vientiane';
  }
  if (hay.includes('japan') || hay.includes('tokyo') || hay.includes('kyoto') || hay.includes('osaka') || hay.includes('sapporo') || hay.includes('fukuoka')) {
    return 'Asia/Tokyo';
  }
  if (hay.includes('korea') || hay.includes('seoul') || hay.includes('busan') || hay.includes('jeju')) {
    return 'Asia/Seoul';
  }
  if (hay.includes('vietnam') || hay.includes('hanoi') || hay.includes('ho chi minh') || hay.includes('saigon') || hay.includes('da nang') || hay.includes('hoi an')) {
    return 'Asia/Ho_Chi_Minh';
  }
  if (hay.includes('cambodia') || hay.includes('phnom penh') || hay.includes('siem reap')) {
    return 'Asia/Phnom_Penh';
  }
  if (hay.includes('bali')) return 'Asia/Makassar';
  if (hay.includes('indonesia') || hay.includes('jakarta')) return 'Asia/Jakarta';
  if (hay.includes('malaysia') || hay.includes('kuala lumpur') || hay.includes('penang')) {
    return 'Asia/Kuala_Lumpur';
  }
  if (hay.includes('philippines') || hay.includes('manila') || hay.includes('cebu')) {
    return 'Asia/Manila';
  }
  return null;
}

/**
 * Returns the current date (YYYY-MM-DD) and minute-of-day in the city's local timezone
 * when known, or falls back to the device's local date when the city timezone is unknown.
 */
export function getCityNowClock(
  city: Pick<City, 'name' | 'country' | 'slug'> | null,
  nowMs = Date.now()
): { todayIso: string; minuteOfDay: number | null; timeZone: string | null } {
  const timeZone = getTimeZoneForCity(city);
  const dt = new Date(nowMs);

  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(dt);
      const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
      const year = getPart('year');
      const month = getPart('month');
      const day = getPart('day');
      const rawHour = Number(getPart('hour'));
      const rawMinute = Number(getPart('minute'));
      if (year && month && day && Number.isFinite(rawHour) && Number.isFinite(rawMinute)) {
        const hour = rawHour === 24 ? 0 : rawHour;
        return {
          todayIso: `${year}-${month}-${day}`,
          minuteOfDay: hour * 60 + rawMinute,
          timeZone
        };
      }
    } catch {
      // Fall through to device local date
    }
  }

  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return {
    todayIso: `${y}-${m}-${d}`,
    minuteOfDay: null,
    timeZone: null
  };
}

export async function fetchPlaceDetailsBatch(
  placeIds: string[]
): Promise<Record<string, GooglePlaceDetails>> {
  const unique = Array.from(new Set(placeIds.filter((id) => typeof id === 'string' && id.trim().length > 0)));
  const out: Record<string, GooglePlaceDetails> = {};
  if (unique.length === 0) return out;

  const missing: string[] = [];
  const waitingPromises: Array<Promise<void>> = [];

  for (const id of unique) {
    if (detailsCache.has(id)) {
      const cached = detailsCache.get(id);
      if (cached) out[id] = cached;
      continue;
    }
    const existing = inflightDetails.get(id);
    if (existing) {
      waitingPromises.push(
        existing.then((res) => {
          if (res) out[id] = res;
        })
      );
      continue;
    }
    missing.push(id);
  }

  if (missing.length > 0 && navigator.onLine && Date.now() >= detailsDisabledUntil) {
    const token = await getAccessToken();
    const apiUrl = supabaseUrl;
    const apiKey = supabaseKey;
    if (token && apiUrl && apiKey) {
      // Chunk into batches of 10 (matching Edge Function cap)
      const chunks: string[][] = [];
      for (let i = 0; i < missing.length; i += 10) {
        chunks.push(missing.slice(i, i + 10));
      }

      const chunkPromise = Promise.all(
        chunks.map(async (chunk) => {
          try {
            const res = await fetch(`${apiUrl}/functions/v1/place-search`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
                apikey: apiKey
              },
              body: JSON.stringify({ placeIds: chunk })
            });

            if (res.status === 404) {
              detailsDisabledUntil = Date.now() + 60_000;
              return {} as Record<string, GooglePlaceDetails>;
            }
            if (!res.ok) return {} as Record<string, GooglePlaceDetails>;

            const json = (await res.json()) as {
              configured?: boolean;
              details?: Record<string, GooglePlaceDetails>;
            };
            if (json.configured === false) {
              detailsDisabledUntil = Date.now() + 60_000;
              return {} as Record<string, GooglePlaceDetails>;
            }
            return json.details ?? {};
          } catch {
            return {} as Record<string, GooglePlaceDetails>;
          }
        })
      );

      for (const id of missing) {
        const perIdPromise = chunkPromise.then((chunkMaps) => {
          for (const map of chunkMaps) {
            if (map[id]) {
              detailsCache.set(id, map[id]);
              return map[id];
            }
          }
          // Only negatively cache if we weren't offline/disabled
          if (navigator.onLine && Date.now() >= detailsDisabledUntil) {
            detailsCache.set(id, null);
          }
          return null;
        });
        inflightDetails.set(id, perIdPromise);
        waitingPromises.push(
          perIdPromise
            .then((res) => {
              if (res) out[id] = res;
            })
            .finally(() => {
              if (inflightDetails.get(id) === perIdPromise) {
                inflightDetails.delete(id);
              }
            })
        );
      }
    }
  }

  if (waitingPromises.length > 0) {
    await Promise.all(waitingPromises);
  }

  return out;
}

const TAXI_DRIVER_PHRASES: Record<string, { local: string; english: string }> = {
  'zh-HK': { local: '唔該，去呢個地址', english: 'Please take me to this address' },
  'zh-TW': { local: '請問可以載我去這個地址嗎？', english: 'Please take me to this address' },
  'zh-CN': { local: '请带我去这个地址', english: 'Please take me to this address' },
  th: { local: 'กรุณาไปส่งที่อยู่ตามนี้ครับ/ค่ะ', english: 'Please take me to this address' },
  lo: { local: 'ກະລຸນາພາໄປທີ່ຢູ່ນີ້', english: 'Please take me to this address' },
  ja: { local: 'この住所までお願いします', english: 'Please take me to this address' },
  ko: { local: '이 주소로 가 주세요', english: 'Please take me to this address' },
  vi: { local: 'Làm ơn đưa tôi đến địa chỉ này', english: 'Please take me to this address' },
  km: { local: 'សូមជូនខ្ញុំទៅអាសយដ្ឋាននេះ', english: 'Please take me to this address' },
  id: { local: 'Tolong antar saya ke alamat ini', english: 'Please take me to this address' },
  ms: { local: 'Tolong hantar saya ke alamat ini', english: 'Please take me to this address' }
};

export function getTaxiDriverPhrase(
  languageCode: string | null | undefined
): { local: string; english: string } | null {
  if (!languageCode) return null;
  return TAXI_DRIVER_PHRASES[languageCode] ?? null;
}

export function getCachedTaxiLocalInfo(
  placeId: string | null | undefined,
  languageCode: string | null | undefined
): TaxiLocalInfo | null {
  if (!placeId || !languageCode) return null;
  return taxiCache.get(`${placeId}::${languageCode}`) ?? null;
}

export async function fetchTaxiLocalInfo(
  placeId: string,
  languageCode: string
): Promise<TaxiLocalInfo | null> {
  const key = `${placeId}::${languageCode}`;
  if (taxiCache.has(key)) {
    return taxiCache.get(key) ?? null;
  }
  if (!navigator.onLine) return null;
  const token = await getAccessToken();
  if (!token || !supabaseUrl || !supabaseKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/functions/v1/place-search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        apikey: supabaseKey
      },
      body: JSON.stringify({ taxiPlaceId: placeId, localLanguageCode: languageCode })
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { local?: TaxiLocalInfo | null };
    const local = json.local ?? null;
    taxiCache.set(key, local);
    return local;
  } catch {
    return null;
  }
}

/**
 * React hook that auto-loads and subscribes to live Google Place Details
 * for a list of Google Place IDs (session-cached & batched).
 */
export function usePlaceDetails(placeIds: string[]): Record<string, GooglePlaceDetails> {
  const stableKey = useMemo(() => {
    const uniq = Array.from(new Set(placeIds.filter(Boolean))).sort();
    return uniq.join('|');
  }, [placeIds]);

  const [detailsMap, setDetailsMap] = useState<Record<string, GooglePlaceDetails>>(() => {
    const initial: Record<string, GooglePlaceDetails> = {};
    if (!stableKey) return initial;
    for (const id of stableKey.split('|')) {
      const cached = detailsCache.get(id);
      if (cached) initial[id] = cached;
    }
    return initial;
  });

  useEffect(() => {
    if (!stableKey) return;
    const ids = stableKey.split('|');

    // Sync any already-cached entries immediately
    setDetailsMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of ids) {
        const cached = detailsCache.get(id);
        if (cached && next[id] !== cached) {
          next[id] = cached;
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    let cancelled = false;
    void fetchPlaceDetailsBatch(ids).then((fetched) => {
      if (cancelled) return;
      const keys = Object.keys(fetched);
      if (keys.length === 0) return;
      setDetailsMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of keys) {
          if (next[k] !== fetched[k]) {
            next[k] = fetched[k];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [stableKey]);

  return detailsMap;
}

const WEEKDAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseIsoDateUtcMs(isoDate: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return dt.getTime();
}

function daysBetweenIso(fromIso: string, toIso: string): number | null {
  const fromMs = parseIsoDateUtcMs(fromIso);
  const toMs = parseIsoDateUtcMs(toIso);
  if (fromMs === null || toMs === null) return null;
  return Math.round((toMs - fromMs) / 86_400_000);
}

function addDaysToIso(isoDate: string, deltaDays: number): string | null {
  const baseMs = parseIsoDateUtcMs(isoDate);
  if (baseMs === null) return null;
  const dt = new Date(baseMs + deltaDays * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDateWithWeekday(isoDate: string): string {
  const ms = parseIsoDateUtcMs(isoDate);
  if (ms === null) return isoDate;
  return new Date(ms).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

/**
 * Parses an ISO date (YYYY-MM-DD) into a JS day-of-week (0 = Sunday .. 6 = Saturday) in UTC.
 */
function parseIsoWeekday(isoDate: string): number | null {
  const ms = parseIsoDateUtcMs(isoDate);
  if (ms === null) return null;
  return new Date(ms).getUTCDay();
}

const WEEKDAY_TOKEN_RE =
  /^(sun(?:s|days?)?|mon(?:s|days?)?|tue(?:s(?:days?)?)?|wed(?:s|nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:s|days?)?|sat(?:s|urdays?)?)(?=\b|\.)\.?/i;

function weekdayTokenToIndex(token: string): number | null {
  const prefix = token.toLowerCase().slice(0, 3);
  switch (prefix) {
    case 'sun':
      return 0;
    case 'mon':
      return 1;
    case 'tue':
      return 2;
    case 'wed':
      return 3;
    case 'thu':
      return 4;
    case 'fri':
      return 5;
    case 'sat':
      return 6;
    default:
      return null;
  }
}

/**
 * Extracts explicit closed weekdays (0 = Sun .. 6 = Sat) from a manual offline `hours_note`,
 * e.g. "Closed Mon", "Closed on Mondays & Tuesdays", "10am-6pm (Closed Tue–Wed)".
 * Intentionally matches only explicit "closed <weekday>" clauses to avoid false positives.
 */
export function parseClosedWeekdaysFromNote(hoursNote?: string | null): number[] {
  if (!hoursNote) return [];
  const text = hoursNote.trim();
  if (!text) return [];

  const closedDays = new Set<number>();
  const closedKeywordRe = /\bclosed\b/gi;
  let match: RegExpExecArray | null;

  while ((match = closedKeywordRe.exec(text)) !== null) {
    let rest = text.slice(match.index + match[0].length);
    rest = rest.replace(/^[\s:–—-]+/, '');
    rest = rest.replace(/^(?:on|every|all)\s+/i, '');

    let guard = 0;
    while (rest.length > 0 && guard < 14) {
      guard += 1;
      const dayMatch = rest.match(WEEKDAY_TOKEN_RE);
      if (!dayMatch) break;
      const startDay = weekdayTokenToIndex(dayMatch[1]);
      if (startDay === null) break;
      rest = rest.slice(dayMatch[0].length);

      const rangeMatch = rest.match(/^\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*/i);
      if (rangeMatch) {
        const afterRange = rest.slice(rangeMatch[0].length);
        const endMatch = afterRange.match(WEEKDAY_TOKEN_RE);
        if (endMatch) {
          const endDay = weekdayTokenToIndex(endMatch[1]);
          if (endDay !== null) {
            let cur = startDay;
            for (let step = 0; step < 7; step += 1) {
              closedDays.add(cur);
              if (cur === endDay) break;
              cur = (cur + 1) % 7;
            }
            rest = afterRange.slice(endMatch[0].length);
          } else {
            closedDays.add(startDay);
          }
        } else {
          closedDays.add(startDay);
        }
      } else {
        closedDays.add(startDay);
      }

      const listMatch = rest.match(/^\s*(?:,|&|\/|\+|\band\b)\s*(?:(?:on|every)\s+)?/i);
      if (!listMatch) break;
      rest = rest.slice(listMatch[0].length);
    }
  }

  return Array.from(closedDays).sort((a, b) => a - b);
}

/**
 * Parses a time label like "6:30 PM", "18:30", "9am", or "12:00 PM - 2:00 PM" into
 * minutes from midnight (start time) when a concrete clock time is present.
 */
export function parseTimeLabelMinutes(timeLabel?: string | null): number | null {
  if (!timeLabel) return null;
  const trimmed = timeLabel.trim();
  if (!trimmed) return null;

  // Match first explicit clock time, e.g. "6:30 PM", "6 PM", "18:30", "7:00am"
  const m = trimmed.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!m) return null;

  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3]?.toLowerCase() ?? null;

  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) return null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return hour * 60 + minute;
  }

  // Without AM/PM, require explicit colon (e.g. "18:30" or "09:00") so plain numbers like "Day 2" don't match
  if (!m[2] || hour < 0 || hour > 23) return null;
  return hour * 60 + minute;
}

function getWeekdayDescriptionForDay(descriptions: string[], dayOfWeek: number): string | null {
  if (!descriptions.length) return null;
  const fullName = WEEKDAY_NAMES_FULL[dayOfWeek];
  const byPrefix = descriptions.find((line) =>
    line.toLowerCase().startsWith(`${fullName.toLowerCase()}:`)
  );
  if (byPrefix) {
    return byPrefix.slice(byPrefix.indexOf(':') + 1).trim();
  }
  // Google Places returns weekdayDescriptions Monday (0) .. Sunday (6)
  const monIdx = (dayOfWeek + 6) % 7;
  const fallback = descriptions[monIdx];
  if (!fallback) return null;
  const colonIdx = fallback.indexOf(':');
  return colonIdx >= 0 ? fallback.slice(colonIdx + 1).trim() : fallback.trim();
}

/**
 * Checks whether a given day-of-week + minute-of-day falls inside any Google opening period.
 * Handles 24/7 places and overnight periods (e.g. Fri 6 PM -> Sat 2 AM).
 */
function isOpenAtWeekMinute(periods: GoogleOpeningPeriod[], dayOfWeek: number, minuteOfDay: number): boolean {
  if (periods.length === 0) return true;

  // Google represents Open 24/7 as a single period with open {day:0, hour:0, minute:0} and no close
  if (
    periods.length === 1 &&
    periods[0].open.day === 0 &&
    periods[0].open.hour === 0 &&
    periods[0].open.minute === 0 &&
    !periods[0].close
  ) {
    return true;
  }

  const WEEK_MINUTES = 7 * 24 * 60;
  const target = dayOfWeek * 1440 + minuteOfDay;

  for (const period of periods) {
    const start = period.open.day * 1440 + period.open.hour * 60 + period.open.minute;
    if (!period.close) {
      return true;
    }
    const end = period.close.day * 1440 + period.close.hour * 60 + period.close.minute;

    if (end > start) {
      if (target >= start && target < end) return true;
    } else {
      // Wraps across Saturday night -> Sunday morning
      const wrappedEnd = end + WEEK_MINUTES;
      if (
        (target >= start && target < wrappedEnd) ||
        (target + WEEK_MINUTES >= start && target + WEEK_MINUTES < wrappedEnd)
      ) {
        return true;
      }
    }
  }

  return false;
}

function hasAnyOpenPeriodOnDay(periods: GoogleOpeningPeriod[], dayOfWeek: number): boolean {
  if (periods.length === 0) return true;
  if (
    periods.length === 1 &&
    periods[0].open.day === 0 &&
    periods[0].open.hour === 0 &&
    periods[0].open.minute === 0 &&
    !periods[0].close
  ) {
    return true;
  }
  return periods.some((p) => p.open.day === dayOfWeek);
}

function hasScheduleData(hours?: GoogleOpeningHours | null): boolean {
  return Boolean(hours && (hours.weekdayDescriptions.length > 0 || hours.periods.length > 0));
}

/**
 * Evaluates a place's Google opening hours against a card's scheduled date & time.
 */
export function evaluatePlaceHoursForPlan(
  details: GooglePlaceDetails,
  itemDate: string | null,
  timeLabel: string | null,
  todayIso: string
): EvaluatedPlaceHours {
  const businessStatusWarning = formatBusinessStatusWarning(details.businessStatus);

  // Use currentOpeningHours (includes holiday/special closures) for unscheduled items
  // and any date within the next 7 days; use regularOpeningHours for dates further out.
  const isToday = Boolean(itemDate && itemDate === todayIso);
  const daysFromToday = itemDate ? daysBetweenIso(todayIso, itemDate) : null;
  const isWithinCurrentWeek = daysFromToday !== null && daysFromToday >= 0 && daysFromToday <= 6;
  const useCurrent = Boolean(
    hasScheduleData(details.currentOpeningHours) && (!itemDate || isWithinCurrentWeek)
  );
  const hours = useCurrent
    ? details.currentOpeningHours
    : details.regularOpeningHours ?? details.currentOpeningHours;

  const targetWeekday = itemDate ? parseIsoWeekday(itemDate) : parseIsoWeekday(todayIso) ?? new Date().getDay();
  const safeWeekday = targetWeekday ?? new Date().getDay();
  const dayLabel = isToday || !itemDate ? 'Today' : WEEKDAY_NAMES_SHORT[safeWeekday];

  if (!hours) {
    return {
      dayLabel,
      dayHoursText: null,
      isClosedDay: false,
      closedSource: null,
      timeConflict: null,
      businessStatusWarning,
      isUsingCurrentHours: useCurrent,
      weekdayDescriptions: []
    };
  }

  const dayHoursText = getWeekdayDescriptionForDay(hours.weekdayDescriptions, safeWeekday);
  const isClosedByText = Boolean(dayHoursText && /^closed\b/i.test(dayHoursText));
  const isClosedByPeriods = hours.periods.length > 0 && !hasAnyOpenPeriodOnDay(hours.periods, safeWeekday);
  const isClosedDay = isClosedByText || (isClosedByPeriods && !dayHoursText);

  let timeConflict: string | null = null;
  if (itemDate && isClosedDay) {
    timeConflict = `Closed ${WEEKDAY_NAMES_SHORT[safeWeekday]}`;
  } else if (itemDate && timeLabel && hours.periods.length > 0) {
    const mins = parseTimeLabelMinutes(timeLabel);
    if (mins !== null && !isOpenAtWeekMinute(hours.periods, safeWeekday, mins)) {
      timeConflict = `May be closed at ${timeLabel.trim()}`;
    }
  }

  return {
    dayLabel,
    dayHoursText,
    isClosedDay,
    closedSource: isClosedDay ? 'google' : null,
    timeConflict,
    businessStatusWarning,
    isUsingCurrentHours: useCurrent,
    weekdayDescriptions: hours.weekdayDescriptions
  };
}

/**
 * Evaluates a location's opening hours using live Google Place Details when available,
 * augmented by any explicit closed weekdays in the offline `hours_note` field.
 */
export function evaluateLocationHoursForPlan(params: {
  location: Pick<ItineraryLocation, 'hours_note'>;
  details: GooglePlaceDetails | null;
  itemDate: string | null;
  timeLabel: string | null;
  todayIso: string;
}): EvaluatedPlaceHours | null {
  const { location, details, itemDate, timeLabel, todayIso } = params;
  const base = details ? evaluatePlaceHoursForPlan(details, itemDate, timeLabel, todayIso) : null;
  const closedNoteDays = parseClosedWeekdaysFromNote(location.hours_note);

  if (closedNoteDays.length === 0) {
    return base;
  }

  const isToday = Boolean(itemDate && itemDate === todayIso);
  const targetWeekday = itemDate ? parseIsoWeekday(itemDate) : parseIsoWeekday(todayIso) ?? new Date().getDay();
  const safeWeekday = targetWeekday ?? new Date().getDay();
  const isClosedByNote = closedNoteDays.includes(safeWeekday);

  if (!isClosedByNote) {
    return base;
  }

  const closedLabel = itemDate ? `Closed ${WEEKDAY_NAMES_SHORT[safeWeekday]}` : null;

  if (base) {
    if (base.isClosedDay) {
      return base;
    }
    return {
      ...base,
      isClosedDay: true,
      closedSource: 'note',
      timeConflict: closedLabel ?? base.timeConflict
    };
  }

  return {
    dayLabel: isToday || !itemDate ? 'Today' : WEEKDAY_NAMES_SHORT[safeWeekday],
    dayHoursText: null,
    isClosedDay: true,
    closedSource: 'note',
    timeConflict: closedLabel,
    businessStatusWarning: null,
    isUsingCurrentHours: false,
    weekdayDescriptions: []
  };
}

/**
 * Suggests up to `maxSuggestions` open dates within a city's stay range for a place that is closed
 * on `excludeDate`. Picks the closest open dates to `excludeDate` and returns them chronologically.
 */
export function suggestOpenDatesForLocation(params: {
  details: GooglePlaceDetails | null;
  hoursNote?: string | null;
  city: City | null;
  excludeDate: string | null;
  todayIso: string;
  maxSuggestions?: number;
}): OpenDateSuggestion[] {
  const { details, hoursNote = null, city, excludeDate, todayIso, maxSuggestions = 3 } = params;
  if (!city) return [];

  const totalDays = daysBetweenIso(city.start_date, city.end_date);
  if (totalDays === null || totalDays < 0) return [];

  const hasHoursSource =
    hasScheduleData(details?.regularOpeningHours) ||
    hasScheduleData(details?.currentOpeningHours) ||
    parseClosedWeekdaysFromNote(hoursNote).length > 0;
  if (!hasHoursSource) return [];

  const maxSpan = Math.min(totalDays, 60);
  const candidates: Array<{ date: string; dist: number; isAfter: boolean }> = [];

  for (let offset = 0; offset <= maxSpan; offset += 1) {
    const iso = addDaysToIso(city.start_date, offset);
    if (!iso || iso === excludeDate) continue;

    const evalRes = evaluateLocationHoursForPlan({
      location: { hours_note: hoursNote },
      details,
      itemDate: iso,
      timeLabel: null,
      todayIso
    });
    if (evalRes?.isClosedDay) continue;

    const delta = excludeDate ? daysBetweenIso(excludeDate, iso) : offset;
    const dist = delta === null ? offset : Math.abs(delta);
    const isAfter = delta !== null && delta > 0;
    candidates.push({ date: iso, dist, isAfter });
  }

  candidates.sort((a, b) => {
    if (a.dist !== b.dist) return a.dist - b.dist;
    if (a.isAfter !== b.isAfter) return a.isAfter ? -1 : 1;
    return a.date.localeCompare(b.date);
  });

  return candidates
    .slice(0, maxSuggestions)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((c) => ({
      date: c.date,
      label: formatShortDateWithWeekday(c.date)
    }));
}

/**
 * Evaluates all locations on an itinerary plan (including collapsed locations #4+)
 * so cards, day banners, and the Today strip can highlight closed-day conflicts cleanly.
 */
export function evaluatePlanHoursSummary(
  item: ItineraryItem,
  placeDetailsById: Record<string, GooglePlaceDetails>,
  todayIso: string
): PlanHoursSummary {
  const spots = getItemLocations(item);
  const conflicts: PlanSpotConflict[] = [];
  let hasBusinessClosed = false;
  let businessClosedLabel: string | null = null;
  let closedDayCount = 0;
  let closedDayLabel: string | null = null;
  let closedTodayUnscheduledCount = 0;
  let timeConflictCount = 0;
  let firstTimeConflictLabel: string | null = null;

  const isToday = Boolean(item.item_date && item.item_date === todayIso);
  const targetWeekday = item.item_date ? parseIsoWeekday(item.item_date) : null;
  const closedDayShort =
    isToday
      ? 'today'
      : targetWeekday !== null
        ? WEEKDAY_NAMES_SHORT[targetWeekday]
        : 'this day';

  spots.forEach((spot, spotIndex) => {
    const details = spot.google_place_id ? (placeDetailsById[spot.google_place_id] ?? null) : null;
    const evaluated = evaluateLocationHoursForPlan({
      location: spot,
      details,
      itemDate: item.item_date,
      timeLabel: item.time_label,
      todayIso
    });
    if (!evaluated) return;

    const spotName = (spot.name || item.title).trim();

    if (evaluated.businessStatusWarning) {
      hasBusinessClosed = true;
      if (!businessClosedLabel || evaluated.businessStatusWarning === 'Permanently closed') {
        businessClosedLabel = evaluated.businessStatusWarning;
      }
      conflicts.push({
        spotIndex,
        spotName,
        kind: 'business_closed',
        label: evaluated.businessStatusWarning,
        source: 'google'
      });
      return;
    }

    if (evaluated.isClosedDay) {
      const source = evaluated.closedSource ?? 'google';
      if (item.item_date) {
        closedDayCount += 1;
        closedDayLabel = isToday ? 'Closed today' : (evaluated.timeConflict ?? `Closed ${closedDayShort}`);
        conflicts.push({
          spotIndex,
          spotName,
          kind: 'closed_day',
          label: closedDayLabel,
          source
        });
      } else {
        closedTodayUnscheduledCount += 1;
        conflicts.push({
          spotIndex,
          spotName,
          kind: 'closed_day',
          label: 'Closed today',
          source
        });
      }
      return;
    }

    if (item.item_date && evaluated.timeConflict) {
      timeConflictCount += 1;
      if (!firstTimeConflictLabel) firstTimeConflictLabel = evaluated.timeConflict;
      conflicts.push({
        spotIndex,
        spotName,
        kind: 'time_conflict',
        label: evaluated.timeConflict,
        source: 'google'
      });
    }
  });

  let primaryBadge: PlanHoursSummary['primaryBadge'] = null;
  if (hasBusinessClosed && businessClosedLabel) {
    primaryBadge = { kind: 'business_closed', label: businessClosedLabel };
  } else if (closedDayCount > 0) {
    const label =
      spots.length <= 1 || closedDayCount === spots.length
        ? (closedDayLabel ?? `Closed ${closedDayShort}`)
        : `${closedDayCount} ${closedDayCount === 1 ? 'spot' : 'spots'} closed ${closedDayShort}`;
    primaryBadge = { kind: 'closed_day', label };
  } else if (timeConflictCount > 0) {
    primaryBadge = {
      kind: 'time_conflict',
      label: timeConflictCount === 1 && firstTimeConflictLabel ? firstTimeConflictLabel : 'Hours conflict'
    };
  }

  return {
    conflicts,
    hasBusinessClosed,
    hasClosedDayConflict: closedDayCount > 0,
    hasClosedTodayUnscheduled: closedTodayUnscheduledCount > 0,
    hasTimeConflict: timeConflictCount > 0,
    primaryBadge
  };
}

function formatCompactClockTime(hour24: number, minute: number): string {
  const normalizedHour = ((hour24 % 24) + 24) % 24;
  const suffix = normalizedHour >= 12 ? 'PM' : 'AM';
  const hour12 = normalizedHour % 12 === 0 ? 12 : normalizedHour % 12;
  if (minute === 0) return `${hour12} ${suffix}`;
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/**
 * Evaluates a pinned location's current open/closed status for the Map screen:
 * 1. `business_closed` (red) — permanently or temporarily closed on Google Maps
 * 2. `closed_today` (red) — closed all day today (Google hours or offline `hours_note`)
 * 3. `closed_now` (amber) — open today, but closed right now due to store hours
 *    (includes "Opens <time>" when an opening period comes later today)
 * 4. Open now (`isOpenNow: true`) — verified open right now
 */
export function evaluateLocationClosedToday(params: {
  location?: Pick<ItineraryLocation, 'hours_note'> | null;
  details: GooglePlaceDetails | null;
  todayIso: string;
  currentMinuteOfDay?: number | null;
}): LocationClosedTodayStatus {
  const { location, details, todayIso, currentMinuteOfDay = null } = params;
  if (!location && !details) {
    return { isClosed: false, isOpenNow: false, kind: null, label: null, shortLabel: null, source: null };
  }

  const evaluated = evaluateLocationHoursForPlan({
    location: location ?? {},
    details,
    itemDate: null,
    timeLabel: null,
    todayIso
  });

  if (!evaluated) {
    return { isClosed: false, isOpenNow: false, kind: null, label: null, shortLabel: null, source: null };
  }

  if (evaluated.businessStatusWarning) {
    return {
      isClosed: true,
      isOpenNow: false,
      kind: 'business_closed',
      label: evaluated.businessStatusWarning,
      shortLabel:
        evaluated.businessStatusWarning === 'Permanently closed' ? 'Perm. closed' : 'Temp. closed',
      source: 'google'
    };
  }

  if (evaluated.isClosedDay) {
    return {
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_today',
      label: 'Closed today',
      shortLabel: 'Closed today',
      source: evaluated.closedSource ?? 'google'
    };
  }

  const hours = hasScheduleData(details?.currentOpeningHours)
    ? details!.currentOpeningHours
    : (details?.regularOpeningHours ?? details?.currentOpeningHours ?? null);
  const targetWeekday = parseIsoWeekday(todayIso);

  if (
    typeof currentMinuteOfDay === 'number' &&
    Number.isFinite(currentMinuteOfDay) &&
    hours &&
    hours.periods.length > 0 &&
    targetWeekday !== null
  ) {
    const openNow = isOpenAtWeekMinute(hours.periods, targetWeekday, currentMinuteOfDay);
    if (!openNow) {
      const upcomingToday = hours.periods
        .filter((p) => p.open.day === targetWeekday)
        .map((p) => ({
          hour: p.open.hour,
          minute: p.open.minute,
          totalMin: p.open.hour * 60 + p.open.minute
        }))
        .filter((p) => p.totalMin > currentMinuteOfDay)
        .sort((a, b) => a.totalMin - b.totalMin)[0];

      if (upcomingToday) {
        const opensAt = formatCompactClockTime(upcomingToday.hour, upcomingToday.minute);
        return {
          isClosed: true,
          isOpenNow: false,
          kind: 'closed_now',
          label: `Closed now · Opens ${opensAt}`,
          shortLabel: `Opens ${opensAt}`,
          source: 'google'
        };
      }

      return {
        isClosed: true,
        isOpenNow: false,
        kind: 'closed_now',
        label: 'Closed now',
        shortLabel: 'Closed now',
        source: 'google'
      };
    }

    return {
      isClosed: false,
      isOpenNow: true,
      kind: null,
      label: 'Open now',
      shortLabel: null,
      source: 'google'
    };
  }

  // Fallback when city timezone or opening periods aren't available: use Google's server-computed openNow
  const openNowFlag =
    typeof details?.currentOpeningHours?.openNow === 'boolean'
      ? details.currentOpeningHours.openNow
      : typeof details?.regularOpeningHours?.openNow === 'boolean'
        ? details.regularOpeningHours.openNow
        : null;

  if (openNowFlag === false) {
    return {
      isClosed: true,
      isOpenNow: false,
      kind: 'closed_now',
      label: 'Closed now',
      shortLabel: 'Closed now',
      source: 'google'
    };
  }

  if (openNowFlag === true) {
    return {
      isClosed: false,
      isOpenNow: true,
      kind: null,
      label: 'Open now',
      shortLabel: null,
      source: 'google'
    };
  }

  return { isClosed: false, isOpenNow: false, kind: null, label: null, shortLabel: null, source: null };
}


