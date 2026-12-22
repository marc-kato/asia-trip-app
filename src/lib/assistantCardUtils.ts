import type { TripData } from '../data/fallbackSeed';
import type {
  City,
  ItemCategory,
  ItemScope,
  ItemStatus,
  ItineraryItem,
  ItineraryLocation,
  TransitMode,
  TravelDay
} from '../data/types';
import {
  extractLocationInputs,
  getActionLocationInputs,
  type ActionCardState,
  type AssistantAction,
  type AssistantLocationInput
} from './assistantService';
import { getItemLocations } from './itineraryLocations';
import type { PlaceResult } from './placeSearch';

export interface PlanModalInitialDraft {
  city_id?: number | null;
  title?: string;
  item_date?: string | null;
  time_label?: string | null;
  category?: ItemCategory;
  transit_mode?: TransitMode | null;
  status?: ItemStatus;
  scope?: ItemScope;
  traveler_ids?: number[];
  locations?: ItineraryLocation[];
  notes?: string | null;
  url?: string | null;
}

export interface TravelDayModalInitialDraft {
  day_date?: string;
  time_label?: string | null;
  title?: string;
  notes?: string | null;
  icon?: TransitMode | null;
  scope?: ItemScope;
  traveler_ids?: number[];
}

export interface ActionCityWarningSuggestion {
  type: 'switch_city' | 'set_date';
  label: string;
  cityId?: number | null;
  date?: string;
}

