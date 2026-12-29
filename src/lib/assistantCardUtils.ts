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

  if (action.tool === 'save_transport_booking') {
    const existing =
      typeof args.booking_id === 'number'
        ? (tripData.transportBookings ?? []).find((tb) => tb.id === args.booking_id)
        : null;
    const title =
      typeof args.title === 'string' && args.title.trim()
        ? args.title.trim()
        : existing?.title || 'Transit booking';
    const kind = typeof args.kind === 'string' ? args.kind : existing?.kind;
    const kindLabel =
      kind === 'boat'
        ? 'boat/ferry'
        : kind === 'car_rental'
          ? 'car rental'
          : kind === 'train'
            ? 'train'
            : kind === 'bus'
              ? 'bus'
              : 'transit booking';
    return typeof args.booking_id === 'number'
      ? `Update ${kindLabel} "${title}"`
      : `Add ${kindLabel} "${title}"`;
  }

  if (action.tool === 'delete_transport_booking') {
    const existing =
      typeof args.booking_id === 'number'
        ? (tripData.transportBookings ?? []).find((tb) => tb.id === args.booking_id)
        : null;
    return existing ? `Delete "${existing.title}"` : 'Delete transit booking';
  }

  return action.summary;
}

function getLocationListField(
  action: AssistantAction
): 'locations' | 'add_locations' | null {
  if (action.tool === 'add_plan') return 'locations';
  if (action.tool === 'update_plan') {
    if (extractLocationInputs(action.args.add_locations).length > 0) return 'add_locations';
    if (extractLocationInputs(action.args.locations).length > 0) return 'locations';
  }
  return null;
}

/**
 * Removes a single location from a multi-location pending/error plan card so the
 * user can quickly pare down recommendations without opening the full editor.
 * Keeps the removed spot in `dismissedLocations` for one-tap restore.
 */
export function removeLocationFromActionCard(
  card: ActionCardState,
  locationName: string,
  tripData: TripData
): ActionCardState | null {
  const field = getLocationListField(card.action);
  if (!field) return null;

  const currentLocs = getActionLocationInputs(card.action);
  if (currentLocs.length <= 1) return null;

  const targetKey = locationName.trim().toLowerCase();
  const removed = currentLocs.find((loc) => loc.name.trim().toLowerCase() === targetKey);
  if (!removed) return null;

  const remaining = currentLocs.filter((loc) => loc.name.trim().toLowerCase() !== targetKey);
  if (remaining.length === 0) return null;

  const nextArgs: Record<string, unknown> = { ...card.action.args, [field]: remaining };
  if (field === 'locations') {
    delete nextArgs.location_name;
  }

  const nextAction: AssistantAction = { ...card.action, args: nextArgs };
  nextAction.summary = rebuildActionSummary(nextAction, tripData);

  const prevDismissed = card.dismissedLocations ?? [];
  const nextDismissed = prevDismissed.some((d) => d.name.trim().toLowerCase() === targetKey)
    ? prevDismissed
    : [...prevDismissed, removed];

  const singleRemainingKey =
    remaining.length === 1 ? remaining[0].name.trim().toLowerCase() : null;
  const nextResolvedPlace =
    singleRemainingKey && card.resolvedPlaces?.[singleRemainingKey]
      ? card.resolvedPlaces[singleRemainingKey]
      : null;

  return {
    ...card,
    action: nextAction,
    dismissedLocations: nextDismissed,
    resolvedPlace: nextResolvedPlace
  };
}

/**
 * Restores a previously dismissed location back onto a pending/error plan card.
 */
export function restoreLocationToActionCard(
  card: ActionCardState,
  locationName: string,
  tripData: TripData
): ActionCardState | null {
  const field = getLocationListField(card.action);
  if (!field) return null;

  const dismissed = card.dismissedLocations ?? [];
  const targetKey = locationName.trim().toLowerCase();
  const toRestore = dismissed.find((loc) => loc.name.trim().toLowerCase() === targetKey);
  if (!toRestore) return null;

  const currentLocs = getActionLocationInputs(card.action);
  const nextLocs = currentLocs.some((loc) => loc.name.trim().toLowerCase() === targetKey)
    ? currentLocs
    : [...currentLocs, toRestore];

  const nextArgs: Record<string, unknown> = { ...card.action.args, [field]: nextLocs };
  if (field === 'locations') {
    delete nextArgs.location_name;
  }

  const nextAction: AssistantAction = { ...card.action, args: nextArgs };
  nextAction.summary = rebuildActionSummary(nextAction, tripData);

  const remainingDismissed = dismissed.filter(
    (loc) => loc.name.trim().toLowerCase() !== targetKey
  );

  return {
    ...card,
    action: nextAction,
    dismissedLocations: remainingDismissed.length > 0 ? remainingDismissed : undefined,
    resolvedPlace: nextLocs.length === 1 ? card.resolvedPlace : null
  };
}

