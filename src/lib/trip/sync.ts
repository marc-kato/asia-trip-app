import { createFallbackTripData, type TripData } from '../../data/fallbackSeed';
import type { ItineraryItem } from '../../data/types';
import { applyLocationVote, getItemLocations } from '../itineraryLocations';
import {
  loadCachedTrip,
  loadPendingMutations,
  removeMutation,
  saveCachedTrip
} from '../offlineStore';
import { supabase } from '../supabase';
import {
  isMissingFlightLegsColumnError,
  isMissingLocationsColumnError,
  isMissingRpcError,
  isPermanentDbError,
  needsLocationsColumn,
  type NewItineraryInput
} from './shared';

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
        const insertPayload =
          m.table === 'itinerary_items' && m.payload.status === 'tentative'
            ? { ...m.payload, status: 'idea' }
            : m.payload;
        let res = await supabase.from(m.table).insert(insertPayload);
        if (
          res.error &&
          m.table === 'itinerary_items' &&
          isMissingLocationsColumnError(res.error) &&
          !needsLocationsColumn(insertPayload.locations as NewItineraryInput['locations'])
        ) {
          const legacyPayload = { ...insertPayload };
          delete legacyPayload.locations;
          res = await supabase.from(m.table).insert(legacyPayload);
        } else if (res.error && m.table === 'flights' && isMissingFlightLegsColumnError(res.error)) {
          const legacyPayload = { ...insertPayload };
          delete legacyPayload.legs;
          res = await supabase.from(m.table).insert(legacyPayload);
        }
        err = res.error;
      } else if (m.action === 'update') {
        const updatePayload =
          m.table === 'itinerary_items' && m.payload.status === 'tentative'
            ? { ...m.payload, status: 'idea' }
            : m.payload;
        let res = await supabase.from(m.table).update(updatePayload).eq('id', m.rowId);
        if (
          res.error &&
          m.table === 'itinerary_items' &&
          isMissingLocationsColumnError(res.error) &&
          !needsLocationsColumn(updatePayload.locations as NewItineraryInput['locations'])
        ) {
          const legacyPayload = { ...updatePayload };
          delete legacyPayload.locations;
          res = await supabase.from(m.table).update(legacyPayload).eq('id', m.rowId);
        } else if (res.error && m.table === 'flights' && isMissingFlightLegsColumnError(res.error)) {
          const legacyPayload = { ...updatePayload };
          delete legacyPayload.legs;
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
      } else if (m.action === 'rpc_vote_location') {
        const rpcRes = await supabase.rpc('vote_itinerary_location', {
          p_item_id: m.rowId,
          p_location_index: m.locationIndex,
          p_vote: m.vote
        });
        if (rpcRes.error && isMissingRpcError(rpcRes.error)) {
          const { data: latest } = await supabase
            .from('itinerary_items')
            .select('locations, location_name, lat, lng')
            .eq('id', m.rowId)
            .single();
          const baseLocs = latest
            ? getItemLocations(latest as Pick<ItineraryItem, 'location_name' | 'lat' | 'lng' | 'locations'>)
            : [];
          const nextLocs = applyLocationVote(baseLocs, m.locationIndex, m.travelerId, m.vote);
          const upd = await supabase
            .from('itinerary_items')
            .update({ locations: nextLocs })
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
      const [
        travelersRes,
        citiesRes,
        staysRes,
        itemsRes,
        flightsRes,
        docsRes,
        travelDaysRes,
        transportRes
      ] = await Promise.all([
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
        supabase.from('travel_days').select('*').order('day_date'),
        supabase.from('transport_bookings').select('*').order('start_date').order('sort_order').order('id')
      ]);

      const firstError =
        travelersRes.error ||
        citiesRes.error ||
        staysRes.error ||
        itemsRes.error ||
        flightsRes.error ||
        docsRes.error;

      if (!firstError) {
        const normalizeItems = (rows: TripData['itineraryItems']): TripData['itineraryItems'] =>
          rows.map((it) => ({
            ...it,
            status: it.status === 'confirmed' ? 'confirmed' : 'idea'
          }));
        const data: TripData = {
          travelers: travelersRes.data ?? [],
          cities: citiesRes.data ?? [],
          stays: staysRes.data ?? [],
          itineraryItems: normalizeItems(itemsRes.data ?? []),
          flights: flightsRes.data ?? [],
          // Gracefully default to [] if optional migrations haven't been run yet
          transportBookings: transportRes.error ? [] : (transportRes.data ?? []),
          docs: docsRes.data ?? [],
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
      data: {
        ...cached,
        itineraryItems: (cached.itineraryItems ?? []).map((it) => ({
          ...it,
          status: it.status === 'confirmed' ? 'confirmed' : 'idea'
        })),
        transportBookings: cached.transportBookings ?? [],
        travelDays: cached.travelDays ?? []
      },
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
