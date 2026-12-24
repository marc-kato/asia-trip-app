import { supabase } from './supabase';
import {
  enqueueMutation,
  loadCachedTrip,
  loadPendingMutations,
  removeMutation,
  removeQueuedInsert,
  saveCachedTrip,
  updateQueuedInsertPayload,
  type PendingMutation
} from './offlineStore';
import { createFallbackTripData, type TripData } from '../data/fallbackSeed';
import type {
  CheckIn,
  CheckInStatus,
  City,
  DocItem,
  Flight,
  ItemCategory,
  ItemScope,
  ItemStatus,
  ItineraryItem,
  Stay,
  TransitMode,
  TravelDay,
  Traveler,
  TravelerRole
} from '../data/types';
import { buildLocationFields, getItemLocations } from './itineraryLocations';
import type { DayEntrySortUpdate } from './itinerarySort';

export type NewCityInput = Omit<City, 'id'>;
export type NewItineraryInput = Omit<ItineraryItem, 'id' | 'updated_at'>;
export type NewStayInput = Omit<Stay, 'id'>;
export type NewFlightInput = Omit<Flight, 'id'>;
export type NewDocInput = Omit<DocItem, 'id'>;
export type UpsertCheckInInput = Omit<CheckIn, 'updated_at'>;
export type NewTravelDayInput = Omit<TravelDay, 'id' | 'updated_at'>;

let tempIdSeq = 0;

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function makeTempId(): number {
  tempIdSeq = (tempIdSeq + 1) % 1000;
  return -(Date.now() * 1000 + tempIdSeq);
}

function dbUpdateRequiredMessage(actionLabel: string, technicalHint: string): string {
  if (import.meta.env.DEV) {
    console.warn(`[tripService] Database schema update needed (${technicalHint})`);
  }
  return `Unable to ${actionLabel} right now. Ask your trip admin to apply the latest trip database update.`;
}

function isMissingRpcError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    msg.includes('Could not find the function') ||
    msg.includes('does not exist')
  );
}

/**
 * Distinguishes permanent Postgres / PostgREST / RLS rejections from transient offline/network errors.
 */
function isPermanentDbError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const msg = (error.message ?? '').toLowerCase();
  // PostgREST JWT/auth errors (e.g. PGRST301/302/303) are transient until the session refreshes
  if (/^PGRST30\d$/.test(code) || msg.includes('jwt expired') || msg.includes('invalid jwt')) {
    return false;
  }
  if (/^(22|23|42|P0|PGRST)/.test(code)) return true;
  if (
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    msg.includes('violates') ||
    msg.includes('not authorized')
  ) {
    return true;
  }
  return false;
}

export interface FlushResult {
  flushed: number;
  remaining: number;
  droppedCount: number;
}

export interface FetchTripResult {
  data: TripData | null;
  fromCache: boolean;
  pendingCount: number;
  droppedCount: number;
  error?: string;
}

let flushInFlight: Promise<FlushResult> | null = null;