/**
 * Splits a grouped multi-location `add_plan` draft card into individual pending
 * `add_plan` cards (one per kept location), preserving resolved Google Places
 * metadata and remembering the original group title for seamless re-combining.
 */
export function splitGroupedPlanCard(
  card: ActionCardState,
  tripData: TripData
): ActionCardState[] | null {
  if (card.action.tool !== 'add_plan' || card.status !== 'pending') return null;

  const locs = getActionLocationInputs(card.action);
  if (locs.length <= 1) return null;

  const args = card.action.args;
  const groupTitle =
    typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined;
  const sharedNotes =
    typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim() : undefined;

  return locs.map((loc, idx) => {
    const key = loc.name.trim().toLowerCase();
    const matched = card.resolvedPlaces?.[key] ?? null;
    const itemNotes = loc.note?.trim() || sharedNotes;

    const nextArgs: Record<string, unknown> = {
      title: loc.name,
      category: typeof args.category === 'string' ? args.category : 'activity',
      status: typeof args.status === 'string' ? args.status : 'idea',
      scope: typeof args.scope === 'string' ? args.scope : 'all',
      location_name: loc.name,
      ...(args.city_id !== undefined ? { city_id: args.city_id } : {}),
      ...(args.item_date !== undefined ? { item_date: args.item_date } : {}),
      ...(args.time_label !== undefined ? { time_label: args.time_label } : {}),
      ...(args.transit_mode !== undefined ? { transit_mode: args.transit_mode } : {}),
      ...(Array.isArray(args.traveler_ids) && args.traveler_ids.length > 0
        ? { traveler_ids: args.traveler_ids }
        : {}),
      ...(itemNotes ? { notes: itemNotes } : {}),
      ...(typeof args.url === 'string' && args.url ? { url: args.url } : {})
    };

    const nextAction: AssistantAction = {
      id: `${card.action.id}-split-${idx}`,
      tool: 'add_plan',
      tier: card.action.tier,
      summary: '',
      args: nextArgs
    };
    nextAction.summary = rebuildActionSummary(nextAction, tripData);

    return {
      action: nextAction,
      status: 'pending',
      sourceGroupTitle: groupTitle,
      ...(matched ? { resolvedPlace: matched, resolvedPlaces: { [key]: matched } } : {})
    };
  });
}

function normalizedCardCityId(card: ActionCardState): number | null {
  return typeof card.action.args.city_id === 'number' ? card.action.args.city_id : null;
}

function isPendingConfirmAddPlan(card: ActionCardState): boolean {
  return (
    card.action.tool === 'add_plan' &&
    card.action.tier === 'confirm' &&
    card.status === 'pending'
  );
}

/**
 * Returns true when a message has 2+ pending `add_plan` cards targeting the same city
 * (or all trip-wide), so they can be cleanly merged into one multi-location plan.
 */
export function canCombinePendingPlanCards(cards: ActionCardState[]): boolean {
  const pendingAdds = cards.filter(isPendingConfirmAddPlan);
  if (pendingAdds.length < 2) return false;
  const firstCityId = normalizedCardCityId(pendingAdds[0]);
  return pendingAdds.every((c) => normalizedCardCityId(c) === firstCityId);
}

function defaultGroupedPlanTitle(
  cityName: string | null,
  category: string
): string {
  const categoryLabel =
    category === 'bars'
      ? 'Bars'
      : category === 'coffee'
        ? 'Coffee Spots'
        : category === 'food'
          ? 'Food Spots'
          : category === 'sight'
            ? 'Sights'
            : category === 'transit'
              ? 'Transit Stops'
              : category === 'special'
                ? 'Special Spots'
                : 'Ideas';
  return cityName ? `${cityName} ${categoryLabel}` : `Trip ${categoryLabel}`;
}

/**
 * Combines all pending `add_plan` cards in a message into a single multi-location
 * `add_plan` card while leaving applied, cancelled, and non-`add_plan` cards in place.
 */
