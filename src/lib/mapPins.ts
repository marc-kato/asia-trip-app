import type { City, ItineraryItem, ItineraryLocation, Stay, Traveler } from '../data/types';
import { getItemLocations, getLocationPinKey } from './itineraryLocations';
import type { SavedMapOrigin } from './mapOriginPrefs';
import { haversineMeters } from './routing';
import { safeHttpUrl } from './url';

export type MapPinKind = 'hotel' | 'food' | 'coffee' | 'bars' | 'sight' | 'transit';

export interface MapPinItem {
  key: string;
  kind: MapPinKind;
  name: string;
  subtitle: string;
  locationNote?: string | null;
  details: string | null;
  url?: string | null;
  lat: number;
  lng: number;
  isUserHotel?: boolean;
  location?: ItineraryLocation | null;
  itemDate?: string | null;
  timeLabel?: string | null;
}

export interface MapOriginPoint {
  key: string;
  name: string;
  lat: number;
  lng: number;
  isFallbackCenter: boolean;
}

export const PIN_COLORS: Record<MapPinKind, string> = {
  hotel: '#0f766e',
  food: '#ea580c',
  coffee: '#92400e',
  bars: '#be185d',
  sight: '#7c3aed',
  transit: '#2563eb'
};

export const PIN_LABELS: Record<MapPinKind, string> = {
  hotel: 'Hotel',
  food: 'Food',
  coffee: 'Coffee',
  bars: 'Bar',
  sight: 'Sight',
  transit: 'Transit'
};

const COFFEE_KEYWORD_RE =
  /\b(coffee|koffee|cafes?|espresso|roaster(?:y|s)?|latte|cappuccino|pour[- ]?over|matcha|tea\s*house|teahouse|tea\s*room|tea\s*bar|boba|bubble\s*tea|milk\s*tea|kissaten|kopitiam)\b/i;

const NON_COFFEE_TITLE_RE =
  /\b(dinner|lunch|breakfast|brunch|food|eat|eats|restaurant|ramen|noodle|dim\s*sum|sushi|bbq|street\s*food|night\s*market|bars?|drinks|cocktail)\b/i;