async function runFlushPendingMutations(): Promise<FlushResult> {
  if (!supabase || !navigator.onLine) {
    const queued = await loadPendingMutations();
    return { flushed: 0, remaining: queued.length, droppedCount: 0 };
  }

  // Wait until an authenticated session is active so unauthenticated writes never trigger RLS 42501 drops
  const {
    data: { session }
  } = await supabase.auth.getSession();
  if (!session) {
    const queued = await loadPendingMutations();
    return { flushed: 0, remaining: queued.length, droppedCount: 0 };
  }

  const mutations = await loadPendingMutations();
  let flushed = 0;
  let droppedCount = 0;

  for (const m of mutations) {
    try {
      let err: { code?: string; message?: string } | null = null;

      if (m.action === 'insert') {
        let res = await supabase.from(m.table).insert(m.payload);
        if (
          res.error &&
          m.table === 'itinerary_items' &&
          isMissingLocationsColumnError(res.error) &&
          !needsLocationsColumn(m.payload.locations as NewItineraryInput['locations'])
        ) {
          const legacyPayload = { ...m.payload };
          delete legacyPayload.locations;
          res = await supabase.from(m.table).insert(legacyPayload);
        }
        err = res.error;
      } else if (m.action === 'update') {
        let res = await supabase.from(m.table).update(m.payload).eq('id', m.rowId);
        if (
          res.error &&
          m.table === 'itinerary_items' &&
          isMissingLocationsColumnError(res.error) &&
          !needsLocationsColumn(m.payload.locations as NewItineraryInput['locations'])
        ) {
          const legacyPayload = { ...m.payload };
          delete legacyPayload.locations;
          res = await supabase.from(m.table).update(legacyPayload).eq('id', m.rowId);
        }
        err = res.error;
      } else if (m.action === 'delete') {
        const res = await supabase.from(m.table).delete().eq('id', m.rowId);
        err = res.error;
      } else if (m.action === 'rpc_toggle_doc_check') {
        const rpcRes = await supabase.rpc('toggle_doc_check', {
          p_doc_id: m.rowId,
          p_target_traveler_id: m.travelerId
        });
        if (rpcRes.error && isMissingRpcError(rpcRes.error)) {
          const { data: latest } = await supabase
            .from('docs_and_lists')
            .select('checked_by')
            .eq('id', m.rowId)
            .single();
          const base = Array.isArray(latest?.checked_by) ? (latest.checked_by as number[]) : [];
          const nextChecked = m.isSingleGroupCheck
            ? base.length > 0
              ? []
              : [m.travelerId]
            : base.includes(m.travelerId)
              ? base.filter((id) => id !== m.travelerId)
              : [...base, m.travelerId];
          const upd = await supabase
            .from('docs_and_lists')
            .update({ checked_by: nextChecked })
            .eq('id', m.rowId);
          err = upd.error;
        } else {
          err = rpcRes.error;
        }
      } else if (m.action === 'rpc_toggle_rsvp') {
        const rpcRes = await supabase.rpc('toggle_itinerary_rsvp', { p_item_id: m.rowId });
        if (rpcRes.error && isMissingRpcError(rpcRes.error)) {
          const { data: latest } = await supabase
            .from('itinerary_items')
            .select('rsvp_ids')
            .eq('id', m.rowId)
            .single();
          const base = Array.isArray(latest?.rsvp_ids) ? (latest.rsvp_ids as number[]) : [];
          const nextRsvps = base.includes(m.travelerId)
            ? base.filter((id) => id !== m.travelerId)
            : [...base, m.travelerId];
          const upd = await supabase
            .from('itinerary_items')
            .update({ rsvp_ids: nextRsvps })
            .eq('id', m.rowId);
          err = upd.error;
        } else {
          err = rpcRes.error;
        }
      }

      if (err) {
        if (isPermanentDbError(err)) {
          // Drop permanently rejected mutations (e.g. RLS denial / deleted row) so they never block the queue
          console.warn(`Dropping rejected offline mutation (${m.table} ${m.action}):`, err.message);
          await removeMutation(m.id);
          droppedCount += 1;
          continue;
        }
        // Transient network/server error: stop here so ordering is preserved
        break;
      }

      await removeMutation(m.id);
      flushed += 1;
    } catch {
      // Network failure: stop on first failure so ordering is preserved
      break;
    }
  }

  const remaining = (await loadPendingMutations()).length;
  return { flushed, remaining, droppedCount };
}

export function flushPendingMutations(): Promise<FlushResult> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = runFlushPendingMutations().finally(() => {
    flushInFlight = null;
  });
  return flushInFlight;
}

export async function fetchTripData(
  useRemote: boolean,
  ownerUserId?: string | null
): Promise<FetchTripResult> {
  let droppedCount = 0;
  let pendingCount = (await loadPendingMutations()).length;

  if (useRemote && supabase && navigator.onLine) {
    if (pendingCount > 0) {
      const flushRes = await flushPendingMutations();
      pendingCount = flushRes.remaining;
      droppedCount = flushRes.droppedCount;
    }

    // Do not overwrite the local snapshot with remote data while offline edits remain un-flushed,
    // otherwise offline-created items and edits would vanish from the UI until the next flush.
    if (pendingCount === 0) {
      const [travelersRes, citiesRes, staysRes, itemsRes, flightsRes, docsRes, checkInsRes, travelDaysRes] =
        await Promise.all([
          supabase.from('travelers').select('*').order('id'),
          supabase.from('cities').select('*').order('start_date').order('sort_order'),
          supabase.from('stays').select('*').order('check_in'),
          supabase
            .from('itinerary_items')
            .select('*')
            .order('item_date', { ascending: true, nullsFirst: false })
            .order('sort_order')
            .order('id'),
          supabase.from('flights').select('*').order('flight_date').order('sort_order').order('id'),
          supabase.from('docs_and_lists').select('*').order('sort_order').order('id'),
          supabase.from('check_ins').select('*').order('updated_at', { ascending: false }),
          supabase.from('travel_days').select('*').order('day_date')
        ]);

      const firstError =
        travelersRes.error ||
        citiesRes.error ||
        staysRes.error ||
        itemsRes.error ||
        flightsRes.error ||
        docsRes.error;

      if (!firstError) {
        const data: TripData = {
          travelers: travelersRes.data ?? [],
          cities: citiesRes.data ?? [],
          stays: staysRes.data ?? [],
          itineraryItems: itemsRes.data ?? [],
          flights: flightsRes.data ?? [],
          docs: docsRes.data ?? [],
          // Gracefully default to [] if optional migrations haven't been run yet
          checkIns: checkInsRes.error ? [] : (checkInsRes.data ?? []),
          travelDays: travelDaysRes.error ? [] : (travelDaysRes.data ?? []),
          lastSyncedAt: new Date().toISOString()
        };
        const remainingNow = (await loadPendingMutations()).length;
        if (remainingNow === 0) {
          await saveCachedTrip(data, ownerUserId);
          return { data, fromCache: false, pendingCount: 0, droppedCount };
        }
        pendingCount = remainingNow;
      }
    }
  }

  const cached = await loadCachedTrip(ownerUserId);
  if (cached) {
    return {
      data: { ...cached, checkIns: cached.checkIns ?? [], travelDays: cached.travelDays ?? [] },
      fromCache: true,
      pendingCount,
      droppedCount
    };
  }

  // Never pollute a signed-in user's offline IndexedDB cache with synthetic preview demo data
  if (useRemote) {
    return {
      data: null,
      fromCache: true,
      pendingCount,
      droppedCount,
      error: 'Could not sync your trip right now. Check your internet connection and try again.'
    };
  }

  const fallback = createFallbackTripData();
  return { data: fallback, fromCache: true, pendingCount: 0, droppedCount: 0 };
}

function isMissingLocationsColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (error.code === '42703' || error.code === 'PGRST204') && msg.includes('locations');
}

function needsLocationsColumn(locations: NewItineraryInput['locations']): boolean {
  if (!Array.isArray(locations) || locations.length === 0) return false;
  if (locations.length > 1) return true;
  const first = locations[0];
  return Boolean(
    first && (first.note || first.url || first.hours_note || first.google_place_id || first.google_maps_uri)
  );
}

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
      (error.code === '23514' || error.code === '42703' || error.code === 'PGRST204' || error.message.includes('transit_mode'))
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
      (error.code === '23514' || error.code === '42703' || error.code === 'PGRST204' || error.message.includes('transit_mode'))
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

function isMissingTravelDayOrderColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    (error.code === '42703' || error.code === 'PGRST204') &&
    (msg.includes('sort_order') || msg.includes('time_label'))
  );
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
  const travelDayMap = new Map<number, number>();

  for (const u of updates) {
    if (u.kind === 'plan') planMap.set(u.id, u.sort_order);
    else if (u.kind === 'flight') flightMap.set(u.id, u.sort_order);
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
    kind === 'plan' ? 'itinerary_items' : kind === 'flight' ? 'flights' : 'travel_days';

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

export async function saveStay(
  input: NewStayInput,
  editingId: number | null,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (editingId !== null) {
    if (useRemote && supabase && navigator.onLine && editingId > 0) {
      const { data, error } = await supabase.from('stays').update(input).eq('id', editingId).select('*').single();
      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          stays: currentData.stays.map((s) => (s.id === editingId ? (data as Stay) : s)),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }
      if (error && isPermanentDbError(error)) {
        return { nextData: currentData, queued: false, error: `Could not update stay: ${error.message}` };
      }
    }
    let queued = false;
    if (useRemote && supabase) {
      if (editingId > 0) {
        await enqueueMutation({
          id: makeId(),
          table: 'stays',
          action: 'update',
          rowId: editingId,
          payload: input as unknown as Record<string, unknown>,
          createdAt: new Date().toISOString()
        });
        queued = true;
      } else {
        await updateQueuedInsertPayload('stays', editingId, input as unknown as Record<string, unknown>);
      }
    }
    const nextData: TripData = {
      ...currentData,
      stays: currentData.stays.map((s) => (s.id === editingId ? { ...s, ...input } : s))
    };
    await saveCachedTrip(nextData);
    return { nextData, queued, error: null };
  }

  const tempId = makeTempId();
  if (useRemote && supabase && navigator.onLine) {
    const { data, error } = await supabase.from('stays').insert(input).select('*').single();
    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        stays: [...currentData.stays, data as Stay],
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not save stay: ${error.message}` };
    }
  }
  if (useRemote && supabase) {
    await enqueueMutation({
      id: makeId(),
      table: 'stays',
      action: 'insert',
      payload: input as unknown as Record<string, unknown>,
      tempId,
      createdAt: new Date().toISOString()
    });
  }
  const nextData: TripData = {
    ...currentData,
    stays: [...currentData.stays, { ...input, id: tempId }]
  };
  await saveCachedTrip(nextData);
  return { nextData, queued: useRemote, error: null };
}

export async function deleteStay(
  rowId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (useRemote && supabase && navigator.onLine && rowId > 0) {
    const { error } = await supabase.from('stays').delete().eq('id', rowId);
    if (!error) {
      const nextData: TripData = {
        ...currentData,
        stays: currentData.stays.filter((s) => s.id !== rowId),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not delete stay: ${error.message}` };
    }
  }

  let queued = false;
  if (useRemote && supabase) {
    if (rowId > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'stays',
        action: 'delete',
        rowId,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await removeQueuedInsert('stays', rowId);
    }
  }

  const nextData: TripData = {
    ...currentData,
    stays: currentData.stays.filter((s) => s.id !== rowId)
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export async function toggleDocCheck(
  doc: DocItem,
  travelerId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  const isSingleGroupCheck = doc.kind === 'ticket' && doc.track_per_person === false;

  if (useRemote && supabase && navigator.onLine && doc.id > 0) {
    // Prefer atomic Postgres RPC (migration 016): works for viewers & prevents concurrent overwrite races
    const rpcRes = await supabase.rpc('toggle_doc_check', {
      p_doc_id: doc.id,
      p_target_traveler_id: travelerId
    });
    if (!rpcRes.error && rpcRes.data) {
      const nextData: TripData = {
        ...currentData,
        docs: currentData.docs.map((d) => (d.id === doc.id ? (rpcRes.data as DocItem) : d)),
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
          error: `Could not save check: ${rpcRes.error.message}`
        };
      }
      // Transient network error: fall through to offline queue below
    } else {
      // Graceful fallback when migration 016 hasn't been applied yet
      const { data: latestRow, error: readErr } = await supabase
        .from('docs_and_lists')
        .select('checked_by')
        .eq('id', doc.id)
        .single();

      const baseChecked: number[] =
        !readErr && Array.isArray(latestRow?.checked_by) ? (latestRow.checked_by as number[]) : doc.checked_by;

      const nextChecked = isSingleGroupCheck
        ? baseChecked.length > 0
          ? []
          : [travelerId]
        : baseChecked.includes(travelerId)
          ? baseChecked.filter((id) => id !== travelerId)
          : [...baseChecked, travelerId];

      const { data, error } = await supabase
        .from('docs_and_lists')
        .update({ checked_by: nextChecked })
        .eq('id', doc.id)
        .select('*')
        .single();

      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          docs: currentData.docs.map((d) => (d.id === doc.id ? (data as DocItem) : d)),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }

      if (error && isPermanentDbError(error)) {
        return {
          nextData: currentData,
          queued: false,
          error: `Could not save check: ${error.message}`
        };
      }
    }
  }

  const nextChecked = isSingleGroupCheck
    ? doc.checked_by.length > 0
      ? []
      : [travelerId]
    : doc.checked_by.includes(travelerId)
      ? doc.checked_by.filter((id) => id !== travelerId)
      : [...doc.checked_by, travelerId];

  let queued = false;
  if (useRemote && supabase) {
    if (doc.id > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'docs_and_lists',
        action: 'rpc_toggle_doc_check',
        rowId: doc.id,
        travelerId,
        isSingleGroupCheck,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await updateQueuedInsertPayload('docs_and_lists', doc.id, { checked_by: nextChecked });
    }
  }

  const nextData: TripData = {
    ...currentData,
    docs: currentData.docs.map((d) => (d.id === doc.id ? { ...d, checked_by: nextChecked } : d))
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export async function addShoppingItem(
  title: string,
  travelerId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  const input: NewDocInput = {
    kind: 'shopping',
    city_id: null,
    title: title.trim(),
    due_date: null,
    url: null,
    notes: null,
    checked_by: [],
    sort_order: 20 + currentData.docs.length,
    created_by: travelerId
  };
  const tempId = makeTempId();

  if (useRemote && supabase && navigator.onLine) {
    const { data, error } = await supabase.from('docs_and_lists').insert(input).select('*').single();
    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        docs: [...currentData.docs, data as DocItem],
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not add shopping item: ${error.message}` };
    }
  }

  if (useRemote && supabase) {
    await enqueueMutation({
      id: makeId(),
      table: 'docs_and_lists',
      action: 'insert',
      payload: input as unknown as Record<string, unknown>,
      tempId,
      createdAt: new Date().toISOString()
    });
  }

  const nextData: TripData = {
    ...currentData,
    docs: [...currentData.docs, { ...input, id: tempId }]
  };
  await saveCachedTrip(nextData);
  return { nextData, queued: useRemote, error: null };
}

export async function deleteShoppingItem(
  docId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (useRemote && supabase && navigator.onLine && docId > 0) {
    const { error } = await supabase.from('docs_and_lists').delete().eq('id', docId);
    if (!error) {
      const nextData: TripData = {
        ...currentData,
        docs: currentData.docs.filter((d) => d.id !== docId),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not delete item: ${error.message}` };
    }
  }

  let queued = false;
  if (useRemote && supabase) {
    if (docId > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'docs_and_lists',
        action: 'delete',
        rowId: docId,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await removeQueuedInsert('docs_and_lists', docId);
    }
  }

  const nextData: TripData = {
    ...currentData,
    docs: currentData.docs.filter((d) => d.id !== docId)
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export interface SaveTicketInput {
  kind: 'visa' | 'ticket';
  title: string;
  due_date: string | null;
  remind_date: string | null;
  remind_time: string | null;
  url: string | null;
  notes: string | null;
  track_per_person: boolean;
  traveler_ids: number[];
  responsible_ids: number[];
}

export async function saveTicketDoc(
  input: SaveTicketInput,
  editingId: number | null,
  travelerId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error: string | null }> {
  const existing = editingId !== null ? currentData.docs.find((d) => d.id === editingId) ?? null : null;
  const cleanRemindDate = input.remind_date?.trim() || null;
  const cleanRemindTime = cleanRemindDate ? input.remind_time?.trim() || null : null;
  const includeResponsible =
    input.responsible_ids.length > 0 || (existing?.responsible_ids?.length ?? 0) > 0;
  const includeReminder =
    Boolean(cleanRemindDate) ||
    Boolean(cleanRemindTime) ||
    Boolean(existing?.remind_date) ||
    Boolean(existing?.remind_time);

  if (editingId !== null && existing) {
    const patch: Record<string, unknown> = {
      title: input.title,
      due_date: input.due_date,
      url: input.url,
      notes: input.notes,
      track_per_person: input.track_per_person,
      traveler_ids: input.traveler_ids,
      ...(includeResponsible ? { responsible_ids: input.responsible_ids } : {}),
      ...(includeReminder ? { remind_date: cleanRemindDate, remind_time: cleanRemindTime } : {})
    };

    if (useRemote && supabase && navigator.onLine && editingId > 0) {
      const { data, error } = await supabase
        .from('docs_and_lists')
        .update(patch)
        .eq('id', editingId)
        .select('*')
        .single();
      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          docs: currentData.docs.map((d) => (d.id === editingId ? (data as DocItem) : d)),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }
      if (error && isPermanentDbError(error)) {
        return {
          nextData: currentData,
          queued: false,
          error:
            error.message.includes('remind_date') || error.message.includes('remind_time')
              ? dbUpdateRequiredMessage('save reminder dates and times', '019_doc_reminders')
              : error.message.includes('responsible_ids')
                ? dbUpdateRequiredMessage('use Shared Task responsibility', '013_docs_responsible_ids')
                : 'Could not update booking. Please check your permissions and try again.'
        };
      }
    }

    let queued = false;
    if (useRemote && supabase) {
      if (editingId > 0) {
        await enqueueMutation({
          id: makeId(),
          table: 'docs_and_lists',
          action: 'update',
          rowId: editingId,
          payload: patch,
          createdAt: new Date().toISOString()
        });
        queued = true;
      } else {
        await updateQueuedInsertPayload('docs_and_lists', editingId, patch);
      }
    }

    const nextData: TripData = {
      ...currentData,
      docs: currentData.docs.map((d) =>
        d.id === editingId
          ? {
              ...d,
              ...patch,
              responsible_ids: input.responsible_ids,
              remind_date: cleanRemindDate,
              remind_time: cleanRemindTime
            }
          : d
      )
    };
    await saveCachedTrip(nextData);
    return { nextData, queued, error: null };
  }

  const newDoc: NewDocInput = {
    kind: input.kind,
    city_id: null,
    title: input.title,
    due_date: input.due_date,
    ...(includeReminder ? { remind_date: cleanRemindDate, remind_time: cleanRemindTime } : {}),
    url: input.url,
    notes: input.notes,
    track_per_person: input.track_per_person,
    traveler_ids: input.traveler_ids,
    ...(includeResponsible ? { responsible_ids: input.responsible_ids } : {}),
    checked_by: [],
    sort_order: 10 + currentData.docs.filter((d) => d.kind === input.kind).length,
    created_by: travelerId
  };
  const tempId = makeTempId();

  if (useRemote && supabase && navigator.onLine) {
    const { data, error } = await supabase.from('docs_and_lists').insert(newDoc).select('*').single();
    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        docs: [...currentData.docs, data as DocItem],
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && isPermanentDbError(error)) {
      return {
        nextData: currentData,
        queued: false,
        error:
          error.message.includes('remind_date') || error.message.includes('remind_time')
            ? dbUpdateRequiredMessage('save reminder dates and times', '019_doc_reminders')
            : error.message.includes('responsible_ids')
              ? dbUpdateRequiredMessage('use Shared Task responsibility', '013_docs_responsible_ids')
              : 'Could not add booking. Please check your permissions and try again.'
      };
    }
  }

  if (useRemote && supabase) {
    await enqueueMutation({
      id: makeId(),
      table: 'docs_and_lists',
      action: 'insert',
      payload: newDoc as unknown as Record<string, unknown>,
      tempId,
      createdAt: new Date().toISOString()
    });
  }

  const nextData: TripData = {
    ...currentData,
    docs: [
      ...currentData.docs,
      {
        ...newDoc,
        responsible_ids: input.responsible_ids,
        remind_date: cleanRemindDate,
        remind_time: cleanRemindTime,
        id: tempId
      }
    ]
  };
  await saveCachedTrip(nextData);
  return { nextData, queued: useRemote, error: null };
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

