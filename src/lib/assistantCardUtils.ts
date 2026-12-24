import type { TripData } from '../data/fallbackSeed';
import type { City } from '../data/types';
import {
  extractLocationInputs,
  getActionLocationInputs,
  type ActionCardState,
  type AssistantAction,
  type AssistantLocationInput
} from './assistantService';
import { formatBusinessStatusWarning } from './placeDetails';
import type { PlaceResult } from './placeSearch';

export interface ActionCityWarningSuggestion {
  type: 'switch_city' | 'set_date';
  label: string;
  cityId?: number | null;
  date?: string;
}

export interface ActionCityWarning {
  id: string;
  kind: 'date_city_mismatch' | 'location_city_mismatch' | 'business_closed';
  severity?: 'error' | 'warning';
  message: string;
  suggestions: ActionCityWarningSuggestion[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CITY_PIN_MISMATCH_KM = 85;
const CITY_PIN_FAR_ANYWHERE_KM = 150;

export function formatIsoDateShort(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

function formatIsoDateCompact(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatCityDateRange(city: City): string {
  if (city.start_date === city.end_date) {
    return formatIsoDateCompact(city.start_date);
  }
  return `${formatIsoDateCompact(city.start_date)}–${formatIsoDateCompact(city.end_date)}`;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isEditableAssistantAction(action: AssistantAction): boolean {
  return (
    action.tool === 'add_plan' ||
    action.tool === 'update_plan' ||
    action.tool === 'save_travel_day'
  );
}

/**
 * Checks pending plan drafts for common issues before confirming:
 * 1. A matched venue is marked Permanently closed or Temporarily closed on Google Maps.
 * 2. The chosen date falls outside the chosen city's date range (and optionally matches another trip city).
 * 3. A resolved map location pin is far from the chosen city (and optionally closer to another trip city).
 */
export function getPlanCityWarnings(params: {
  cityId: number | null;
  itemDate: string | null;
  locations: AssistantLocationInput[];
  resolvedPlace?: PlaceResult | null;
  resolvedPlaces?: Record<string, PlaceResult>;
  cities: City[];
}): ActionCityWarning[] {
  const { cityId, itemDate, locations, resolvedPlace, resolvedPlaces, cities } = params;
  const warnings: ActionCityWarning[] = [];

  // Collect deduplicated resolved places (used for both closed-venue and city-distance checks)
  const seenPlaceIds = new Set<string>();
  const matchedEntries: Array<{ label: string; place: PlaceResult }> = [];

  for (const loc of locations) {
    const key = loc.name.trim().toLowerCase();
    if (!key) continue;
    const place =
      resolvedPlaces?.[key] ?? (locations.length === 1 ? (resolvedPlace ?? null) : null);
    if (!place) continue;
    const dedupeKey =
      place.googlePlaceId ||
      `${place.name.toLowerCase()}::${Number.isFinite(place.lat) ? place.lat.toFixed(3) : 'x'},${Number.isFinite(place.lng) ? place.lng.toFixed(3) : 'y'}`;
    if (seenPlaceIds.has(dedupeKey)) continue;
    seenPlaceIds.add(dedupeKey);
    matchedEntries.push({ label: place.name || loc.name, place });
  }

  // 1. Closed-venue check (applies to both city-specific and trip-wide plans)
  for (const { label, place } of matchedEntries) {
    const closedLabel = formatBusinessStatusWarning(place.businessStatus);
    if (closedLabel) {
      warnings.push({
        id: `business-closed-${place.googlePlaceId || label}`,
        kind: 'business_closed',
        severity: 'error',
        message: `"${label}" is marked ${closedLabel.toLowerCase()} on Google Maps. Consider picking another spot before confirming.`,
        suggestions: []
      });
    }
  }

  if (cityId === null || cities.length === 0) return warnings;

  const selectedCity = cities.find((c) => c.id === cityId);
  if (!selectedCity) return warnings;

  const suggestedSwitchCityIds = new Set<number>();

  // 2. Date vs. city date range
  if (itemDate && ISO_DATE_RE.test(itemDate)) {
    const insideSelected =
      itemDate >= selectedCity.start_date && itemDate <= selectedCity.end_date;

    if (!insideSelected) {
      const matchingCities = cities.filter(
        (c) => c.id !== selectedCity.id && itemDate >= c.start_date && itemDate <= c.end_date
      );

      if (matchingCities.length === 1) {
        const match = matchingCities[0];
        suggestedSwitchCityIds.add(match.id);
        warnings.push({
          id: `date-mismatch-${selectedCity.id}-${match.id}-${itemDate}`,
          kind: 'date_city_mismatch',
          severity: 'warning',
          message: `${formatIsoDateShort(itemDate)} is during ${match.name} (${formatCityDateRange(match)}), not ${selectedCity.name} (${formatCityDateRange(selectedCity)}).`,
          suggestions: [
            {
              type: 'switch_city',
              cityId: match.id,
              label: `Switch to ${match.name}`
            }
          ]
        });
      } else if (matchingCities.length > 1) {
        for (const m of matchingCities) suggestedSwitchCityIds.add(m.id);
        const names = matchingCities.map((c) => c.name).join(' / ');
        warnings.push({
          id: `date-mismatch-multi-${selectedCity.id}-${itemDate}`,
          kind: 'date_city_mismatch',
          severity: 'warning',
          message: `${formatIsoDateShort(itemDate)} falls during ${names}, not ${selectedCity.name} (${formatCityDateRange(selectedCity)}).`,
          suggestions: matchingCities.slice(0, 2).map((c) => ({
            type: 'switch_city' as const,
            cityId: c.id,
            label: `Switch to ${c.name}`
          }))
        });
      } else {
        warnings.push({
          id: `date-outside-${selectedCity.id}-${itemDate}`,
          kind: 'date_city_mismatch',
          severity: 'warning',
          message: `${formatIsoDateShort(itemDate)} is outside ${selectedCity.name}’s dates (${formatCityDateRange(selectedCity)}).`,
          suggestions: [
            {
              type: 'set_date',
              date: selectedCity.start_date,
              label: `Use ${formatIsoDateCompact(selectedCity.start_date)}`
            }
          ]
        });
      }
    }
  }

  // 3. Resolved location pin vs. city center
  for (const { label, place } of matchedEntries) {
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
    const distToSelected = haversineDistanceKm(
      place.lat,
      place.lng,
      selectedCity.center_lat,
      selectedCity.center_lng
    );

    if (distToSelected <= CITY_PIN_MISMATCH_KM) continue;

    let nearestOther: { city: City; km: number } | null = null;
    for (const c of cities) {
      if (c.id === selectedCity.id) continue;
      const km = haversineDistanceKm(place.lat, place.lng, c.center_lat, c.center_lng);
      if (!nearestOther || km < nearestOther.km) {
        nearestOther = { city: c, km };
      }
    }

    if (
      nearestOther &&
      nearestOther.km <= CITY_PIN_MISMATCH_KM &&
      nearestOther.km < distToSelected * 0.65
    ) {
      const target = nearestOther.city;
      warnings.push({
        id: `pin-mismatch-${selectedCity.id}-${target.id}-${label}`,
        kind: 'location_city_mismatch',
        severity: 'warning',
        message: `"${label}" appears to be near ${target.name} (~${Math.round(nearestOther.km)} km away), not ${selectedCity.name}.`,
        suggestions: suggestedSwitchCityIds.has(target.id)
          ? []
          : [
              {
                type: 'switch_city',
                cityId: target.id,
                label: `Switch to ${target.name}`
              }
            ]
      });
      suggestedSwitchCityIds.add(target.id);
    } else if (distToSelected > CITY_PIN_FAR_ANYWHERE_KM) {
      warnings.push({
        id: `pin-far-${selectedCity.id}-${label}`,
        kind: 'location_city_mismatch',
        severity: 'warning',
        message: `"${label}" matched ~${Math.round(distToSelected)} km from ${selectedCity.name}. Double-check the city or place name.`,
        suggestions: []
      });
    }
  }

  return warnings;
}

export function getActionCardCityWarnings(
  card: ActionCardState,
  tripData: TripData
): ActionCityWarning[] {
  const { action } = card;
  if (action.tool !== 'add_plan' && action.tool !== 'update_plan') return [];

  const args = action.args;
  const existingItem =
    action.tool === 'update_plan' && typeof args.item_id === 'number'
      ? (tripData.itineraryItems.find((it) => it.id === args.item_id) ?? null)
      : null;

  const cityId: number | null =
    args.city_id === null
      ? null
      : typeof args.city_id === 'number'
        ? args.city_id
        : (existingItem?.city_id ?? null);

  const itemDate: string | null =
    args.item_date === null
      ? null
      : typeof args.item_date === 'string'
        ? args.item_date
        : (existingItem?.item_date ?? null);

  const locations = getActionLocationInputs(action);

  return getPlanCityWarnings({
    cityId,
    itemDate,
    locations,
    resolvedPlace: card.resolvedPlace,
    resolvedPlaces: card.resolvedPlaces,
    cities: tripData.cities
  });
}

export function rebuildActionSummary(action: AssistantAction, tripData: TripData): string {
  const args = action.args;

  if (action.tool === 'add_plan') {
    const title =
      typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'New plan';
    const locs = getActionLocationInputs(action);
    return locs.length > 1 ? `Add "${title}" (${locs.length} locations)` : `Add "${title}"`;
  }

  if (action.tool === 'update_plan') {
    const existingItem =
      typeof args.item_id === 'number'
        ? (tripData.itineraryItems.find((it) => it.id === args.item_id) ?? null)
        : null;
    const title =
      typeof args.title === 'string' && args.title.trim()
        ? args.title.trim()
        : (existingItem?.title ?? 'plan');
    const addLocs = extractLocationInputs(args.add_locations);
    const removeLocs = Array.isArray(args.remove_locations)
      ? args.remove_locations.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
      : [];

    if (addLocs.length > 0 && removeLocs.length === 0) {
      return `Add ${addLocs.length} ${addLocs.length === 1 ? 'location' : 'locations'} to "${title}"`;
    }
    if (removeLocs.length > 0 && addLocs.length === 0) {
      return `Remove ${removeLocs.length} ${removeLocs.length === 1 ? 'location' : 'locations'} from "${title}"`;
    }
    return `Update "${title}"`;
  }

  if (action.tool === 'save_travel_day') {
    const title =
      typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Travel day';
    const isUpdate = typeof args.travel_day_id === 'number';
    return isUpdate ? `Update travel day "${title}"` : `Add travel day "${title}"`;
  }

  return action.summary;
}
