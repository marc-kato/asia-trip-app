import type { TripData } from '../data/fallbackSeed';
import type {
  City,
  ItemCategory,
  ItemScope,
  ItemStatus,
  ItineraryItem,
  ItineraryLocation,
  TransitMode,
  TransportKind,
  Traveler
} from '../data/types';
import type { AssistantActionExecutionResult } from '../components/TripAssistantModal';
import type { StaysSectionTab } from '../components/StaysFlightsView';
import {
  extractLocationInputs,
  resolveLocationForAssistant,
  type AssistantAction,
  type AssistantLocationInput
} from './assistantService';
import {
  buildArrivingAtIso,
  CHECKIN_MAX_HERE_DURATION_MINUTES,
  clampEtaMinutes,
  DEFAULT_ON_THE_WAY_MINUTES,
  formatEtaMinutes
} from './checkIns';
import { buildLocationFields, getItemLocations } from './itineraryLocations';
import type { PlaceResult } from './placeSearch';
import {
  addItineraryItem,
  addShoppingItem,
  clearCheckIn,
  deleteItineraryItem,
  deleteShoppingItem,
  deleteTransportBooking,
  saveTransportBooking,
  saveTravelDay,
  toggleDocCheck,
  toggleItineraryRsvp,
  updateItineraryItem,
  upsertCheckIn,
  type NewItineraryInput,
  type NewTransportBookingInput,
  type NewTravelDayInput
} from './tripService';
import { safeHttpUrl } from './url';
import { mergeTripDataMutation } from './tripMerge';

export interface AssistantExecutorDeps {
  getLatestData: () => TripData | null;
  commitTripData: (next: TripData) => void;
  commitMutation?: (base: TripData, mutated: TripData) => TripData;
  syncPendingCount: () => Promise<void>;
  currentTraveler: Traveler;
  activeCity: City;
  useRemote: boolean;
  onNavigate: (target: {
    tab?: 'itinerary' | 'map' | 'stays' | 'docs';
    section?: StaysSectionTab;
    cityId?: number;
    itemId?: number;
    showOverview?: boolean;
  }) => void;
  onNotify?: (msg: string) => void;
}

function commitMerged(deps: AssistantExecutorDeps, base: TripData, mutated: TripData): TripData {
  if (deps.commitMutation) {
    return deps.commitMutation(base, mutated);
  }
  const merged = mergeTripDataMutation(base, mutated, deps.getLatestData());
  deps.commitTripData(merged);
  return merged;
}

const VALID_ITEM_CATEGORIES = new Set<ItemCategory>([
  'transit',
  'food',
  'coffee',
  'bars',
  'sight',
  'special',
  'activity'
]);
const VALID_TRANSIT_MODES = new Set<TransitMode>(['plane', 'car', 'train', 'boat']);
const VALID_ITEM_STATUSES = new Set<ItemStatus>(['confirmed', 'idea']);
const VALID_ITEM_SCOPES = new Set<ItemScope>(['all', 'individual']);
const VALID_TRANSPORT_KINDS = new Set<TransportKind>(['bus', 'boat', 'car_rental', 'train']);

export function parseTransportKind(val: unknown): TransportKind | null {
  return typeof val === 'string' && VALID_TRANSPORT_KINDS.has(val as TransportKind)
    ? (val as TransportKind)
    : null;
}

export function parseItemCategory(val: unknown): ItemCategory | null {
  return typeof val === 'string' && VALID_ITEM_CATEGORIES.has(val as ItemCategory)
    ? (val as ItemCategory)
    : null;
}

export function parseTransitMode(val: unknown): TransitMode | null {
  return typeof val === 'string' && VALID_TRANSIT_MODES.has(val as TransitMode)
    ? (val as TransitMode)
    : null;
}

export function parseItemStatus(val: unknown): ItemStatus | null {
  if (val === 'tentative') return 'idea';
  return typeof val === 'string' && VALID_ITEM_STATUSES.has(val as ItemStatus)
    ? (val as ItemStatus)
    : null;
}

export function parseItemScope(val: unknown): ItemScope | null {
  return typeof val === 'string' && VALID_ITEM_SCOPES.has(val as ItemScope)
    ? (val as ItemScope)
    : null;
}

function placeResultToLocation(place: PlaceResult, note?: string): ItineraryLocation {
  return {
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    ...(note ? { note } : {}),
    ...(place.googlePlaceId ? { google_place_id: place.googlePlaceId } : {}),
    ...(place.googleMapsUri ? { google_maps_uri: place.googleMapsUri } : {}),
    ...(place.websiteUri ? { url: place.websiteUri } : {})
  };
}

async function resolveLocationInput(
  input: AssistantLocationInput,
  targetCity: City | null,
  latest: TripData,
  preResolvedPlaces?: Record<string, PlaceResult>,
  fallbackPreResolved?: PlaceResult | null
): Promise<ItineraryLocation> {
  const key = input.name.trim().toLowerCase();
  const matched = preResolvedPlaces?.[key] ?? fallbackPreResolved ?? null;
  if (matched) {
    return placeResultToLocation(matched, input.note);
  }
  const { location } = await resolveLocationForAssistant(input.name, targetCity, latest);
  return {
    ...location,
    ...(input.note ? { note: input.note } : {})
  };
}