export function combinePendingPlanCards(
  cards: ActionCardState[],
  tripData: TripData,
  fallbackTitle?: string
): ActionCardState[] | null {
  if (!canCombinePendingPlanCards(cards)) return null;

  const pendingAdds = cards.filter(isPendingConfirmAddPlan);
  const firstPending = pendingAdds[0];
  const combinedLocations: AssistantLocationInput[] = [];
  const seenLocKeys = new Set<string>();
  const mergedResolvedPlaces: Record<string, PlaceResult> = {};

  for (const card of pendingAdds) {
    const args = card.action.args;
    const cardNotes =
      typeof args.notes === 'string' && args.notes.trim()
        ? args.notes.trim().slice(0, 240)
        : undefined;
    const cardTitle =
      typeof args.title === 'string' && args.title.trim() ? args.title.trim() : '';
    const locs = getActionLocationInputs(card.action);

    if (card.resolvedPlaces) {
      for (const [k, place] of Object.entries(card.resolvedPlaces)) {
        if (!mergedResolvedPlaces[k]) mergedResolvedPlaces[k] = place;
      }
    }

    const entries: AssistantLocationInput[] =
      locs.length > 0
        ? locs.map((loc) =>
            locs.length === 1 && !loc.note && cardNotes ? { ...loc, note: cardNotes } : loc
          )
        : cardTitle
          ? [cardNotes ? { name: cardTitle, note: cardNotes } : { name: cardTitle }]
          : [];

    for (const entry of entries) {
      const key = entry.name.trim().toLowerCase();
      if (!key) continue;
      if (locs.length === 1 && card.resolvedPlace && !mergedResolvedPlaces[key]) {
        mergedResolvedPlaces[key] = card.resolvedPlace;
      }
      if (seenLocKeys.has(key)) continue;
      seenLocKeys.add(key);
      combinedLocations.push(entry);
    }
  }

  if (combinedLocations.length < 2) return null;

  const cityId = normalizedCardCityId(firstPending);
  const cityName =
    cityId !== null ? (tripData.cities.find((c) => c.id === cityId)?.name ?? null) : null;

  const categories = pendingAdds.map((c) =>
    typeof c.action.args.category === 'string' ? c.action.args.category : 'activity'
  );
  const sharedCategory = categories.every((cat) => cat === categories[0])
    ? categories[0]
    : 'activity';

  const statuses = pendingAdds.map((c) =>
    typeof c.action.args.status === 'string' ? c.action.args.status : 'tentative'
  );
  const combinedStatus = statuses.includes('idea') ? 'idea' : statuses[0];

  const dates = pendingAdds.map((c) =>
    typeof c.action.args.item_date === 'string' && c.action.args.item_date
      ? c.action.args.item_date
      : null
  );
  const sharedDate = dates[0] && dates.every((d) => d === dates[0]) ? dates[0] : undefined;

  const times = pendingAdds.map((c) =>
    typeof c.action.args.time_label === 'string' && c.action.args.time_label.trim()
      ? c.action.args.time_label.trim()
      : null
  );
  const sharedTime = times[0] && times.every((t) => t === times[0]) ? times[0] : undefined;

  const allIndividual = pendingAdds.every((c) => c.action.args.scope === 'individual');
  const firstTravelerKey = Array.isArray(firstPending.action.args.traveler_ids)
    ? [...(firstPending.action.args.traveler_ids as number[])].sort((a, b) => a - b).join(',')
    : '';
  const sharedIndividual =
    allIndividual &&
    pendingAdds.every((c) => {
      const k = Array.isArray(c.action.args.traveler_ids)
        ? [...(c.action.args.traveler_ids as number[])].sort((a, b) => a - b).join(',')
        : '';
      return k === firstTravelerKey;
    });

  const savedGroupTitle = pendingAdds.find((c) => c.sourceGroupTitle?.trim())?.sourceGroupTitle?.trim();
  const combinedTitle =
    savedGroupTitle ||
    fallbackTitle?.trim() ||
    defaultGroupedPlanTitle(cityName, sharedCategory);

  const existingIds = new Set(cards.map((c) => c.action.id));
  let combinedId = `${firstPending.action.id}-combined`;
  let suffix = 1;
  while (existingIds.has(combinedId)) {
    combinedId = `${firstPending.action.id}-combined-${suffix++}`;
  }

  const nextArgs: Record<string, unknown> = {
    title: combinedTitle,
    category: sharedCategory,
    status: combinedStatus,
    scope: sharedIndividual ? 'individual' : 'all',
    locations: combinedLocations,
    ...(cityId !== null ? { city_id: cityId } : {}),
    ...(sharedDate ? { item_date: sharedDate } : {}),
    ...(sharedTime ? { time_label: sharedTime } : {}),
    ...(sharedIndividual &&
    Array.isArray(firstPending.action.args.traveler_ids) &&
    firstPending.action.args.traveler_ids.length > 0
      ? { traveler_ids: firstPending.action.args.traveler_ids }
      : {})
  };

  const combinedAction: AssistantAction = {
    id: combinedId,
    tool: 'add_plan',
    tier: 'confirm',
    summary: '',
    args: nextArgs
  };
  combinedAction.summary = rebuildActionSummary(combinedAction, tripData);

  const combinedCard: ActionCardState = {
    action: combinedAction,
    status: 'pending',
    ...(Object.keys(mergedResolvedPlaces).length > 0
      ? { resolvedPlaces: mergedResolvedPlaces }
      : {})
  };

  const result: ActionCardState[] = [];
  let inserted = false;
  for (const card of cards) {
    if (isPendingConfirmAddPlan(card)) {
      if (!inserted) {
        result.push(combinedCard);
        inserted = true;
      }
    } else {
      result.push(card);
    }
  }
  return result;
}
