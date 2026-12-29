import type { TripData } from '../../data/fallbackSeed';
import type { City, TravelDay } from '../../data/types';
import { saveCachedTrip } from '../offlineStore';
import { supabase } from '../supabase';
import {
  dbUpdateRequiredMessage,
  isMissingTravelDayOrderColumnError,
  makeTempId,
  type NewCityInput,
  type NewTravelDayInput
} from './shared';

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
        error:
          msg.includes('scope') || msg.includes('traveler_ids')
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
        error:
          msg.includes('scope') || msg.includes('traveler_ids')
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
    transportBookings: (currentData.transportBookings ?? []).map((tb) =>
      tb.city_id === cityId ? { ...tb, city_id: null } : tb
    ),
    lastSyncedAt: useRemote ? new Date().toISOString() : currentData.lastSyncedAt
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
      return {
        nextData: currentData,
        savedDay: null,
        error: 'Connect to Wi-Fi to save a custom travel day.'
      };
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
          error: dbUpdateRequiredMessage(
            'save a time or custom order on travel day cards',
            '015_travel_days_ordering'
          )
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
          (msg.includes('does not exist') ||
            msg.includes('Could not find the table') ||
            msg.includes('schema cache')))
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

  const duplicate = existingDays.find((d) => d.day_date === input.day_date && d.id !== editingId);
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
