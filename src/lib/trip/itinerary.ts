import type { TripData } from '../../data/fallbackSeed';
import type {
  ItemCategory,
  ItemScope,
  ItemStatus,
  ItineraryItem,
  LocationVote,
  TransitMode
} from '../../data/types';
import { applyLocationVote, buildLocationFields, getItemLocations } from '../itineraryLocations';
import type { DayEntrySortUpdate } from '../itinerarySort';
import {
  enqueueMutation,
  removeQueuedInsert,
  saveCachedTrip,
  updateQueuedInsertPayload,
  type PendingMutation
} from '../offlineStore';
import { supabase } from '../supabase';
import {
  dbUpdateRequiredMessage,
  isMissingLocationsColumnError,
  isMissingRpcError,
  isMissingTravelDayOrderColumnError,
  isPermanentDbError,
  makeId,
  makeTempId,
  needsLocationsColumn,
  type NewItineraryInput
} from './shared';

export async function addItineraryItem(
  input: NewItineraryInput,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  const tempId = makeTempId();
  const optimisticItem: ItineraryItem = {
    ...input,
    id: tempId,
    updated_at: new Date().toISOString()
  };

  if (useRemote && supabase && navigator.onLine) {
    let { data, error } = await supabase.from('itinerary_items').insert(input).select('*').single();

    // Gracefully fall back if migration 017 hasn't been run yet and only 0-1 simple location is present
    if (error && isMissingLocationsColumnError(error)) {
      if (!needsLocationsColumn(input.locations)) {
        const legacyInput = { ...input };
        delete legacyInput.locations;
        const retry = await supabase.from('itinerary_items').insert(legacyInput).select('*').single();
        data = retry.data;
        error = retry.error;
      } else {
        return {
          nextData: currentData,
          queued: false,
          error: dbUpdateRequiredMessage('save multiple locations on a plan', '017_itinerary_locations')
        };
      }
    }

    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        itineraryItems: [...currentData.itineraryItems, data as ItineraryItem],
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && input.city_id === null && (error.code === '23502' || error.message.includes('city_id'))) {
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('save Travel / Transit plans without a city', '011_optional_item_city')
      };
    }
    if (
      error &&
      input.transit_mode &&
      (error.code === '23514' ||
        error.code === '42703' ||
        error.code === 'PGRST204' ||
        error.message.includes('transit_mode'))
    ) {
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('save transport icons', '014_train_transit_mode')
      };
    }
    if (error && isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not save plan: ${error.message}` };
    }
  }

  if (useRemote && supabase) {
    const m: PendingMutation = {
      id: makeId(),
      table: 'itinerary_items',
      action: 'insert',
      payload: input as unknown as Record<string, unknown>,
      tempId,
      createdAt: new Date().toISOString()
    };
    await enqueueMutation(m);
  }

  const nextData: TripData = {
    ...currentData,
    itineraryItems: [...currentData.itineraryItems, optimisticItem]
  };
  await saveCachedTrip(nextData);
  return { nextData, queued: useRemote, error: null };
}

export async function updateItineraryItem(
  rowId: number,
  patch: Partial<NewItineraryInput>,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (useRemote && supabase && navigator.onLine && rowId > 0) {
    let { data, error } = await supabase
      .from('itinerary_items')
      .update(patch)
      .eq('id', rowId)
      .select('*')
      .single();

    if (error && isMissingLocationsColumnError(error)) {
      if (!needsLocationsColumn(patch.locations)) {
        const legacyPatch = { ...patch };
        delete legacyPatch.locations;
        const retry = await supabase
          .from('itinerary_items')
          .update(legacyPatch)
          .eq('id', rowId)
          .select('*')
          .single();
        data = retry.data;
        error = retry.error;
      } else {
        return {
          nextData: currentData,
          queued: false,
          error: dbUpdateRequiredMessage('save multiple locations on a plan', '017_itinerary_locations')
        };
      }
    }

    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        itineraryItems: currentData.itineraryItems.map((it) => (it.id === rowId ? (data as ItineraryItem) : it)),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && patch.city_id === null && (error.code === '23502' || error.message.includes('city_id'))) {
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('save Travel / Transit plans without a city', '011_optional_item_city')
      };
    }
    if (
      error &&
      patch.transit_mode &&
      (error.code === '23514' ||
        error.code === '42703' ||
        error.code === 'PGRST204' ||
        error.message.includes('transit_mode'))
    ) {
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('save transport icons', '014_train_transit_mode')
      };
    }
    if (error && isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not update plan: ${error.message}` };
    }
  }

  let queued = false;
  if (useRemote && supabase) {
    if (rowId > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'itinerary_items',
        action: 'update',
        rowId,
        payload: patch as Record<string, unknown>,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await updateQueuedInsertPayload('itinerary_items', rowId, patch as Record<string, unknown>);
    }
  }

  const nextData: TripData = {
    ...currentData,
    itineraryItems: currentData.itineraryItems.map((it) =>
      it.id === rowId ? { ...it, ...patch, updated_at: new Date().toISOString() } : it
    )
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export async function batchUpdateItinerarySortOrder(
  updates: Array<{ id: number; sort_order: number }>,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  if (updates.length === 0) {
    return { nextData: currentData, queued: false, error: null };
  }

  const updateMap = new Map(updates.map((u) => [u.id, u.sort_order]));
  const nowIso = new Date().toISOString();
  const nextData: TripData = {
    ...currentData,
    itineraryItems: currentData.itineraryItems.map((it) =>
      updateMap.has(it.id) ? { ...it, sort_order: updateMap.get(it.id)!, updated_at: nowIso } : it
    ),
    lastSyncedAt: nowIso
  };
  await saveCachedTrip(nextData);

  if (useRemote && supabase && navigator.onLine) {
    const remoteUpdates = updates.filter((u) => u.id > 0);
    const localUpdates = updates.filter((u) => u.id < 0);
    const results = await Promise.all(
      remoteUpdates.map((u) => supabase!.from('itinerary_items').update({ sort_order: u.sort_order }).eq('id', u.id))
    );
    const permErr = results.find((r) => isPermanentDbError(r.error))?.error;
    if (permErr) {
      await saveCachedTrip(currentData);
      return { nextData: currentData, queued: false, error: `Could not reorder plans: ${permErr.message}` };
    }

    for (const u of localUpdates) {
      await updateQueuedInsertPayload('itinerary_items', u.id, { sort_order: u.sort_order });
    }

    const failedRemote = remoteUpdates.filter((_, idx) => Boolean(results[idx]?.error));
    if (failedRemote.length === 0) {
      return { nextData, queued: false, error: null };
    }

    for (const u of failedRemote) {
      await enqueueMutation({
        id: makeId(),
        table: 'itinerary_items',
        action: 'update',
        rowId: u.id,
        payload: { sort_order: u.sort_order },
        createdAt: nowIso
      });
    }
    return { nextData, queued: true, error: null };
  }

  if (useRemote && supabase) {
    let queuedAny = false;
    for (const u of updates) {
      if (u.id > 0) {
        await enqueueMutation({
          id: makeId(),
          table: 'itinerary_items',
          action: 'update',
          rowId: u.id,
          payload: { sort_order: u.sort_order },
          createdAt: nowIso
        });
        queuedAny = true;
      } else {
        await updateQueuedInsertPayload('itinerary_items', u.id, { sort_order: u.sort_order });
      }
    }
    return { nextData, queued: queuedAny, error: null };
  }

  return { nextData, queued: false, error: null };
}

export async function batchUpdateDayEntrySortOrder(
  updates: DayEntrySortUpdate[],
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  if (updates.length === 0) {
    return { nextData: currentData, queued: false, error: null };
  }

  const planMap = new Map<number, number>();
  const flightMap = new Map<number, number>();
  const transportMap = new Map<number, number>();
  const travelDayMap = new Map<number, number>();

  for (const u of updates) {
    if (u.kind === 'plan') planMap.set(u.id, u.sort_order);
    else if (u.kind === 'flight') flightMap.set(u.id, u.sort_order);
    else if (u.kind === 'transport') transportMap.set(u.id, u.sort_order);
    else travelDayMap.set(u.id, u.sort_order);
  }

  const nowIso = new Date().toISOString();
  const nextData: TripData = {
    ...currentData,
    itineraryItems:
      planMap.size > 0
        ? currentData.itineraryItems.map((it) =>
            planMap.has(it.id) ? { ...it, sort_order: planMap.get(it.id)!, updated_at: nowIso } : it
          )
        : currentData.itineraryItems,
    flights:
      flightMap.size > 0
        ? currentData.flights.map((f) =>
            flightMap.has(f.id) ? { ...f, sort_order: flightMap.get(f.id)! } : f
          )
        : currentData.flights,
    transportBookings:
      transportMap.size > 0
        ? (currentData.transportBookings ?? []).map((tb) =>
            transportMap.has(tb.id) ? { ...tb, sort_order: transportMap.get(tb.id)! } : tb
          )
        : currentData.transportBookings,
    travelDays:
      travelDayMap.size > 0
        ? (currentData.travelDays ?? []).map((td) =>
            travelDayMap.has(td.id) ? { ...td, sort_order: travelDayMap.get(td.id)!, updated_at: nowIso } : td
          )
        : currentData.travelDays,
    lastSyncedAt: nowIso
  };
  await saveCachedTrip(nextData);

  const tableForKind = (kind: DayEntrySortUpdate['kind']) =>
    kind === 'plan'
      ? 'itinerary_items'
      : kind === 'flight'
        ? 'flights'
        : kind === 'transport'
          ? 'transport_bookings'
          : 'travel_days';

  if (useRemote && supabase && navigator.onLine) {
    const remoteUpdates = updates.filter((u) => u.id > 0);
    const localUpdates = updates.filter((u) => u.id < 0);
    const results = await Promise.all(
      remoteUpdates.map((u) =>
        supabase!.from(tableForKind(u.kind)).update({ sort_order: u.sort_order }).eq('id', u.id)
      )
    );

    const missingCol = results.find((r) => isMissingTravelDayOrderColumnError(r.error));
    if (missingCol) {
      await saveCachedTrip(currentData);
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('save custom order for travel day cards', '015_travel_days_ordering')
      };
    }

    const permErr = results.find((r) => isPermanentDbError(r.error))?.error;
    if (permErr) {
      await saveCachedTrip(currentData);
      return {
        nextData: currentData,
        queued: false,
        error: `Could not reorder entries: ${permErr.message}`
      };
    }

    for (const u of localUpdates) {
      await updateQueuedInsertPayload(tableForKind(u.kind), u.id, { sort_order: u.sort_order });
    }

    const failedRemote = remoteUpdates.filter((_, idx) => Boolean(results[idx]?.error));
    if (failedRemote.length === 0) {
      return { nextData, queued: false, error: null };
    }

    for (const u of failedRemote) {
      await enqueueMutation({
        id: makeId(),
        table: tableForKind(u.kind),
        action: 'update',
        rowId: u.id,
        payload: { sort_order: u.sort_order },
        createdAt: nowIso
      });
    }
    return { nextData, queued: true, error: null };
  }

  if (useRemote && supabase) {
    let queuedAny = false;
    for (const u of updates) {
      if (u.id > 0) {
        await enqueueMutation({
          id: makeId(),
          table: tableForKind(u.kind),
          action: 'update',
          rowId: u.id,
          payload: { sort_order: u.sort_order },
          createdAt: nowIso
        });
        queuedAny = true;
      } else {
        await updateQueuedInsertPayload(tableForKind(u.kind), u.id, { sort_order: u.sort_order });
      }
    }
    return { nextData, queued: queuedAny, error: null };
  }

  return { nextData, queued: false, error: null };
}

