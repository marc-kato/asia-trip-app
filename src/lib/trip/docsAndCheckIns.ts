import type { TripData } from '../../data/fallbackSeed';
import type { CheckIn, DocItem, Traveler, TravelerRole } from '../../data/types';
import {
  enqueueMutation,
  removeQueuedInsert,
  saveCachedTrip,
  updateQueuedInsertPayload
} from '../offlineStore';
import { supabase } from '../supabase';
import { formatAddTravelerDbError, validateNewTravelerInput } from '../travelerAdmin';
import {
  dbUpdateRequiredMessage,
  isMissingCheckInArrivingAtColumnError,
  isMissingCheckInExpiresAtColumnError,
  isMissingRpcError,
  isPermanentDbError,
  makeId,
  makeTempId,
  type NewDocInput,
  type NewTravelerInput,
  type UpsertCheckInInput
} from './shared';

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

export async function upsertCheckIn(
  input: UpsertCheckInInput,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; error: string | null }> {
  const now = new Date().toISOString();
  const normalizedInput: UpsertCheckInInput = {
    ...input,
    status: input.status ?? 'here',
    arriving_at: input.arriving_at ?? null,
    expires_at: input.expires_at ?? null
  };

  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return { nextData: currentData, error: 'You need internet to share a check-in with the group.' };
    }

    const payload: Record<string, unknown> = {
      ...normalizedInput,
      updated_at: now
    };
    let res = await supabase
      .from('check_ins')
      .upsert(payload, { onConflict: 'traveler_id' })
      .select('*')
      .single();

    // Retry cleanly if optional timestamp columns haven't been migrated yet
    for (let attempt = 0; attempt < 2 && res.error; attempt++) {
      if (isMissingCheckInExpiresAtColumnError(res.error)) {
        if (normalizedInput.expires_at) {
          return {
            nextData: currentData,
            error: dbUpdateRequiredMessage('set a custom check-in end time', '026_checkin_expires_at')
          };
        }
        delete payload.expires_at;
        res = await supabase
          .from('check_ins')
          .upsert(payload, { onConflict: 'traveler_id' })
          .select('*')
          .single();
      } else if (isMissingCheckInArrivingAtColumnError(res.error)) {
        if (normalizedInput.arriving_at) {
          return {
            nextData: currentData,
            error: dbUpdateRequiredMessage('share an On the way ETA', '025_checkin_arriving_at')
          };
        }
        delete payload.arriving_at;
        res = await supabase
          .from('check_ins')
          .upsert(payload, { onConflict: 'traveler_id' })
          .select('*')
          .single();
      } else {
        break;
      }
    }

    if (res.error || !res.data) {
      const msg = res.error?.message ?? 'Failed to save check-in.';
      return {
        nextData: currentData,
        error: msg.includes('check_ins')
          ? dbUpdateRequiredMessage('share a check-in', '007_check_ins')
          : msg
      };
    }
    const saved = res.data as CheckIn;
    const nextCheckIns = [
      saved,
      ...(currentData.checkIns ?? []).filter((c) => c.traveler_id !== saved.traveler_id)
    ];
    const nextData: TripData = { ...currentData, checkIns: nextCheckIns, lastSyncedAt: now };
    await saveCachedTrip(nextData);
    return { nextData, error: null };
  }

  const saved: CheckIn = { ...normalizedInput, updated_at: now };
  const nextCheckIns = [
    saved,
    ...(currentData.checkIns ?? []).filter((c) => c.traveler_id !== saved.traveler_id)
  ];
  const nextData: TripData = { ...currentData, checkIns: nextCheckIns };
  await saveCachedTrip(nextData);
  return { nextData, error: null };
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

export async function addTraveler(
  input: NewTravelerInput,
  currentData: TripData,
  useRemote: boolean
): Promise<{ nextData: TripData; traveler: Traveler | null; error: string | null }> {
  const validated = validateNewTravelerInput(input, currentData.travelers);
  if (!validated.ok) {
    return { nextData: currentData, traveler: null, error: validated.error };
  }

  const clean = validated.value;

  if (useRemote && supabase) {
    if (!navigator.onLine) {
      return {
        nextData: currentData,
        traveler: null,
        error: 'You need internet to add a traveler.'
      };
    }

    const { data, error } = await supabase
      .from('travelers')
      .insert({
        display_name: clean.display_name,
        initials: clean.initials,
        color: clean.color,
        role: clean.role,
        email: clean.email
      })
      .select('*')
      .single();

    if (error || !data) {
      return {
        nextData: currentData,
        traveler: null,
        error: formatAddTravelerDbError(error)
      };
    }

    const created = data as Traveler;
    const nextData: TripData = {
      ...currentData,
      travelers: [...currentData.travelers, created],
      lastSyncedAt: new Date().toISOString()
    };
    await saveCachedTrip(nextData);
    return { nextData, traveler: created, error: null };
  }

  const created: Traveler = {
    ...clean,
    id: makeTempId(),
    auth_user_id: null
  };
  const nextData: TripData = {
    ...currentData,
    travelers: [...currentData.travelers, created]
  };
  await saveCachedTrip(nextData);
  return { nextData, traveler: created, error: null };
}
