import type { CheckIn, City, ItineraryItem, ItineraryLocation, Stay, Traveler } from '../data/types';
import {
  compareCheckInsForDisplay,
  formatCheckInPinName,
  formatCheckInPinSubtitle,
  getCheckInState,
  type VisibleCheckInPhase
} from './checkIns';
import { getItemLocations, getLocationPinKey } from './itineraryLocations';
import type { SavedMapOrigin } from './mapOriginPrefs';
import { haversineMeters } from './routing';
import { safeHttpUrl } from './url';

export type MapPinKind = 'hotel' | 'food' | 'coffee' | 'bars' | 'sight' | 'transit' | 'checkin';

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
  checkInPhase?: VisibleCheckInPhase;
  checkInEtaMinutes?: number | null;
  initials?: string;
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
  transit: '#2563eb',
  checkin: '#059669'
};

export const PIN_LABELS: Record<MapPinKind, string> = {
  hotel: 'Hotel',
  food: 'Food',
  coffee: 'Coffee',
  bars: 'Bar',
  sight: 'Sight',
  transit: 'Transit',
  checkin: 'Check-In'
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

export function filterRecentCityCheckIns(
  checkIns: CheckIn[],
  cityId: number,
  nowMs = Date.now()
): CheckIn[] {
  return checkIns
    .filter(
      (c) => (c.city_id === null || c.city_id === cityId) && getCheckInState(c, nowMs).isVisible
    )
    .sort((a, b) => compareCheckInsForDisplay(a, b, nowMs));
}

export function buildCityMapPins(params: {
  cityId: number;
  stays: Stay[];
  items: ItineraryItem[];
  cityCheckIns: CheckIn[];
  travelers: Traveler[];
  currentTravelerId: number;
  nowMs?: number;
}): MapPinItem[] {
  const { cityId, stays, items, cityCheckIns, travelers, currentTravelerId, nowMs } = params;
  const resolvedNowMs = nowMs ?? Date.now();
  const travelerById = new Map(travelers.map((t) => [t.id, t.display_name]));
  const travelerObjById = new Map(travelers.map((t) => [t.id, t]));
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

  for (const ci of cityCheckIns) {
    const t = travelerObjById.get(ci.traveler_id);
    if (!t) continue;
    const state = getCheckInState(ci, resolvedNowMs);
    if (!state.isVisible || state.phase === 'expired') continue;
    list.push({
      key: `checkin-${ci.traveler_id}`,
      kind: 'checkin',
      name: formatCheckInPinName(t.display_name, state),
      subtitle: formatCheckInPinSubtitle(ci, resolvedNowMs),
      details: ci.note,
      lat: ci.lat,
      lng: ci.lng,
      checkInPhase: state.phase,
      checkInEtaMinutes: state.etaMinutes,
      initials: t.initials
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
      name: 'My Live GPS Location',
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