function normalizeForKeywordMatch(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Returns true if any provided text mentions coffee shop / café / tea house keywords.
 * Used as a fallback for legacy 'food' pins that haven't been re-tagged to 'coffee'.
 */
export function isCoffeePlaceText(...parts: Array<string | null | undefined>): boolean {
  return parts.some((part) => {
    if (!part) return false;
    return COFFEE_KEYWORD_RE.test(normalizeForKeywordMatch(part));
  });
}

function resolveLocationPinKind(
  item: ItineraryItem,
  loc: ItineraryLocation,
  isMulti: boolean
): MapPinKind {
  if (item.category === 'coffee') return 'coffee';
  if (item.category === 'bars') return 'bars';
  if (item.category === 'food') {
    if (isCoffeePlaceText(loc.name, loc.note)) return 'coffee';
    if (!isMulti && isCoffeePlaceText(item.title, item.notes)) return 'coffee';
    if (
      isMulti &&
      isCoffeePlaceText(item.title) &&
      !NON_COFFEE_TITLE_RE.test(normalizeForKeywordMatch(item.title))
    ) {
      return 'coffee';
    }
    return 'food';
  }
  if (item.category === 'sight' || item.category === 'special') return 'sight';
  return 'transit';
}

export function formatTimeAgo(iso: string, nowMs = Date.now()): string {
  const diffMin = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function buildCityMapPins(params: {
  cityId: number;
  stays: Stay[];
  items: ItineraryItem[];
  travelers: Traveler[];
  currentTravelerId: number;
}): MapPinItem[] {
  const { cityId, stays, items, travelers, currentTravelerId } = params;
  const travelerById = new Map(travelers.map((t) => [t.id, t.display_name]));
  const list: MapPinItem[] = [];

  for (const s of stays) {
    if (s.city_id !== cityId || s.lat === null || s.lng === null) continue;
    const guests = s.traveler_ids.map((id) => travelerById.get(id)).filter(Boolean).join(', ');
    list.push({
      key: `stay-${s.id}`,
      kind: 'hotel',
      name: s.name,
      subtitle: guests ? `Guests: ${guests}` : 'Hotel / Stay',
      details: s.address || s.notes,
      lat: s.lat,
      lng: s.lng,
      isUserHotel: s.traveler_ids.includes(currentTravelerId)
    });
  }

  for (const it of items) {
    if (it.city_id !== cityId) continue;
    const locs = getItemLocations(it);
    if (locs.length === 0) continue;
    const dateTimeSubtitle = `${it.item_date ?? 'Anytime Idea'}${it.time_label ? ` · ${it.time_label}` : ''}`;
    const isMulti = locs.length > 1;

    locs.forEach((loc, idx) => {
      if (loc.lat === null || loc.lng === null) return;
      const kind = resolveLocationPinKind(it, loc, isMulti);
      const locationNote = loc.note?.trim() || null;
      const detailParts: string[] = [];
      if (!isMulti && it.title && it.title !== loc.name) {
        detailParts.push(it.title);
      }
      if (it.notes) detailParts.push(it.notes);

      list.push({
        key: getLocationPinKey(it.id, idx),
        kind,
        name: loc.name || it.title,
        subtitle: isMulti ? `${it.title} · ${dateTimeSubtitle}` : dateTimeSubtitle,
        locationNote,
        details: detailParts.length > 0 ? detailParts.join(' — ') : null,
        url: safeHttpUrl(loc.url) ?? safeHttpUrl(it.url),
        lat: loc.lat,
        lng: loc.lng,
        location: loc,
        itemDate: it.item_date,
        timeLabel: it.time_label
      });
    });
  }

  return list;
}

/**
 * Automatic base origin: user's assigned hotel in this city > first hotel > city center.
 */
export function resolveAutoBaseOrigin(
  pins: MapPinItem[],
  city: Pick<City, 'name' | 'center_lat' | 'center_lng'>
): MapOriginPoint {
  const myHotel = pins.find((p) => p.isUserHotel) ?? pins.find((p) => p.kind === 'hotel');
  if (myHotel) {
    return {
      key: myHotel.key,
      name: myHotel.name,
      lat: myHotel.lat,
      lng: myHotel.lng,
      isFallbackCenter: false
    };
  }
  return {
    key: 'center',
    name: `${city.name} Center`,
    lat: city.center_lat,
    lng: city.center_lng,
    isFallbackCenter: true
  };
}

export function resolveActiveOrigin(params: {
  useGpsOrigin: boolean;
  gpsCoords: { lat: number; lng: number } | null;
  savedOrigin: SavedMapOrigin;
  pins: MapPinItem[];
  autoBaseOrigin: MapOriginPoint;
}): MapOriginPoint {
  const { useGpsOrigin, gpsCoords, savedOrigin, pins, autoBaseOrigin } = params;
  if (useGpsOrigin && gpsCoords) {
    return {
      key: 'gps',
      name: 'My Location',
      lat: gpsCoords.lat,
      lng: gpsCoords.lng,
      isFallbackCenter: false
    };
  }
  if (savedOrigin.type === 'custom') {
    return {
      key: 'custom',
      name: savedOrigin.name,
      lat: savedOrigin.lat,
      lng: savedOrigin.lng,
      isFallbackCenter: false
    };
  }
  if (savedOrigin.type === 'pin') {
    const found = pins.find((p) => p.key === savedOrigin.pinKey);
    if (found) {
      return {
        key: found.key,
        name: found.name,
        lat: found.lat,
        lng: found.lng,
        isFallbackCenter: false
      };
    }
  }
  return autoBaseOrigin;
}

export function sortPinsByDistance(
  visiblePins: MapPinItem[],
  activeOrigin: MapOriginPoint
): Array<{ pin: MapPinItem; dist: number | null }> {
  return [...visiblePins]
    .map((pin) => ({
      pin,
      dist:
        activeOrigin.key === pin.key
          ? null
          : haversineMeters(activeOrigin.lat, activeOrigin.lng, pin.lat, pin.lng)
    }))
    .sort((a, b) => {
      if (a.dist === null && b.dist === null) return 0;
      if (a.dist === null) return -1;
      if (b.dist === null) return 1;
      return a.dist - b.dist;
    });
}

const ADDRESS_CUE_RE =
  /\d|\b(st|street|rd|road|ave|avenue|blvd|lane|ln|alley|soi|rua|estrada|av\.?|travessa|largo|cal[çc]ada|floor|fl|g\/f|ug\/f|lg\/f|b\d|shop|unit|suite|no\.?|tower|plaza|mall|building|bldg|centre|center|district|quarter|ward|khwaeng|khet|ban|hong kong|kowloon|new territories|central|sheung wan|wan chai|causeway bay|tsim sha tsui|mong kok|sai ying pun|macau|macao|cotai|taipa|coloane|vientiane|luang prabang|laos|lao pdr|bangkok|silom|sukhumvit|sathorn|thailand)\b/i;

const LEADING_UNIT_OR_NUMBER_RE =
  /^(?:\d+[a-z]?(?:[-–]\d+[a-z]?)?|(?:no\.?|unit|shop|suite|rm|room|flat|lot|blk|block)\s*[a-z0-9-]+|(?:g|ug|lg|b\d*|\d+(?:st|nd|rd|th)?)\s*\/\s*f|\d+(?:st|nd|rd|th)?\s*(?:fl|floor))$/i;

const GENERIC_REGION_SEGMENT_RE =
  /^(?:hong kong|macau|macao|china|thailand|laos|lao pdr|bangkok|vientiane|luang prabang|sar|\d{4,6})$/i;

/**
 * Trims trailing street addresses from Google Places / OSM full labels
 * (e.g., "Bakehouse, 5 Staunton St, Central, Hong Kong" -> "Bakehouse")
 * while preserving normal titles and unit/street-number prefixes.
 */
export function formatShortPinName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed.includes(',')) return trimmed;

  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length < 2) return trimmed;

  const rest = parts.slice(1).join(', ');
  const looksLikeAddress = parts.length >= 3 || ADDRESS_CUE_RE.test(rest);
  if (!looksLikeAddress) return trimmed;

  if (LEADING_UNIT_OR_NUMBER_RE.test(parts[0]) && parts.length >= 2) {
    return `${parts[0]}, ${parts[1]}`;
  }
  return parts[0];
}