function isSameLocation(a: ItineraryLocation, b: ItineraryLocation): boolean {
  if (a.google_place_id && b.google_place_id && a.google_place_id === b.google_place_id) {
    return true;
  }
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

export async function executeAssistantAction(
  action: AssistantAction,
  deps: AssistantExecutorDeps,
  preResolvedPlace?: PlaceResult | null,
  preResolvedPlaces?: Record<string, PlaceResult>
): Promise<AssistantActionExecutionResult> {
  const latest = deps.getLatestData();
  if (!latest) return { error: 'Trip data is not loaded yet.' };

  const canEditShared =
    deps.currentTraveler.role === 'admin' || deps.currentTraveler.role === 'editor';
  const args = action.args;

  switch (action.tool) {
    case 'toggle_rsvp': {
      const itemId = typeof args.item_id === 'number' ? args.item_id : null;
      const item = itemId !== null ? latest.itineraryItems.find((it) => it.id === itemId) : null;
      if (!item) return { error: 'Could not find that itinerary item.' };

      const currentlyGoing = (item.rsvp_ids ?? []).includes(deps.currentTraveler.id);
      const desiredGoing = typeof args.going === 'boolean' ? args.going : !currentlyGoing;
      if (currentlyGoing === desiredGoing) {
        return {
          error: null,
          detailText: desiredGoing
            ? `You're already marked going to "${item.title}".`
            : `You're already not RSVPed to "${item.title}".`
        };
      }

      const { nextData, error } = await toggleItineraryRsvp(
        item,
        deps.currentTraveler.id,
        latest,
        deps.useRemote
      );
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();

      const updatedItem = nextData.itineraryItems.find((it) => it.id === item.id) ?? item;
      return {
        error: null,
        detailText: desiredGoing
          ? `Marked going to "${item.title}".`
          : `Removed RSVP from "${item.title}".`,
        undoLabel: 'Undo',
        undoFn: async () => {
          const cur = deps.getLatestData();
          if (!cur) return 'Trip data unavailable.';
          const curItem = cur.itineraryItems.find((it) => it.id === updatedItem.id);
          if (!curItem) return 'Item no longer exists.';
          const res = await toggleItineraryRsvp(
            curItem,
            deps.currentTraveler.id,
            cur,
            deps.useRemote
          );
          if (res.error) return res.error;
          commitMerged(deps, cur, res.nextData);
          void deps.syncPendingCount();
          return null;
        }
      };
    }

    case 'toggle_doc_check': {
      const docId = typeof args.doc_id === 'number' ? args.doc_id : null;
      const doc = docId !== null ? latest.docs.find((d) => d.id === docId) : null;
      if (!doc) return { error: 'Could not find that checklist or document item.' };

      const isAdmin = deps.currentTraveler.role === 'admin';
      const requestedTarget =
        typeof args.target_traveler_id === 'number' ? args.target_traveler_id : deps.currentTraveler.id;
      const targetTravelerId = isAdmin ? requestedTarget : deps.currentTraveler.id;
      const isSingleGroupCheck = doc.kind === 'ticket' && doc.track_per_person === false;
      const currentlyChecked = isSingleGroupCheck
        ? doc.checked_by.length > 0
        : doc.checked_by.includes(targetTravelerId);
      const desiredChecked = typeof args.checked === 'boolean' ? args.checked : !currentlyChecked;

      if (currentlyChecked === desiredChecked) {
        return {
          error: null,
          detailText: desiredChecked
            ? `"${doc.title}" is already checked off.`
            : `"${doc.title}" is already unchecked.`
        };
      }

      const { nextData, error } = await toggleDocCheck(doc, targetTravelerId, latest, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();

      return {
        error: null,
        detailText: desiredChecked
          ? `Checked off "${doc.title}".`
          : `Unchecked "${doc.title}".`,
        undoLabel: 'Undo',
        undoFn: async () => {
          const cur = deps.getLatestData();
          if (!cur) return 'Trip data unavailable.';
          const curDoc = cur.docs.find((d) => d.id === doc.id);
          if (!curDoc) return 'Item no longer exists.';
          const res = await toggleDocCheck(curDoc, targetTravelerId, cur, deps.useRemote);
          if (res.error) return res.error;
          commitMerged(deps, cur, res.nextData);
          void deps.syncPendingCount();
          return null;
        }
      };
    }

    case 'add_shopping_item': {
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      if (!title) return { error: 'Missing shopping item title.' };

      const prevIds = new Set(latest.docs.map((d) => d.id));
      const { nextData, error } = await addShoppingItem(
        title,
        deps.currentTraveler.id,
        latest,
        deps.useRemote
      );
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();

      const addedDoc = nextData.docs.find((d) => !prevIds.has(d.id));
      return {
        error: null,
        detailText: `Added "${title}" to your personal shopping list.`,
        undoLabel: addedDoc ? 'Undo' : undefined,
        undoFn: addedDoc
          ? async () => {
              const cur = deps.getLatestData();
              if (!cur) return 'Trip data unavailable.';
              const res = await deleteShoppingItem(addedDoc.id, cur, deps.useRemote);
              if (res.error) return res.error;
              commitMerged(deps, cur, res.nextData);
              void deps.syncPendingCount();
              return null;
            }
          : undefined
      };
    }

    case 'delete_shopping_item': {
      const docId = typeof args.doc_id === 'number' ? args.doc_id : null;
      const doc = docId !== null ? latest.docs.find((d) => d.id === docId) : null;
      if (!doc || doc.kind !== 'shopping') {
        return { error: 'Could not find that shopping item.' };
      }
      if (doc.created_by !== deps.currentTraveler.id && deps.currentTraveler.role !== 'admin') {
        return { error: 'You can only remove items from your own shopping list.' };
      }

      const { nextData, error } = await deleteShoppingItem(doc.id, latest, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();

      return {
        error: null,
        detailText: `Removed "${doc.title}".`
      };
    }

    case 'check_in': {
      const placeName = typeof args.place_name === 'string' ? args.place_name.trim() : '';
      if (!placeName) return { error: 'Missing place name for check-in.' };

      const cityId = typeof args.city_id === 'number' ? args.city_id : deps.activeCity.id;
      const targetCity = latest.cities.find((c) => c.id === cityId) ?? deps.activeCity;
      const rawEta =
        typeof args.eta_minutes === 'number' && Number.isFinite(args.eta_minutes) && args.eta_minutes > 0
          ? clampEtaMinutes(args.eta_minutes)
          : args.status === 'on_the_way'
            ? DEFAULT_ON_THE_WAY_MINUTES
            : null;
      const nowMs = Date.now();
      const arrivalMs = rawEta !== null ? nowMs + rawEta * 60_000 : nowMs;
      const arrivingAt = rawEta !== null ? buildArrivingAtIso(rawEta, nowMs) : null;
      const rawDuration =
        typeof args.duration_minutes === 'number' &&
        Number.isFinite(args.duration_minutes) &&
        args.duration_minutes > 0
          ? Math.min(CHECKIN_MAX_HERE_DURATION_MINUTES, Math.max(15, Math.round(args.duration_minutes)))
          : null;
      const expiresAt =
        rawDuration !== null ? new Date(arrivalMs + rawDuration * 60_000).toISOString() : null;
      const note = typeof args.note === 'string' ? args.note.trim() || null : null;

      const prevCheckIn =
        (latest.checkIns ?? []).find((c) => c.traveler_id === deps.currentTraveler.id) ?? null;

      // Legacy fallback: if an older model ever sends status='left', treat it as clearing the pin
      if (args.status === 'left') {
        if (!prevCheckIn) {
          return { error: null, detailText: 'You did not have an active check-in.' };
        }
        const { nextData, error } = await clearCheckIn(
          deps.currentTraveler.id,
          latest,
          deps.useRemote
        );
        if (error) return { error };
        commitMerged(deps, latest, nextData);
        return {
          error: null,
          detailText: `Cleared check-in from ${prevCheckIn.place_name}.`,
          undoLabel: 'Undo',
          undoFn: async () => {
            const cur = deps.getLatestData();
            if (!cur) return 'Trip data unavailable.';
            const res = await upsertCheckIn(
              {
                traveler_id: prevCheckIn.traveler_id,
                city_id: prevCheckIn.city_id,
                place_name: prevCheckIn.place_name,
                lat: prevCheckIn.lat,
                lng: prevCheckIn.lng,
                status: prevCheckIn.status,
                arriving_at: prevCheckIn.arriving_at ?? null,
                expires_at: prevCheckIn.expires_at ?? null,
                note: prevCheckIn.note
              },
              cur,
              deps.useRemote
            );
            if (res.error) return res.error;
            commitMerged(deps, cur, res.nextData);
            return null;
          }
        };
      }

      const resolved = await resolveLocationForAssistant(placeName, targetCity, latest);
      const lat = resolved.location.lat ?? targetCity.center_lat;
      const lng = resolved.location.lng ?? targetCity.center_lng;
      const finalName = resolved.location.name || placeName;

      const freshBeforeSave = deps.getLatestData() ?? latest;
      const { nextData, error } = await upsertCheckIn(
        {
          traveler_id: deps.currentTraveler.id,
          city_id: targetCity.id,
          place_name: finalName,
          lat,
          lng,
          status: 'here',
          arriving_at: arrivingAt,
          expires_at: expiresAt,
          note
        },
        freshBeforeSave,
        deps.useRemote
      );
      if (error) return { error };
      commitMerged(deps, freshBeforeSave, nextData);

      return {
        error: null,
        detailText:
          rawEta !== null
            ? `Marked on the way to ${finalName} (~${formatEtaMinutes(rawEta)}).`
            : `Checked in at ${finalName} (${targetCity.name}).`,
        undoLabel: 'Undo',
        undoFn: async () => {
          const cur = deps.getLatestData();
          if (!cur) return 'Trip data unavailable.';
          if (prevCheckIn) {
            const res = await upsertCheckIn(
              {
                traveler_id: prevCheckIn.traveler_id,
                city_id: prevCheckIn.city_id,
                place_name: prevCheckIn.place_name,
                lat: prevCheckIn.lat,
                lng: prevCheckIn.lng,
                status: prevCheckIn.status,
                arriving_at: prevCheckIn.arriving_at ?? null,
                expires_at: prevCheckIn.expires_at ?? null,
                note: prevCheckIn.note
              },
              cur,
              deps.useRemote
            );
            if (res.error) return res.error;
            commitMerged(deps, cur, res.nextData);
            return null;
          }
          const res = await clearCheckIn(deps.currentTraveler.id, cur, deps.useRemote);
          if (res.error) return res.error;
          commitMerged(deps, cur, res.nextData);
          return null;
        }
      };
    }

    case 'clear_check_in': {
      const prevCheckIn =
        (latest.checkIns ?? []).find((c) => c.traveler_id === deps.currentTraveler.id) ?? null;
      if (!prevCheckIn) {
        return { error: null, detailText: 'You did not have an active check-in.' };
      }

      const { nextData, error } = await clearCheckIn(
        deps.currentTraveler.id,
        latest,
        deps.useRemote
      );
      if (error) return { error };
      commitMerged(deps, latest, nextData);

      return {
        error: null,
        detailText: `Cleared check-in from ${prevCheckIn.place_name}.`,
        undoLabel: 'Undo',
        undoFn: async () => {
          const cur = deps.getLatestData();
          if (!cur) return 'Trip data unavailable.';
          const res = await upsertCheckIn(
            {
              traveler_id: prevCheckIn.traveler_id,
              city_id: prevCheckIn.city_id,
              place_name: prevCheckIn.place_name,
              lat: prevCheckIn.lat,
              lng: prevCheckIn.lng,
              status: prevCheckIn.status,
              arriving_at: prevCheckIn.arriving_at ?? null,
              expires_at: prevCheckIn.expires_at ?? null,
              note: prevCheckIn.note
            },
            cur,
            deps.useRemote
          );
          if (res.error) return res.error;
          commitMerged(deps, cur, res.nextData);
          return null;
        }
      };
    }

    case 'navigate_app': {
      const tab =
        args.tab === 'itinerary' || args.tab === 'map' || args.tab === 'stays' || args.tab === 'docs'
          ? args.tab
          : undefined;
      const section: StaysSectionTab | undefined =
        args.section === 'all' ||
        args.section === 'stays' ||
        args.section === 'flights' ||
        args.section === 'transport'
          ? args.section
          : undefined;
      const cityId = typeof args.city_id === 'number' ? args.city_id : undefined;
      const itemId = typeof args.item_id === 'number' ? args.item_id : undefined;
      const showOverview = typeof args.show_overview === 'boolean' ? args.show_overview : undefined;

      deps.onNavigate({ tab, section, cityId, itemId, showOverview });

      const cityName =
        cityId !== undefined ? latest.cities.find((c) => c.id === cityId)?.name : undefined;
      const tabLabel =
        tab === 'stays'
          ? section === 'transport'
            ? 'Travel → Transit'
            : 'Travel tab'
          : tab
            ? `${tab.charAt(0).toUpperCase()}${tab.slice(1)} tab`
            : null;
      const parts = [
        tabLabel,
        cityName ?? (showOverview ? 'All Trip overview' : null)
      ].filter(Boolean);

      return {
        error: null,
        detailText: parts.length > 0 ? `Switched to ${parts.join(' · ')}.` : 'Updated view.'
      };
    }

    case 'add_plan': {
      if (!canEditShared) {
        return { error: 'Only editors and admins can add shared itinerary plans.' };
      }
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      if (!title) return { error: 'Plan title is required.' };

      const cityId = typeof args.city_id === 'number' ? args.city_id : null;
      const targetCity =
        (cityId !== null ? latest.cities.find((c) => c.id === cityId) : null) ?? deps.activeCity;
      const itemDate = typeof args.item_date === 'string' ? args.item_date : null;
      const timeLabel = typeof args.time_label === 'string' ? args.time_label.trim() || null : null;
      const category = parseItemCategory(args.category) ?? 'activity';
      const transitMode =
        category === 'transit' ? parseTransitMode(args.transit_mode) : null;
      const status = parseItemStatus(args.status) ?? 'idea';
      const scope = parseItemScope(args.scope) ?? 'all';
      const travelerIds =
        scope === 'individual' && Array.isArray(args.traveler_ids) && args.traveler_ids.length > 0
          ? args.traveler_ids.filter((id): id is number => typeof id === 'number')
          : scope === 'individual'
            ? [deps.currentTraveler.id]
            : [];
      const notes = typeof args.notes === 'string' ? args.notes.trim() || null : null;
      const url = typeof args.url === 'string' ? safeHttpUrl(args.url) : null;

      const rawLocationInputs = extractLocationInputs(args.locations);
      const rawLocName = typeof args.location_name === 'string' ? args.location_name.trim() : '';
      const locationInputs: AssistantLocationInput[] =
        rawLocationInputs.length > 0
          ? rawLocationInputs
          : rawLocName
            ? [{ name: rawLocName }]
            : [];

      const locations: ItineraryLocation[] = await Promise.all(
        locationInputs.map((locInput, idx) =>
          resolveLocationInput(
            locInput,
            targetCity,
            latest,
            preResolvedPlaces,
            idx === 0 && locationInputs.length === 1 ? preResolvedPlace : null
          )
        )
      );

      const locFields = buildLocationFields(locations);

      const freshBeforeAdd = deps.getLatestData() ?? latest;
      const sameBucket = freshBeforeAdd.itineraryItems.filter(
        (it) => it.city_id === cityId && it.item_date === itemDate
      );
      const nextSortOrder =
        sameBucket.length > 0 ? Math.max(...sameBucket.map((it) => it.sort_order)) + 10 : 10;

      const input: NewItineraryInput = {
        city_id: cityId,
        item_date: itemDate,
        time_label: timeLabel,
        sort_order: nextSortOrder,
        title,
        category,
        transit_mode: transitMode,
        status,
        scope,
        traveler_ids: travelerIds,
        location_name: locFields.location_name,
        lat: locFields.lat,
        lng: locFields.lng,
        locations: locFields.locations,
        notes,
        url,
        rsvp_ids: [],
        created_by: deps.currentTraveler.id
      };

      const prevIds = new Set(freshBeforeAdd.itineraryItems.map((it) => it.id));
      const { nextData, error } = await addItineraryItem(input, freshBeforeAdd, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, freshBeforeAdd, nextData);
      void deps.syncPendingCount();

      const created = nextData.itineraryItems.find((it) => !prevIds.has(it.id));
      deps.onNotify?.(`Added "${title}" to itinerary.`);

      const pinnedCount = locFields.locations.filter((l) => l.lat !== null && l.lng !== null).length;
      const addDetailText =
        locFields.locations.length > 1
          ? pinnedCount > 0
            ? `Added "${title}" with ${locFields.locations.length} locations (${pinnedCount} pinned on map).`
            : `Added "${title}" with ${locFields.locations.length} locations.`
          : locFields.lat !== null
            ? `Added "${title}" with map pin.`
            : `Added "${title}" to itinerary.`;

      return {
        error: null,
        detailText: addDetailText,
        savedItemId: created?.id,
        undoLabel: created ? 'Undo' : undefined,
        undoFn: created
          ? async () => {
              const cur = deps.getLatestData();
              if (!cur) return 'Trip data unavailable.';
              const res = await deleteItineraryItem(created.id, cur, deps.useRemote);
              if (res.error) return res.error;
              commitMerged(deps, cur, res.nextData);
              void deps.syncPendingCount();
              return null;
            }
          : undefined
      };
    }

    case 'update_plan': {
      if (!canEditShared) {
        return { error: 'Only editors and admins can edit shared itinerary plans.' };
      }
      const itemId = typeof args.item_id === 'number' ? args.item_id : null;
      const existing = itemId !== null ? latest.itineraryItems.find((it) => it.id === itemId) : null;
      if (!existing) return { error: 'Could not find that itinerary plan to update.' };

      const patch: Partial<NewItineraryInput> = {};
      if (typeof args.title === 'string' && args.title.trim()) patch.title = args.title.trim();
      if (args.city_id === null || typeof args.city_id === 'number') patch.city_id = args.city_id;
      if (args.item_date === null || typeof args.item_date === 'string') {
        patch.item_date = args.item_date;
      }
      if (args.time_label === null || typeof args.time_label === 'string') {
        patch.time_label = args.time_label;
      }
      const parsedCategory = parseItemCategory(args.category);
      if (parsedCategory) {
        patch.category = parsedCategory;
        if (parsedCategory !== 'transit') {
          patch.transit_mode = null;
        }
      }
      const parsedTransitMode = parseTransitMode(args.transit_mode);
      if (parsedTransitMode) {
        const effectiveCategory = patch.category ?? existing.category;
        if (effectiveCategory === 'transit') {
          patch.transit_mode = parsedTransitMode;
        }
      }
      const parsedStatus = parseItemStatus(args.status);
      if (parsedStatus) patch.status = parsedStatus;
      const parsedScope = parseItemScope(args.scope);
      if (parsedScope) patch.scope = parsedScope;
      if (Array.isArray(args.traveler_ids)) {
        patch.traveler_ids = args.traveler_ids.filter((id): id is number => typeof id === 'number');
      }
      if (patch.scope === 'all') {
        patch.traveler_ids = [];
      } else if (patch.scope === 'individual') {
        const nextIds = patch.traveler_ids ?? existing.traveler_ids;
        if (nextIds.length === 0) {
          patch.traveler_ids = [deps.currentTraveler.id];
        }
      }
      if (args.notes === null || typeof args.notes === 'string') patch.notes = args.notes;
      if (args.url === null) {
        patch.url = null;
      } else if (typeof args.url === 'string') {
        const cleanUrl = safeHttpUrl(args.url);
        if (cleanUrl) patch.url = cleanUrl;
      }

      const targetCityId =
        typeof patch.city_id === 'number' ? patch.city_id : existing.city_id;
      const targetCity =
        (targetCityId !== null ? latest.cities.find((c) => c.id === targetCityId) : null) ??
        deps.activeCity;

      const currentLocs = getItemLocations(existing);
      let nextLocs: ItineraryLocation[] = currentLocs.map((l) => ({ ...l }));
      let locationsChanged = false;
      let addedCount = 0;
      let removedCount = 0;

      // 1. Remove locations if requested
      if (Array.isArray(args.remove_locations) && args.remove_locations.length > 0) {
        const removeTerms = args.remove_locations
          .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
          .map((r) => r.trim().toLowerCase());

        if (removeTerms.length > 0) {
          const beforeLen = nextLocs.length;
          nextLocs = nextLocs.filter((loc) => {
            const locLower = loc.name.trim().toLowerCase();
            return !removeTerms.some(
              (term) => locLower === term || locLower.includes(term) || term.includes(locLower)
            );
          });
          removedCount = beforeLen - nextLocs.length;
          if (removedCount > 0) {
            locationsChanged = true;
          }
        }
      }

      // 2. Append locations if add_locations is provided
      const addLocationInputs = extractLocationInputs(args.add_locations);
      const replaceLocationInputs = extractLocationInputs(args.locations);

      if (addLocationInputs.length > 0) {
        const resolvedNew = await Promise.all(
          addLocationInputs.map((locInput, idx) =>
            resolveLocationInput(
              locInput,
              targetCity,
              latest,
              preResolvedPlaces,
              idx === 0 && addLocationInputs.length === 1 ? preResolvedPlace : null
            )
          )
        );
        for (const newLoc of resolvedNew) {
          const existingIdx = nextLocs.findIndex((cur) => isSameLocation(cur, newLoc));
          if (existingIdx >= 0) {
            if (newLoc.note && newLoc.note !== nextLocs[existingIdx].note) {
              nextLocs[existingIdx] = { ...nextLocs[existingIdx], note: newLoc.note };
              locationsChanged = true;
            }
          } else {
            nextLocs.push(newLoc);
            addedCount += 1;
            locationsChanged = true;
          }
        }
      } else if (replaceLocationInputs.length > 0) {
        nextLocs = await Promise.all(
          replaceLocationInputs.map((locInput, idx) =>
            resolveLocationInput(
              locInput,
              targetCity,
              latest,
              preResolvedPlaces,
              idx === 0 && replaceLocationInputs.length === 1 ? preResolvedPlace : null
            )
          )
        );
        locationsChanged = true;
      } else if (typeof args.location_name === 'string' && args.location_name.trim()) {
        const newLoc = await resolveLocationInput(
          { name: args.location_name.trim() },
          targetCity,
          latest,
          preResolvedPlaces,
          preResolvedPlace
        );
        nextLocs = nextLocs.length > 1 ? [newLoc, ...nextLocs.slice(1)] : [newLoc];
        locationsChanged = true;
      }

      if (locationsChanged) {
        const locFields = buildLocationFields(nextLocs);
        patch.locations = locFields.locations;
        patch.location_name = locFields.location_name;
        patch.lat = locFields.lat;
        patch.lng = locFields.lng;
      }

      const freshBeforeUpdate = deps.getLatestData() ?? latest;
      const freshExisting =
        freshBeforeUpdate.itineraryItems.find((it) => it.id === existing.id) ?? existing;
      const prevLocationsSnapshot = getItemLocations(freshExisting).map((l) => ({ ...l }));
      const prevSnapshot: ItineraryItem = { ...freshExisting };
      const { nextData, error } = await updateItineraryItem(
        existing.id,
        patch,
        freshBeforeUpdate,
        deps.useRemote
      );
      if (error) return { error };
      commitMerged(deps, freshBeforeUpdate, nextData);
      void deps.syncPendingCount();

      const planTitle = patch.title ?? existing.title;
      const updateDetailText =
        addedCount > 0 && removedCount === 0
          ? `Added ${addedCount} ${addedCount === 1 ? 'location' : 'locations'} to "${planTitle}".`
          : removedCount > 0 && addedCount === 0
            ? `Removed ${removedCount} ${removedCount === 1 ? 'location' : 'locations'} from "${planTitle}".`
            : `Updated "${planTitle}".`;

      deps.onNotify?.(updateDetailText);

      return {
        error: null,
        detailText: updateDetailText,
        savedItemId: existing.id,
        undoLabel: 'Undo',
        undoFn: async () => {
          const cur = deps.getLatestData();
          if (!cur) return 'Trip data unavailable.';
          const restoreLocFields = buildLocationFields(prevLocationsSnapshot);
          const restorePatch: Partial<NewItineraryInput> = {
            city_id: prevSnapshot.city_id,
            item_date: prevSnapshot.item_date,
            time_label: prevSnapshot.time_label,
            title: prevSnapshot.title,
            category: prevSnapshot.category,
            transit_mode: prevSnapshot.transit_mode ?? null,
            status: prevSnapshot.status,
            scope: prevSnapshot.scope,
            traveler_ids: prevSnapshot.traveler_ids,
            location_name: restoreLocFields.location_name,
            lat: restoreLocFields.lat,
            lng: restoreLocFields.lng,
            locations: restoreLocFields.locations,
            notes: prevSnapshot.notes,
            url: prevSnapshot.url
          };
          const res = await updateItineraryItem(prevSnapshot.id, restorePatch, cur, deps.useRemote);
          if (res.error) return res.error;
          commitMerged(deps, cur, res.nextData);
          void deps.syncPendingCount();
          return null;
        }
      };
    }

    case 'delete_plan': {
      if (!canEditShared) {
        return { error: 'Only editors and admins can delete shared itinerary plans.' };
      }
      const itemId = typeof args.item_id === 'number' ? args.item_id : null;
      const existing = itemId !== null ? latest.itineraryItems.find((it) => it.id === itemId) : null;
      if (!existing) return { error: 'Could not find that itinerary plan.' };

      const { nextData, error } = await deleteItineraryItem(existing.id, latest, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();
      deps.onNotify?.(`Deleted "${existing.title}".`);

      return {
        error: null,
        detailText: `Deleted "${existing.title}".`
      };
    }

    case 'save_travel_day': {
      if (!canEditShared) {
        return { error: 'Only editors and admins can add or edit travel day cards.' };
      }
      const dayDate = typeof args.day_date === 'string' ? args.day_date : '';
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      if (!dayDate || !title) return { error: 'Travel day requires a date and title.' };

      const editingId = typeof args.travel_day_id === 'number' ? args.travel_day_id : null;
      const scope = parseItemScope(args.scope) ?? 'all';
      const travelerIds =
        scope === 'individual' && Array.isArray(args.traveler_ids) && args.traveler_ids.length > 0
          ? args.traveler_ids.filter((id): id is number => typeof id === 'number')
          : scope === 'individual'
            ? [deps.currentTraveler.id]
            : [];

      const input: NewTravelDayInput = {
        day_date: dayDate,
        time_label: typeof args.time_label === 'string' ? args.time_label.trim() || null : null,
        title,
        notes: typeof args.notes === 'string' ? args.notes.trim() || null : null,
        icon: parseTransitMode(args.icon),
        scope,
        traveler_ids: travelerIds,
        created_by: deps.currentTraveler.id
      };

      const prevTravelDayIds = new Set((latest.travelDays ?? []).map((td) => td.id));
      const { nextData, error } = await saveTravelDay(input, editingId, latest, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      deps.onNotify?.(`Saved travel day "${title}".`);

      const savedDay =
        editingId !== null
          ? (nextData.travelDays ?? []).find((td) => td.id === editingId)
          : (nextData.travelDays ?? []).find((td) => !prevTravelDayIds.has(td.id)) ??
            (nextData.travelDays ?? []).find((td) => td.day_date === dayDate);

      return {
        error: null,
        detailText: editingId ? `Updated travel day "${title}".` : `Added travel day "${title}".`,
        savedTravelDayId: savedDay?.id
      };
    }

    case 'save_transport_booking': {
      if (!canEditShared) {
        return { error: 'Only editors and admins can add or edit Travel → Transit bookings.' };
      }

      const editingId = typeof args.booking_id === 'number' ? args.booking_id : null;
      const existingBookings = latest.transportBookings ?? [];
      const existing =
        editingId !== null ? (existingBookings.find((tb) => tb.id === editingId) ?? null) : null;

      if (editingId !== null && !existing) {
        return { error: 'Could not find that transit booking.' };
      }

      const kind = parseTransportKind(args.kind) ?? existing?.kind ?? null;
      const title =
        typeof args.title === 'string' && args.title.trim()
          ? args.title.trim()
          : (existing?.title ?? '');
      const startDate =
        typeof args.start_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.start_date.trim())
          ? args.start_date.trim()
          : (existing?.start_date ?? '');

      if (!kind || !title || !startDate) {
        return { error: 'Transport booking requires a type, title, and valid date.' };
      }

      let endDate: string | null = existing?.end_date ?? null;
      if (args.end_date === null || args.end_date === '') {
        endDate = null;
      } else if (
        typeof args.end_date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(args.end_date.trim())
      ) {
        endDate = args.end_date.trim();
      }
      if (endDate && endDate < startDate) {
        return { error: 'End / drop-off date must be on or after the start date.' };
      }

      const cityId: number | null =
        args.city_id === null
          ? null
          : typeof args.city_id === 'number' && latest.cities.some((c) => c.id === args.city_id)
            ? args.city_id
            : existing
              ? existing.city_id
              : null;

      const targetCity =
        cityId !== null ? (latest.cities.find((c) => c.id === cityId) ?? null) : null;

      const resolveOptionalText = (key: string, prev: string | null): string | null => {
        if (args[key] === null) return null;
        if (typeof args[key] === 'string') return args[key].trim() || null;
        return prev;
      };

      const originLabel = resolveOptionalText('origin_label', existing?.origin_label ?? null);
      let originLat: number | null = existing?.origin_lat ?? null;
      let originLng: number | null = existing?.origin_lng ?? null;

      const originChanged =
        originLabel !== null &&
        originLabel.toLowerCase() !== (existing?.origin_label ?? '').toLowerCase();
      if (originLabel === null) {
        originLat = null;
        originLng = null;
      } else if (originChanged || (originLat === null && originLng === null)) {
        try {
          const { location } = await resolveLocationForAssistant(originLabel, targetCity, latest);
          if (location.lat !== null && location.lng !== null) {
            originLat = location.lat;
            originLng = location.lng;
          } else if (originChanged) {
            originLat = null;
            originLng = null;
          }
        } catch {
          if (originChanged) {
            originLat = null;
            originLng = null;
          }
        }
      }

      const travelerIds = Array.isArray(args.traveler_ids)
        ? args.traveler_ids.filter(
            (id): id is number =>
              typeof id === 'number' && latest.travelers.some((t) => t.id === id)
          )
        : (existing?.traveler_ids ?? []);

      const nextUrl =
        args.url === null
          ? null
          : typeof args.url === 'string'
            ? safeHttpUrl(args.url)
            : (existing?.url ?? null);

      const input: NewTransportBookingInput = {
        kind,
        city_id: cityId,
        title,
        provider: resolveOptionalText('provider', existing?.provider ?? null),
        reference_no: resolveOptionalText('reference_no', existing?.reference_no ?? null),
        start_date: startDate,
        end_date: endDate,
        start_time_label: resolveOptionalText(
          'start_time_label',
          existing?.start_time_label ?? null
        ),
        end_time_label: resolveOptionalText('end_time_label', existing?.end_time_label ?? null),
        origin_label: originLabel,
        destination_label: resolveOptionalText(
          'destination_label',
          existing?.destination_label ?? null
        ),
        origin_lat: originLat !== null && originLng !== null ? originLat : null,
        origin_lng: originLat !== null && originLng !== null ? originLng : null,
        seat_or_vehicle: resolveOptionalText('seat_or_vehicle', existing?.seat_or_vehicle ?? null),
        traveler_ids: travelerIds,
        url: nextUrl,
        notes: resolveOptionalText('notes', existing?.notes ?? null),
        sort_order: existing?.sort_order ?? 0
      };

      const prevIds = new Set(existingBookings.map((tb) => tb.id));
      const { nextData, error } = await saveTransportBooking(input, editingId, latest, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();
      deps.onNotify?.(
        editingId !== null ? `Updated "${title}" in Travel → Transit.` : `Added "${title}" to Travel → Transit.`
      );

      const savedBooking =
        editingId !== null
          ? (nextData.transportBookings ?? []).find((tb) => tb.id === editingId)
          : (nextData.transportBookings ?? []).find((tb) => !prevIds.has(tb.id));

      return {
        error: null,
        detailText:
          editingId !== null
            ? `Updated "${title}" in Travel → Transit.`
            : `Added "${title}" to Travel → Transit.`,
        savedTransportBookingId: savedBooking?.id,
        undoLabel: editingId !== null ? 'Revert' : 'Undo',
        undoFn: savedBooking
          ? async () => {
              const cur = deps.getLatestData();
              if (!cur) return 'Trip data not loaded.';
              if (editingId !== null && existing) {
                const { id: _ignored, ...restoreInput } = existing;
                const res = await saveTransportBooking(restoreInput, existing.id, cur, deps.useRemote);
                if (res.error) return res.error;
                commitMerged(deps, cur, res.nextData);
                void deps.syncPendingCount();
                return null;
              }
              const res = await deleteTransportBooking(savedBooking.id, cur, deps.useRemote);
              if (res.error) return res.error;
              commitMerged(deps, cur, res.nextData);
              void deps.syncPendingCount();
              return null;
            }
          : undefined
      };
    }

    case 'delete_transport_booking': {
      if (!canEditShared) {
        return { error: 'Only editors and admins can delete Travel → Transit bookings.' };
      }
      const bookingId = typeof args.booking_id === 'number' ? args.booking_id : null;
      const existing =
        bookingId !== null
          ? ((latest.transportBookings ?? []).find((tb) => tb.id === bookingId) ?? null)
          : null;
      if (!existing) return { error: 'Could not find that transit booking.' };

      const { nextData, error } = await deleteTransportBooking(existing.id, latest, deps.useRemote);
      if (error) return { error };
      commitMerged(deps, latest, nextData);
      void deps.syncPendingCount();
      deps.onNotify?.(`Deleted "${existing.title}".`);

      return {
        error: null,
        detailText: `Deleted "${existing.title}" from Travel → Transit.`
      };
    }

    default:
      return { error: `Unsupported action: ${action.tool}` };
  }
}
