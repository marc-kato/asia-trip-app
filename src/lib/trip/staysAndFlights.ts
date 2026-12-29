import type { TripData } from '../../data/fallbackSeed';
import type { Flight, Stay, TransportBooking } from '../../data/types';
import {
  enqueueMutation,
  removeQueuedInsert,
  saveCachedTrip,
  updateQueuedInsertPayload
} from '../offlineStore';
import { supabase } from '../supabase';
import {
  dbUpdateRequiredMessage,
  isMissingFlightLegsColumnError,
  isMissingTransportBookingsTableError,
  isPermanentDbError,
  makeId,
  makeTempId,
  type NewFlightInput,
  type NewStayInput,
  type NewTransportBookingInput
} from './shared';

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

function stripFlightLegs(input: NewFlightInput): Omit<NewFlightInput, 'legs'> {
  const copy = { ...input };
  delete copy.legs;
  return copy;
}

export async function saveFlight(
  input: NewFlightInput,
  editingId: number | null,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  if (editingId !== null) {
    if (useRemote && supabase && navigator.onLine && editingId > 0) {
      let { data, error } = await supabase.from('flights').update(input).eq('id', editingId).select('*').single();
      if (error && isMissingFlightLegsColumnError(error)) {
        const fallback = await supabase
          .from('flights')
          .update(stripFlightLegs(input))
          .eq('id', editingId)
          .select('*')
          .single();
        data = fallback.data;
        error = fallback.error;
      }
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
    let { data, error } = await supabase.from('flights').insert(input).select('*').single();
    if (error && isMissingFlightLegsColumnError(error)) {
      const fallback = await supabase.from('flights').insert(stripFlightLegs(input)).select('*').single();
      data = fallback.data;
      error = fallback.error;
    }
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

export async function saveTransportBooking(
  input: NewTransportBookingInput,
  editingId: number | null,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  const existing = currentData.transportBookings ?? [];

  if (editingId !== null) {
    if (useRemote && supabase && navigator.onLine && editingId > 0) {
      const { data, error } = await supabase
        .from('transport_bookings')
        .update(input)
        .eq('id', editingId)
        .select('*')
        .single();
      if (!error && data) {
        const nextData: TripData = {
          ...currentData,
          transportBookings: existing.map((tb) =>
            tb.id === editingId ? (data as TransportBooking) : tb
          ),
          lastSyncedAt: new Date().toISOString()
        };
        await saveCachedTrip(nextData);
        return { nextData, queued: false, error: null };
      }
      if (error && isMissingTransportBookingsTableError(error)) {
        return {
          nextData: currentData,
          queued: false,
          error: dbUpdateRequiredMessage('save transport bookings', '023_transport_bookings')
        };
      }
      if (error && isPermanentDbError(error)) {
        return {
          nextData: currentData,
          queued: false,
          error: `Could not update transport booking: ${error.message}`
        };
      }
    }

    let queued = false;
    if (useRemote && supabase) {
      if (editingId > 0) {
        await enqueueMutation({
          id: makeId(),
          table: 'transport_bookings',
          action: 'update',
          rowId: editingId,
          payload: input as unknown as Record<string, unknown>,
          createdAt: new Date().toISOString()
        });
        queued = true;
      } else {
        await updateQueuedInsertPayload(
          'transport_bookings',
          editingId,
          input as unknown as Record<string, unknown>
        );
      }
    }

    const nextData: TripData = {
      ...currentData,
      transportBookings: existing.map((tb) => (tb.id === editingId ? { ...tb, ...input } : tb))
    };
    await saveCachedTrip(nextData);
    return { nextData, queued, error: null };
  }

  const tempId = makeTempId();
  if (useRemote && supabase && navigator.onLine) {
    const { data, error } = await supabase
      .from('transport_bookings')
      .insert(input)
      .select('*')
      .single();
    if (!error && data) {
      const nextData: TripData = {
        ...currentData,
        transportBookings: [...existing, data as TransportBooking],
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (error && isMissingTransportBookingsTableError(error)) {
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('save transport bookings', '023_transport_bookings')
      };
    }
    if (error && isPermanentDbError(error)) {
      return {
        nextData: currentData,
        queued: false,
        error: `Could not save transport booking: ${error.message}`
      };
    }
  }

  if (useRemote && supabase) {
    await enqueueMutation({
      id: makeId(),
      table: 'transport_bookings',
      action: 'insert',
      payload: input as unknown as Record<string, unknown>,
      tempId,
      createdAt: new Date().toISOString()
    });
  }

  const nextData: TripData = {
    ...currentData,
    transportBookings: [...existing, { ...input, id: tempId }]
  };
  await saveCachedTrip(nextData);
  return { nextData, queued: useRemote, error: null };
}

export async function deleteTransportBooking(
  rowId: number,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; queued: boolean; error?: string | null }> {
  const existing = currentData.transportBookings ?? [];

  if (useRemote && supabase && navigator.onLine && rowId > 0) {
    const { error } = await supabase.from('transport_bookings').delete().eq('id', rowId);
    if (!error) {
      const nextData: TripData = {
        ...currentData,
        transportBookings: existing.filter((tb) => tb.id !== rowId),
        lastSyncedAt: new Date().toISOString()
      };
      await saveCachedTrip(nextData);
      return { nextData, queued: false, error: null };
    }
    if (isMissingTransportBookingsTableError(error)) {
      return {
        nextData: currentData,
        queued: false,
        error: dbUpdateRequiredMessage('delete transport bookings', '023_transport_bookings')
      };
    }
    if (isPermanentDbError(error)) {
      return {
        nextData: currentData,
        queued: false,
        error: `Could not delete transport booking: ${error.message}`
      };
    }
  }

  let queued = false;
  if (useRemote && supabase) {
    if (rowId > 0) {
      await enqueueMutation({
        id: makeId(),
        table: 'transport_bookings',
        action: 'delete',
        rowId,
        createdAt: new Date().toISOString()
      });
      queued = true;
    } else {
      await removeQueuedInsert('transport_bookings', rowId);
    }
  }

  const nextData: TripData = {
    ...currentData,
    transportBookings: existing.filter((tb) => tb.id !== rowId)
  };
  await saveCachedTrip(nextData);
  return { nextData, queued, error: null };
}