function extractNeighborhoodQualifier(rawName: string, baseShort: string): string | null {
  const parts = rawName
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length < 2) return null;

  const startIdx = baseShort.includes(',') ? 2 : 1;
  const remaining = parts.slice(startIdx);
  if (remaining.length === 0) return null;

  const specific = remaining.filter(
    (seg) => !GENERIC_REGION_SEGMENT_RE.test(seg) && seg.toLowerCase() !== baseShort.toLowerCase()
  );
  if (specific.length > 0) {
    // Google/OSM addresses put neighborhood/district right before city/country
    return specific[specific.length - 1];
  }
  return remaining[0];
}

/**
 * Builds clean, concise display labels for a set of map pins, automatically
 * disambiguating duplicate venue names (e.g., "Bakehouse · Central" vs "Bakehouse · Wan Chai").
 */
export function buildShortPinLabelMap(
  pins: ReadonlyArray<{ key: string; name: string }>
): Map<string, string> {
  const baseByKey = new Map<string, string>();
  const baseCounts = new Map<string, number>();

  for (const p of pins) {
    const base = formatShortPinName(p.name);
    baseByKey.set(p.key, base);
    const norm = base.toLowerCase();
    baseCounts.set(norm, (baseCounts.get(norm) ?? 0) + 1);
  }

  const candidateByKey = new Map<string, string>();
  const candidateCounts = new Map<string, number>();

  for (const p of pins) {
    const base = baseByKey.get(p.key) ?? p.name;
    let label = base;
    if ((baseCounts.get(base.toLowerCase()) ?? 0) > 1) {
      const qualifier = extractNeighborhoodQualifier(p.name, base);
      if (qualifier) {
        label = `${base} · ${qualifier}`;
      }
    }
    candidateByKey.set(p.key, label);
    const norm = label.toLowerCase();
    candidateCounts.set(norm, (candidateCounts.get(norm) ?? 0) + 1);
  }

  const result = new Map<string, string>();
  for (const p of pins) {
    const candidate = candidateByKey.get(p.key) ?? p.name;
    if ((candidateCounts.get(candidate.toLowerCase()) ?? 0) > 1) {
      // Still collided (e.g., two pins in the same neighborhood) — keep the next street segment
      const parts = p.name
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      result.set(p.key, parts.length >= 2 ? `${parts[0]} · ${parts[1]}` : p.name.trim());
    } else {
      result.set(p.key, candidate);
    }
  }

  return result;
}