export async function saveFlight(
  input: NewFlightInput,
  editingId: number | null,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (editingId !== null) {
    if (useRemote && supabase && navigator.onLine && editingId > 0) {
      const { data, error } = await supabase.from('flights').update(input).eq('id', editingId).select('*').single();
      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          flights: currentData.flights.map((f) => (f.id === editingId ? (data as Flight) : f)),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }
      if (error && isPermanentDbError(error)) {
        return { nextData: currentData, queued: false, error: `Could not update flight: ${error.message}` };
      }
    }
    let queued = false;
    if (useRemote && supabase) {
      if (editingId > 0) {
        await enqueueMutation({
          id: makeId(),
          table: 'flights',
          action: 'update',
          rowId: editingId,
          payload: input as unknown as Record<string, unknown>,
          createdAt: new Date().toISOString()
        });
        queued = true;
      } else {
        await updateQueuedInsertPayload('flights', editingId, input as unknown as Record<string, unknown>);
      }
    }
    const nextData: TripData = {
      ...currentData,
      flights: currentData.flights.map((f) => (f.id === editingId ? { ...f, ...input } : f))
    };
    await saveCachedTrip(nextData);
    return { nextData, queued, error: null };
  }

  const tempId = makeTempId();
  if (useRemote && supabase && navigator.onLine) {
    const { data, error } = await supabase.from('flights').insert(input).select('*').single();
    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        flights: [...currentData.flights, data as Flight],
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not save flight: ${error.message}` };
    }
  }
  if (useRemote && supabase) {
    await enqueueMutation({
      id: makeId(),
      table: 'flights',
      action: 'insert',
      payload: input as unknown as Record<string, unknown>,
      tempId,
      createdAt: new Date().toISOString()
    });
  }
  const nextData: TripData = {
    ...currentData,
    flights: [...currentData.flights, { ...input, id: tempId }]
  };
  await saveCachedTrip(nextData);
  return { nextData, queued: useRemote, error: null };
}

export async function deleteFlight(
  rowId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (useRemote && supabase && navigator.onLine && rowId > 0) {
    const { error } = await supabase.from('flights').delete().eq('id', rowId);
    if (!error) {
      const nextData: TripData = {
        ...currentData,
        flights: currentData.flights.filter((f) => f.id !== rowId),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (isPermanentDbError(error)) {
      return { nextData: currentData, queued: false, error: `Could not delete flight: ${error.message}` };
    }
  }

  let queued = false;
  if (useRemote && supabase) {
    if (rowId > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'flights',
        action: 'delete',
        rowId,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await removeQueuedInsert('flights', rowId);
    }
  }

  const nextData: TripData = {
    ...currentData,
    flights: currentData.flights.filter((f) => f.id !== rowId)
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}

export async function addCity(
  input: NewCityInput,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; newCity: City | null; error: string | null }> {
  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return { nextData: currentData, newCity: null, error: 'Connect to Wi-Fi to add a new city.' };
    }
    const { data, error } = await supabase.from('cities').insert(input).select('*').single();
    if (error || !data) {
      const msg = error?.message ?? 'Failed to add city.';
      return {
        nextData: currentData,
        newCity: null,
        error: msg.includes('scope') || msg.includes('traveler_ids')
          ? dbUpdateRequiredMessage('save city traveler scope', '006_city_scope')
          : msg
      };
    }
    const created = data as City;
    const nextCities = [...currentData.cities, created].sort(
      (a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order
    );
    const nextData: TripData = {
      ...currentData,
      cities: nextCities,
      lastSyncedAt: new Date().toISOString()
    };
    await saveCachedTrip(nextData);
    return { nextData, newCity: created, error: null };
  }

  const created: City = { ...input, id: makeTempId() };
  const nextCities = [...currentData.cities, created].sort(
    (a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order
  );
  const nextData: TripData = { ...currentData, cities: nextCities };
  await saveCachedTrip(nextData);
  return { nextData, newCity: created, error: null };
}

export async function updateCity(
  cityId: number,
  patch: Partial<NewCityInput>,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; updatedCity: City | null; error: string | null }> {
  if (useRemote && supabase && cityId > 0) {
    if (!navigator.onLine) {
      return { nextData: currentData, updatedCity: null, error: 'Connect to Wi-Fi to edit a city.' };
    }
    const { data, error } = await supabase
      .from('cities')
      .update(patch)
      .eq('id', cityId)
      .select('*')
      .single();
    if (error || !data) {
      const msg = error?.message ?? 'Failed to update city.';
      return {
        nextData: currentData,
        updatedCity: null,
        error: msg.includes('scope') || msg.includes('traveler_ids')
          ? dbUpdateRequiredMessage('update city traveler scope', '006_city_scope')
          : msg
      };
    }
    const updated = data as City;
    const nextCities = currentData.cities
      .map((c) => (c.id === cityId ? updated : c))
      .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order);
    const nextData: TripData = {
      ...currentData,
      cities: nextCities,
      lastSyncedAt: new Date().toISOString()
    };
    await saveCachedTrip(nextData);
    return { nextData, updatedCity: updated, error: null };
  }

  const existing = currentData.cities.find((c) => c.id === cityId);
  if (!existing) {
    return { nextData: currentData, updatedCity: null, error: 'City not found.' };
  }
  const updated: City = { ...existing, ...patch };
  const nextCities = currentData.cities
    .map((c) => (c.id === cityId ? updated : c))
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.sort_order - b.sort_order);
  const nextData: TripData = { ...currentData, cities: nextCities };
  await saveCachedTrip(nextData);
  return { nextData, updatedCity: updated, error: null };
}

export async function deleteCity(
  cityId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  if (currentData.cities.length <= 1) {
    return { nextData: currentData, error: 'You must keep at least one city in the trip.' };
  }

  if (useRemote && supabase && cityId > 0) {
    if (!navigator.onLine) {
      return { nextData: currentData, error: 'Connect to Wi-Fi to remove a city.' };
    }
    const { data, error } = await supabase.from('cities').delete().eq('id', cityId).select('id');
    if (error) {
      return { nextData: currentData, error: error.message };
    }
    if (!data || data.length === 0) {
      return {
        nextData: currentData,
        error: 'You do not have permission to remove this city.'
      };
    }
  }

  const nextData: TripData = {
    ...currentData,
    cities: currentData.cities.filter((c) => c.id !== cityId),
    stays: currentData.stays.filter((s) => s.city_id !== cityId),
    itineraryItems: currentData.itineraryItems.filter((it) => it.city_id !== cityId),
    docs: currentData.docs.map((d) => (d.city_id === cityId ? { ...d, city_id: null } : d)),
    checkIns: (currentData.checkIns ?? []).map((ci) =>
      ci.city_id === cityId ? { ...ci, city_id: null } : ci
    ),
    lastSyncedAt: useRemote ? new Date().toISOString() : currentData.lastSyncedAt
  };
  await saveCachedTrip(nextData);
  return { nextData, error: null };
}

export async function upsertCheckIn(
  input: UpsertCheckInInput,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  const now = new Date().toISOString();
  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return { nextData: currentData, error: 'You need internet to share a check-in with the group.' };
    }
    const { data, error } = await supabase
      .from('check_ins')
      .upsert({ ...input, updated_at: now }, { onConflict: 'traveler_id' })
      .select('*')
      .single();
    if (error || !data) {
      const msg = error?.message ?? 'Failed to save check-in.';
      return {
        nextData: currentData,
        error: msg.includes('check_ins')
          ? dbUpdateRequiredMessage('share a check-in', '007_check_ins')
          : msg
      };
    }
    const saved = data as CheckIn;
    const nextCheckIns = [
      saved,
      ...(currentData.checkIns ?? []).filter((c) => c.traveler_id !== saved.traveler_id)
    ];
    const nextData: TripData = { ...currentData, checkIns: nextCheckIns, lastSyncedAt: now };
    await saveCachedTrip(nextData);
    return { nextData, error: null };
  }

  const saved: CheckIn = { ...input, updated_at: now };
  const nextCheckIns = [
    saved,
    ...(currentData.checkIns ?? []).filter((c) => c.traveler_id !== saved.traveler_id)
  ];
  const nextData: TripData = { ...currentData, checkIns: nextCheckIns };
  await saveCachedTrip(nextData);
  return { nextData, error: null };
}

export async function updateCheckInStatus(
  travelerId: number,
  status: CheckInStatus,
  note: string | null,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  const existing = (currentData.checkIns ?? []).find((c) => c.traveler_id === travelerId);
  if (!existing) return { nextData: currentData, error: 'No active check-in found.' };
  return upsertCheckIn(
    {
      traveler_id: existing.traveler_id,
      city_id: existing.city_id,
      place_name: existing.place_name,
      lat: existing.lat,
      lng: existing.lng,
      status,
      note: note !== null ? note : existing.note
    },
    currentData,
    useRemote
  );
}

export async function clearCheckIn(
  travelerId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return { nextData: currentData, error: 'You need internet to clear your check-in.' };
    }
    const { error } = await supabase.from('check_ins').delete().eq('traveler_id', travelerId);
    if (error) {
      return { nextData: currentData, error: error.message };
    }
  }
  const nextData: TripData = {
    ...currentData,
    checkIns: (currentData.checkIns ?? []).filter((c) => c.traveler_id !== travelerId)
  };
  await saveCachedTrip(nextData);
  return { nextData, error: null };
}

export async function updateTravelerRole(
  travelerId: number,
  role: TravelerRole,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return { nextData: currentData, error: 'You need internet to change roles.' };
    }
    const { data, error } = await supabase
      .from('travelers')
      .update({ role })
      .eq('id', travelerId)
      .select('*')
      .single();
    if (error || !data) {
      return { nextData: currentData, error: error?.message ?? 'Failed to update role.' };
    }
    const nextData: TripData = {
      ...currentData,
      travelers: currentData.travelers.map((t) => (t.id === travelerId ? (data as Traveler) : t)),
      lastSyncedAt: new Date().toISOString()
    };
    await saveCachedTrip(nextData);
    return { nextData, error: null };
  }

  const nextData: TripData = {
    ...currentData,
    travelers: currentData.travelers.map((t) => (t.id === travelerId ? { ...t, role } : t))
  };
  await saveCachedTrip(nextData);
  return { nextData, error: null };
}

export async function saveTravelDay(
  input: NewTravelDayInput,
  editingId: number | null,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; savedDay: TravelDay | null; error: string | null }> {
  const existingDays = currentData.travelDays ?? [];
  const now = new Date().toISOString();

  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return { nextData: currentData, savedDay: null, error: 'Connect to Wi-Fi to save a custom travel day.' };
    }
    const runWrite = (payload: Record<string, unknown>) =>
      editingId !== null && editingId > 0
        ? supabase!.from('travel_days').update(payload).eq('id', editingId).select('*').single()
        : supabase!.from('travel_days').insert(payload).select('*').single();

    let { data, error } = await runWrite(input as unknown as Record<string, unknown>);

    if (error && isMissingTravelDayOrderColumnError(error)) {
      const hasCustomTiming = Boolean(input.time_label?.trim()) || (input.sort_order ?? 0) !== 0;
      if (hasCustomTiming) {
        return {
          nextData: currentData,
          savedDay: null,
          error: dbUpdateRequiredMessage('save a time or custom order on travel day cards', '015_travel_days_ordering')
        };
      }
      const { time_label: _t, sort_order: _s, ...legacyInput } = input;
      const retry = await runWrite(legacyInput as unknown as Record<string, unknown>);
      data = retry.data;
      error = retry.error;
    }

    if (error || !data) {
      const msg = error?.message ?? 'Failed to save travel day.';
      if (error?.code === '23505' || msg.includes('day_date')) {
        return {
          nextData: currentData,
          savedDay: null,
          error: 'A custom travel day card already exists for that date.'
        };
      }
      if (input.icon === 'train' && (error?.code === '23514' || msg.includes('travel_days_icon_check'))) {
        return {
          nextData: currentData,
          savedDay: null,
          error: dbUpdateRequiredMessage('save the Train icon', '014_train_transit_mode')
        };
      }
      if (
        error?.code === '42P01' ||
        error?.code === 'PGRST205' ||
        (msg.includes('travel_days') &&
          (msg.includes('does not exist') || msg.includes('Could not find the table') || msg.includes('schema cache')))
      ) {
        return {
          nextData: currentData,
          savedDay: null,
          error: dbUpdateRequiredMessage('save custom travel days', '012_travel_days')
        };
      }
      return { nextData: currentData, savedDay: null, error: msg };
    }

    const saved = data as TravelDay;
    const nextTravelDays = [
      ...existingDays.filter((d) => d.id !== saved.id && d.id !== editingId),
      saved
    ].sort((a, b) => a.day_date.localeCompare(b.day_date));

    const nextData: TripData = {
      ...currentData,
      travelDays: nextTravelDays,
      lastSyncedAt: now
    };
    await saveCachedTrip(nextData);
    return { nextData, savedDay: saved, error: null };
  }

  const duplicate = existingDays.find(
    (d) => d.day_date === input.day_date && d.id !== editingId
  );
  if (duplicate) {
    return {
      nextData: currentData,
      savedDay: null,
      error: 'A custom travel day card already exists for that date.'
    };
  }

  const saved: TravelDay = {
    ...input,
    id: editingId ?? makeTempId(),
    updated_at: now
  };
  const nextTravelDays = [
    ...existingDays.filter((d) => d.id !== editingId),
    saved
  ].sort((a, b) => a.day_date.localeCompare(b.day_date));

  const nextData: TripData = {
    ...currentData,
    travelDays: nextTravelDays
  };
  await saveCachedTrip(nextData);
  return { nextData, savedDay: saved, error: null };
}

export async function deleteTravelDay(
  rowId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  if (useRemote && supabase && rowId > 0) {
    if (!navigator.onLine) {
      return { nextData: currentData, error: 'Connect to Wi-Fi to remove a custom travel day.' };
    }
    const { error } = await supabase.from('travel_days').delete().eq('id', rowId);
    if (error) {
      return { nextData: currentData, error: error.message };
    }
  }

  const nextData: TripData = {
    ...currentData,
    travelDays: (currentData.travelDays ?? []).filter((d) => d.id !== rowId),
    lastSyncedAt: useRemote ? new Date().toISOString() : currentData.lastSyncedAt
  };
  await saveCachedTrip(nextData);
  return { nextData, error: null };
}
