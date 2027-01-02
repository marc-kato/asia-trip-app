import { openDB, type IDBPDatabase } from 'idb';
import type { TripData } from '../data/fallbackSeed';
import type { LocationVote } from '../data/types';
import { requestPersistentStorage } from './mapCache';

export type PendingMutation =
  | { id: string; seq?: number; table: 'itinerary_items'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; seq?: number; table: 'itinerary_items'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; seq?: number; table: 'itinerary_items'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; seq?: number; table: 'itinerary_items'; action: 'rpc_toggle_rsvp'; rowId: number; travelerId: number; createdAt: string }
  | { id: string; seq?: number; table: 'itinerary_items'; action: 'rpc_vote_location'; rowId: number; locationIndex: number; travelerId: number; vote: LocationVote; createdAt: string }
  | { id: string; seq?: number; table: 'stays'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; seq?: number; table: 'stays'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; seq?: number; table: 'stays'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; seq?: number; table: 'flights'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; seq?: number; table: 'flights'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; seq?: number; table: 'flights'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; seq?: number; table: 'transport_bookings'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; seq?: number; table: 'transport_bookings'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; seq?: number; table: 'transport_bookings'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; seq?: number; table: 'docs_and_lists'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; seq?: number; table: 'docs_and_lists'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; seq?: number; table: 'docs_and_lists'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; seq?: number; table: 'docs_and_lists'; action: 'rpc_toggle_doc_check'; rowId: number; travelerId: number; isSingleGroupCheck: boolean; createdAt: string }
  | { id: string; seq?: number; table: 'travel_days'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string };

const DB_NAME = 'asia-2027-offline-db';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshot';
const QUEUE_STORE = 'queue';
const TRIP_KEY = 'trip';
const OWNER_KEY = 'owner';

let dbPromise: Promise<IDBPDatabase> | null = null;
let queueLock: Promise<void> = Promise.resolve();
let nextSeq = 0;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
          db.createObjectStore(SNAPSHOT_STORE);
        }
        if (!db.objectStoreNames.contains(QUEUE_STORE)) {
          db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
        }
      }
    });
  }
  return dbPromise;
}

/**
 * Serializes queue read-modify-write operations so concurrent edits and flushes never race.
 */
function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = queueLock.then(fn, fn);
  queueLock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function getOfflineOwner(): Promise<string | null> {
  try {
    const db = await getDb();
    const owner = await db.get(SNAPSHOT_STORE, OWNER_KEY);
    return typeof owner === 'string' && owner.trim().length > 0 ? owner : null;
  } catch {
    return null;
  }
}

/**
 * Associates the offline cache/queue with the signed-in auth user ID.
 * If a different user's cached data is present on this device, clears it first.
 * Returns true if another user's stale offline data was cleared.
 */
export function setOfflineOwner(userId: string | null): Promise<boolean> {
  return withQueueLock(async () => {
    try {
      const db = await getDb();
      const existing = await db.get(SNAPSHOT_STORE, OWNER_KEY);
      const existingOwner = typeof existing === 'string' && existing.trim().length > 0 ? existing : null;

      if (!userId) {
        await Promise.all([db.clear(SNAPSHOT_STORE), db.clear(QUEUE_STORE)]);
        nextSeq = 0;
        return existingOwner !== null;
      }

      if (existingOwner && existingOwner !== userId) {
        await Promise.all([db.clear(SNAPSHOT_STORE), db.clear(QUEUE_STORE)]);
        nextSeq = 0;
        await db.put(SNAPSHOT_STORE, userId, OWNER_KEY);
        return true;
      }

      if (existingOwner !== userId) {
        await db.put(SNAPSHOT_STORE, userId, OWNER_KEY);
      }
      return false;
    } catch {
      return false;
    }
  });
}

export async function loadCachedTrip(expectedOwnerUserId?: string | null): Promise<TripData | null> {
  try {
    const db = await getDb();
    if (expectedOwnerUserId) {
      const owner = await db.get(SNAPSHOT_STORE, OWNER_KEY);
      if (typeof owner === 'string' && owner.length > 0 && owner !== expectedOwnerUserId) {
        return null;
      }
    }
    return (await db.get(SNAPSHOT_STORE, TRIP_KEY)) ?? null;
  } catch {
    return null;
  }
}

export async function saveCachedTrip(data: TripData, ownerUserId?: string | null): Promise<void> {
  try {
    const db = await getDb();
    if (ownerUserId) {
      await db.put(SNAPSHOT_STORE, ownerUserId, OWNER_KEY);
    }
    await db.put(SNAPSHOT_STORE, data, TRIP_KEY);
    void requestPersistentStorage();
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export async function loadPendingMutations(): Promise<PendingMutation[]> {
  try {
    const db = await getDb();
    const all = (await db.getAll(QUEUE_STORE)) as PendingMutation[];
    return all.sort((a, b) => {
      const tsCmp = a.createdAt.localeCompare(b.createdAt);
      if (tsCmp !== 0) return tsCmp;
      const seqCmp = (a.seq ?? 0) - (b.seq ?? 0);
      if (seqCmp !== 0) return seqCmp;
      return a.id.localeCompare(b.id);
    });
  } catch {
    return [];
  }
}

export function enqueueMutation(mutation: PendingMutation): Promise<void> {
  return withQueueLock(async () => {
    const db = await getDb();
    let seq = mutation.seq;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) {
      if (nextSeq === 0) {
        const existing = (await db.getAll(QUEUE_STORE)) as PendingMutation[];
        let maxSeq = 0;
        for (const m of existing) {
          if (typeof m.seq === 'number' && m.seq > maxSeq) maxSeq = m.seq;
        }
        nextSeq = maxSeq;
      }
      nextSeq += 1;
      seq = nextSeq;
    } else if (seq > nextSeq) {
      nextSeq = seq;
    }
    await db.put(QUEUE_STORE, { ...mutation, seq });
  });
}

export function removeMutation(id: string): Promise<void> {
  return withQueueLock(async () => {
    const db = await getDb();
    await db.delete(QUEUE_STORE, id);
  });
}

/**
 * Merges a patch into an already-queued offline insert (for items edited before syncing).
 */
export function updateQueuedInsertPayload(
  table: PendingMutation['table'],
  tempId: number,
  patch: Record<string, unknown>
): Promise<boolean> {
  return withQueueLock(async () => {
    try {
      const db = await getDb();
      const all = (await db.getAll(QUEUE_STORE)) as PendingMutation[];
      const match = all.find(
        (m) => m.table === table && m.action === 'insert' && m.tempId === tempId
      );
      if (!match || match.action !== 'insert') return false;
      await db.put(QUEUE_STORE, {
        ...match,
        payload: { ...match.payload, ...patch }
      });
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Removes a queued offline insert (for offline-created items deleted before syncing).
 */
export function removeQueuedInsert(
  table: PendingMutation['table'],
  tempId: number
): Promise<boolean> {
  return withQueueLock(async () => {
    try {
      const db = await getDb();
      const all = (await db.getAll(QUEUE_STORE)) as PendingMutation[];
      const match = all.find(
        (m) => m.table === table && m.action === 'insert' && m.tempId === tempId
      );
      if (!match) return false;
      await db.delete(QUEUE_STORE, match.id);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * Clears all cached trip data and queued mutations (used on sign-out or cache reset).
 */
export function clearOfflineData(): Promise<void> {
  return withQueueLock(async () => {
    try {
      const db = await getDb();
      await Promise.all([db.clear(SNAPSHOT_STORE), db.clear(QUEUE_STORE)]);
      nextSeq = 0;
    } catch {
      // Ignore storage errors
    }
  });
}