export async function deleteItineraryItem(
  rowId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (useRemote && supabase && navigator.onLine && rowId > 0) {
    const { error } = await supabase.from('itinerary_items').delete().eq('id', rowId);
    if (!error) {
      const nextData: TripData = {
        ...currentData,
        itineraryItems: currentData.itineraryItems.filter((it) => it.id !== rowId),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not delete plan: ${error.message}` };
    }
  }

  let queued = false;
  if (useRemote && supabase) {
    if (rowId > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'itinerary_items',
        action: 'delete',
        rowId,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await removeQueuedInsert('itinerary_items', rowId);
    }
  }

  const nextData: TripData = {
    ...currentData,
    itineraryItems: currentData.itineraryItems.filter((it) => it.id !== rowId)
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export type MoveLocationDestination =
  | {
      kind: 'existing';
      targetItemId: number;
    }
  | {
      kind: 'new';
      city_id: number | null;
      item_date: string | null;
      time_label: string | null;
      title: string;
      category: ItemCategory;
      transit_mode: TransitMode | null;
      status: ItemStatus;
      scope: ItemScope;
      traveler_ids: number[];
      created_by: number;
    };

export interface MoveLocationRequest {
  sourceItemId: number;
  locationIndex: number;
  destination: MoveLocationDestination;
  deleteEmptySource?: boolean;
}

/**
 * Moves a single location entry from one itinerary plan to either an existing plan
 * or a newly created plan. Writes the destination first so a mid-flight network or
 * permission failure never drops the location.
 */
export async function moveItineraryLocation(
  req: MoveLocationRequest,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  const sourceItem = currentData.itineraryItems.find((it) => it.id === req.sourceItemId);
  if (!sourceItem) {
    return { nextData: currentData, queued: false, error: 'Source plan could not be found.' };
  }

  const sourceLocations = getItemLocations(sourceItem);
  if (req.locationIndex < 0 || req.locationIndex >= sourceLocations.length) {
    return {
      nextData: currentData,
      queued: false,
      error: 'That location was already moved or removed.'
    };
  }

  const movingLocation = sourceLocations[req.locationIndex];
  const remainingLocations = sourceLocations.filter((_, idx) => idx !== req.locationIndex);

  let afterDestinationData = currentData;
  let queuedAny = false;

  // Step 1: Write destination first (safe against mid-flight failure)
  if (req.destination.kind === 'existing') {
    const targetItemId = req.destination.targetItemId;
    if (targetItemId === req.sourceItemId) {
      return {
        nextData: currentData,
        queued: false,
        error: 'Choose a different plan to move this location into.'
      };
    }

    const targetItem = currentData.itineraryItems.find((it) => it.id === targetItemId);
    if (!targetItem) {
      return { nextData: currentData, queued: false, error: 'Target plan could not be found.' };
    }

    const nextTargetLocations = [...getItemLocations(targetItem), movingLocation];
    const targetLocationFields = buildLocationFields(nextTargetLocations);
    const destRes = await updateItineraryItem(targetItem.id, targetLocationFields, currentData, useRemote);
    if (destRes.error) {
      return { nextData: currentData, queued: false, error: destRes.error };
    }
    afterDestinationData = destRes.nextData;
    queuedAny = queuedAny || destRes.queued;
  } else {
    const trimmedTitle = req.destination.title.trim();
    if (!trimmedTitle) {
      return { nextData: currentData, queued: false, error: 'Please enter a title for the new plan.' };
    }

    const newLocationFields = buildLocationFields([movingLocation]);
    const newPlanInput: NewItineraryInput = {
      city_id: req.destination.city_id,
      item_date: req.destination.item_date,
      time_label: req.destination.time_label?.trim() || null,
      sort_order: 0,
      title: trimmedTitle,
      category: req.destination.category,
      transit_mode: req.destination.category === 'transit' ? req.destination.transit_mode : null,
      status: req.destination.status,
      scope: req.destination.scope,
      traveler_ids:
        req.destination.scope === 'all'
          ? []
          : req.destination.traveler_ids.length > 0
            ? req.destination.traveler_ids
            : [req.destination.created_by],
      location_name: newLocationFields.location_name,
      lat: newLocationFields.lat,
      lng: newLocationFields.lng,
      locations: newLocationFields.locations,
      notes: null,
      url: null,
      created_by: req.destination.created_by
    };

    const destRes = await addItineraryItem(newPlanInput, currentData, useRemote);
    if (destRes.error) {
      return { nextData: currentData, queued: false, error: destRes.error };
    }
    afterDestinationData = destRes.nextData;
    queuedAny = queuedAny || destRes.queued;
  }

  // Step 2: Remove location from source plan (or delete empty source plan if requested)
  if (remainingLocations.length === 0 && req.deleteEmptySource) {
    const delRes = await deleteItineraryItem(sourceItem.id, afterDestinationData, useRemote);
    if (delRes.error) {
      return {
        nextData: afterDestinationData,
        queued: queuedAny,
        error: `Location was added to the destination, but the empty source plan could not be deleted: ${delRes.error}`
      };
    }
    return {
      nextData: delRes.nextData,
      queued: queuedAny || delRes.queued,
      error: null
    };
  }

  const remainingFields = buildLocationFields(remainingLocations);
  const srcRes = await updateItineraryItem(sourceItem.id, remainingFields, afterDestinationData, useRemote);
  if (srcRes.error) {
    return {
      nextData: afterDestinationData,
      queued: queuedAny,
      error: `Location was added to the destination, but could not be removed from "${sourceItem.title}": ${srcRes.error}`
    };
  }

  return {
    nextData: srcRes.nextData,
    queued: queuedAny || srcRes.queued,
    error: null
  };
}

export async function toggleItineraryRsvp(
  item: ItineraryItem,
  travelerId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  if (useRemote && supabase && navigator.onLine && item.id > 0) {
    // Prefer atomic Postgres RPC (migration 016): works for viewers & prevents concurrent overwrite races
    const rpcRes = await supabase.rpc('toggle_itinerary_rsvp', { p_item_id: item.id });
    if (!rpcRes.error && rpcRes.data) {
      const nextData: TripData = {
        ...currentData,
        itineraryItems: currentData.itineraryItems.map((it) =>
          it.id === item.id ? (rpcRes.data as ItineraryItem) : it
        ),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }

    if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
      if (isPermanentDbError(rpcRes.error)) {
        return {
          nextData: currentData,
          queued: false,
          error: `Could not save RSVP: ${rpcRes.error.message}`
        };
      }
      // Transient network error: fall through to offline queue below
    } else {
      const { data: latestRow, error: readErr } = await supabase
        .from('itinerary_items')
        .select('rsvp_ids')
        .eq('id', item.id)
        .single();

      const baseRsvps: number[] =
        !readErr && Array.isArray(latestRow?.rsvp_ids) ? (latestRow.rsvp_ids as number[]) : (item.rsvp_ids ?? []);

      const nextRsvps = baseRsvps.includes(travelerId)
        ? baseRsvps.filter((id) => id !== travelerId)
        : [...baseRsvps, travelerId];

      const { data, error } = await supabase
        .from('itinerary_items')
        .update({ rsvp_ids: nextRsvps })
        .eq('id', item.id)
        .select('*')
        .single();
      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          itineraryItems: currentData.itineraryItems.map((it) => (it.id === item.id ? (data as ItineraryItem) : it)),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }
      if (error && isPermanentDbError(error)) {
        return {
          nextData: currentData,
          queued: false,
          error: error.message.includes('rsvp_ids')
            ? dbUpdateRequiredMessage('save RSVPs', '004_itinerary_rsvps')
            : `Could not save RSVP: ${error.message}`
        };
      }
    }
  }

  const existing = item.rsvp_ids ?? [];
  const nextRsvps = existing.includes(travelerId)
    ? existing.filter((id) => id !== travelerId)
    : [...existing, travelerId];

  let queued = false;
  if (useRemote && supabase) {
    if (item.id > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'itinerary_items',
        action: 'rpc_toggle_rsvp',
        rowId: item.id,
        travelerId,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await updateQueuedInsertPayload('itinerary_items', item.id, { rsvp_ids: nextRsvps });
    }
  }

  const nextData: TripData = {
    ...currentData,
    itineraryItems: currentData.itineraryItems.map((it) =>
      it.id === item.id ? { ...it, rsvp_ids: nextRsvps, updated_at: new Date().toISOString() } : it
    )
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export async function voteItineraryLocation(
  item: ItineraryItem,
  locationIndex: number,
  vote: LocationVote,
  travelerId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  const baseLocations = getItemLocations(item);
  if (locationIndex < 0 || locationIndex >= baseLocations.length) {
    return { nextData: currentData, queued: false, error: 'That location could not be found.' };
  }

  if (useRemote && supabase && navigator.onLine && item.id > 0) {
    // Prefer atomic Postgres RPC (migration 028): works for viewers & prevents concurrent overwrite races
    const rpcRes = await supabase.rpc('vote_itinerary_location', {
      p_item_id: item.id,
      p_location_index: locationIndex,
      p_vote: vote
    });
    if (!rpcRes.error && rpcRes.data) {
      const nextData: TripData = {
        ...currentData,
        itineraryItems: currentData.itineraryItems.map((it) =>
          it.id === item.id ? (rpcRes.data as ItineraryItem) : it
        ),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }

    if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
      if (isPermanentDbError(rpcRes.error)) {
        return {
          nextData: currentData,
          queued: false,
          error: `Could not save vote: ${rpcRes.error.message}`
        };
      }
      // Transient network error: fall through to offline queue below
    } else {
      // Fallback when migration 028 hasn't been run yet: direct locations jsonb update (works for editors/admins)
      const { data: latestRow, error: readErr } = await supabase
        .from('itinerary_items')
        .select('locations, location_name, lat, lng')
        .eq('id', item.id)
        .single();

      const latestLocations =
        !readErr && latestRow
          ? getItemLocations(latestRow as Pick<ItineraryItem, 'location_name' | 'lat' | 'lng' | 'locations'>)
          : baseLocations;
      const nextLocations = applyLocationVote(latestLocations, locationIndex, travelerId, vote);

      const { data, error } = await supabase
        .from('itinerary_items')
        .update({ locations: nextLocations })
        .eq('id', item.id)
        .select('*')
        .single();

      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          itineraryItems: currentData.itineraryItems.map((it) => (it.id === item.id ? (data as ItineraryItem) : it)),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }

      if (error && isPermanentDbError(error)) {
        const msgLower = error.message.toLowerCase();
        const isRlsOrMissingCol =
          msgLower.includes('row-level security') ||
          msgLower.includes('permission denied') ||
          error.code === '42501';
        return {
          nextData: currentData,
          queued: false,
          error: isMissingLocationsColumnError(error)
            ? dbUpdateRequiredMessage('save location votes', '017_itinerary_locations')
            : isRlsOrMissingCol
              ? dbUpdateRequiredMessage('let all travelers vote on locations', '028_location_votes')
              : `Could not save vote: ${error.message}`
        };
      }
    }
  }

  const nextLocations = applyLocationVote(baseLocations, locationIndex, travelerId, vote);
  const nextFields = buildLocationFields(nextLocations);

  let queued = false;
  if (useRemote && supabase) {
    if (item.id > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'itinerary_items',
        action: 'rpc_vote_location',
        rowId: item.id,
        locationIndex,
        travelerId,
        vote,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await updateQueuedInsertPayload('itinerary_items', item.id, { locations: nextFields.locations });
    }
  }

  const nextData: TripData = {
    ...currentData,
    itineraryItems: currentData.itineraryItems.map((it) =>
      it.id === item.id
        ? { ...it, locations: nextFields.locations, updated_at: new Date().toISOString() }
        : it
    )
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}