export interface ActionCityWarning {
  id: string;
  kind: 'date_city_mismatch' | 'location_city_mismatch';
  message: string;
  suggestions: ActionCityWarningSuggestion[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CITY_PIN_MISMATCH_KM = 85;
const CITY_PIN_FAR_ANYWHERE_KM = 150;

export function formatIsoDateShort(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatIsoDateCompact(iso: string): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
 * Checks pending plan drafts for two common "wrong city" issues:
 * 1. The chosen date falls outside the chosen city's date range (and optionally matches another trip city).
 * 2. A resolved map location pin is far from the chosen city (and optionally closer to another trip city).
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
  if (cityId === null || cities.length === 0) return [];

  const selectedCity = cities.find((c) => c.id === cityId);
  if (!selectedCity) return [];

  const warnings: ActionCityWarning[] = [];
  const suggestedSwitchCityIds = new Set<number>();

  // 1. Date vs. city date range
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

  // 2. Resolved location pin vs. city center
  const seenPlaceIds = new Set<string>();
  const matchedEntries: Array<{ label: string; place: PlaceResult }> = [];

  for (const loc of locations) {
    const key = loc.name.trim().toLowerCase();
    if (!key) continue;
    const place =
      resolvedPlaces?.[key] ?? (locations.length === 1 ? (resolvedPlace ?? null) : null);
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
    const dedupeKey = place.googlePlaceId || `${place.name.toLowerCase()}::${place.lat.toFixed(3)},${place.lng.toFixed(3)}`;
    if (seenPlaceIds.has(dedupeKey)) continue;
    seenPlaceIds.add(dedupeKey);
    matchedEntries.push({ label: place.name || loc.name, place });
  }

  for (const { label, place } of matchedEntries) {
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

    if (nearestOther && nearestOther.km <= CITY_PIN_MISMATCH_KM && nearestOther.km < distToSelected * 0.65) {
      const target = nearestOther.city;
      warnings.push({
        id: `pin-mismatch-${selectedCity.id}-${target.id}-${label}`,
        kind: 'location_city_mismatch',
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
      ? tripData.itineraryItems.find((it) => it.id === args.item_id) ?? null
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
    const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'New plan';
    const locs = getActionLocationInputs(action);
    return locs.length > 1 ? `Add "${title}" (${locs.length} locations)` : `Add "${title}"`;
  }

  if (action.tool === 'update_plan') {
    const existingItem =
      typeof args.item_id === 'number'
        ? tripData.itineraryItems.find((it) => it.id === args.item_id) ?? null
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

function toItineraryLocation(
  input: AssistantLocationInput,
  matched?: PlaceResult | null
): ItineraryLocation {
  if (matched) {
    return {
      name: matched.name || input.name,
      lat: matched.lat,
      lng: matched.lng,
      ...(input.note ? { note: input.note } : {}),
      ...(matched.googlePlaceId ? { google_place_id: matched.googlePlaceId } : {}),
      ...(matched.googleMapsUri ? { google_maps_uri: matched.googleMapsUri } : {}),
      ...(matched.websiteUri ? { url: matched.websiteUri } : {})
    };
  }
  return {
    name: input.name,
    lat: null,
    lng: null,
    ...(input.note ? { note: input.note } : {})
  };
}

function isSameLoc(a: ItineraryLocation, b: ItineraryLocation): boolean {
  if (a.google_place_id && b.google_place_id && a.google_place_id === b.google_place_id) {
    return true;
  }
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

export function buildPlanModalDraftFromCard(
  card: ActionCardState,
  tripData: TripData,
  activeCity: City,
  currentTravelerId: number
): { editingItem: ItineraryItem | null; initialDraft: PlanModalInitialDraft } | null {
  const { action, resolvedPlace, resolvedPlaces } = card;
  const args = action.args;

  const lookupResolved = (loc: AssistantLocationInput, total: number): PlaceResult | null => {
    const key = loc.name.trim().toLowerCase();
    return resolvedPlaces?.[key] ?? (total === 1 ? (resolvedPlace ?? null) : null);
  };

  if (action.tool === 'add_plan') {
    const cityId =
      args.city_id === null
        ? null
        : typeof args.city_id === 'number'
          ? args.city_id
          : activeCity.id;
    const itemDate =
      args.item_date === null
        ? null
        : typeof args.item_date === 'string'
          ? args.item_date
          : null;
    const locInputs = getActionLocationInputs(action);
    const locations = locInputs.map((loc) =>
      toItineraryLocation(loc, lookupResolved(loc, locInputs.length))
    );
    const scope = (typeof args.scope === 'string' ? args.scope : 'all') as ItemScope;
    const travelerIds =
      scope === 'individual' && Array.isArray(args.traveler_ids) && args.traveler_ids.length > 0
        ? args.traveler_ids.filter((id): id is number => typeof id === 'number')
        : scope === 'individual'
          ? [currentTravelerId]
          : [];

    return {
      editingItem: null,
      initialDraft: {
        city_id: cityId,
        title: typeof args.title === 'string' ? args.title : '',
        item_date: itemDate,
        time_label: typeof args.time_label === 'string' ? args.time_label : null,
        category: (typeof args.category === 'string' ? args.category : 'activity') as ItemCategory,
        transit_mode:
          typeof args.transit_mode === 'string' ? (args.transit_mode as TransitMode) : null,
        status: (typeof args.status === 'string' ? args.status : 'tentative') as ItemStatus,
        scope,
        traveler_ids: travelerIds,
        locations,
        notes: typeof args.notes === 'string' ? args.notes : null,
        url: typeof args.url === 'string' ? args.url : null
      }
    };
  }

  if (action.tool === 'update_plan') {
    const itemId = typeof args.item_id === 'number' ? args.item_id : null;
    const existing =
      itemId !== null ? tripData.itineraryItems.find((it) => it.id === itemId) ?? null : null;
    if (!existing) return null;

    let nextLocs: ItineraryLocation[] = getItemLocations(existing).map((l) => ({ ...l }));

    if (Array.isArray(args.remove_locations) && args.remove_locations.length > 0) {
      const removeTerms = args.remove_locations
        .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
        .map((r) => r.trim().toLowerCase());
      if (removeTerms.length > 0) {
        nextLocs = nextLocs.filter((loc) => {
          const lower = loc.name.trim().toLowerCase();
          return !removeTerms.some(
            (term) => lower === term || lower.includes(term) || term.includes(lower)
          );
        });
      }
    }

    const addInputs = extractLocationInputs(args.add_locations);
    const replaceInputs = extractLocationInputs(args.locations);

    if (addInputs.length > 0) {
      for (const loc of addInputs) {
        const converted = toItineraryLocation(loc, lookupResolved(loc, addInputs.length));
        const idx = nextLocs.findIndex((cur) => isSameLoc(cur, converted));
        if (idx >= 0) {
          if (converted.note) nextLocs[idx] = { ...nextLocs[idx], note: converted.note };
        } else {
          nextLocs.push(converted);
        }
      }
    } else if (replaceInputs.length > 0) {
      nextLocs = replaceInputs.map((loc) =>
        toItineraryLocation(loc, lookupResolved(loc, replaceInputs.length))
      );
    } else if (typeof args.location_name === 'string' && args.location_name.trim()) {
      const converted = toItineraryLocation(
        { name: args.location_name.trim() },
        lookupResolved({ name: args.location_name.trim() }, 1)
      );
      nextLocs = nextLocs.length > 1 ? [converted, ...nextLocs.slice(1)] : [converted];
    }

    const scope = (typeof args.scope === 'string' ? args.scope : existing.scope) as ItemScope;
    const travelerIds = Array.isArray(args.traveler_ids)
      ? args.traveler_ids.filter((id): id is number => typeof id === 'number')
      : existing.traveler_ids;

    return {
      editingItem: existing,
      initialDraft: {
        city_id:
          args.city_id === null
            ? null
            : typeof args.city_id === 'number'
              ? args.city_id
              : existing.city_id,
        title: typeof args.title === 'string' ? args.title : existing.title,
        item_date:
          args.item_date === null
            ? null
            : typeof args.item_date === 'string'
              ? args.item_date
              : existing.item_date,
        time_label:
          args.time_label === null
            ? null
            : typeof args.time_label === 'string'
              ? args.time_label
              : existing.time_label,
        category: (typeof args.category === 'string' ? args.category : existing.category) as ItemCategory,
        transit_mode:
          typeof args.transit_mode === 'string'
            ? (args.transit_mode as TransitMode)
            : (existing.transit_mode ?? null),
        status: (typeof args.status === 'string' ? args.status : existing.status) as ItemStatus,
        scope,
        traveler_ids: travelerIds,
        locations: nextLocs,
        notes:
          args.notes === null
            ? null
            : typeof args.notes === 'string'
              ? args.notes
              : existing.notes,
        url: typeof args.url === 'string' ? args.url : existing.url
      }
    };
  }

  return null;
}

export function buildTravelDayModalDraftFromCard(
  card: ActionCardState,
  tripData: TripData
): { editingTravelDay: TravelDay | null; initialDraft: TravelDayModalInitialDraft } | null {
  if (card.action.tool !== 'save_travel_day') return null;
  const args = card.action.args;
  const editingId = typeof args.travel_day_id === 'number' ? args.travel_day_id : null;
  const existing =
    editingId !== null ? (tripData.travelDays ?? []).find((td) => td.id === editingId) ?? null : null;

  return {
    editingTravelDay: existing,
    initialDraft: {
      day_date: typeof args.day_date === 'string' ? args.day_date : existing?.day_date,
      time_label:
        args.time_label === null
          ? null
          : typeof args.time_label === 'string'
            ? args.time_label
            : (existing?.time_label ?? null),
      title: typeof args.title === 'string' ? args.title : (existing?.title ?? ''),
      notes:
        args.notes === null
          ? null
          : typeof args.notes === 'string'
            ? args.notes
            : (existing?.notes ?? null),
      icon:
        typeof args.icon === 'string' ? (args.icon as TransitMode) : (existing?.icon ?? null),
      scope: (typeof args.scope === 'string' ? args.scope : (existing?.scope ?? 'all')) as ItemScope,
      traveler_ids: Array.isArray(args.traveler_ids)
        ? args.traveler_ids.filter((id): id is number => typeof id === 'number')
        : (existing?.traveler_ids ?? [])
    }
  };
}
