import { openDB, type IDBPDatabase } from 'idb';
import type { TripData } from '../data/fallbackSeed';

export type PendingMutation =
  | { id: string; table: 'itinerary_items'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'itinerary_items'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'itinerary_items'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; table: 'itinerary_items'; action: 'rpc_toggle_rsvp'; rowId: number; travelerId: number; createdAt: string }
  | { id: string; table: 'stays'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'stays'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'stays'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; table: 'flights'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'flights'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'flights'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'rpc_toggle_doc_check'; rowId: number; travelerId: number; isSingleGroupCheck: boolean; createdAt: string }
  | { id: string; table: 'travel_days'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string };

const DB_NAME = 'asia-2027-offline-db';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshot';
const QUEUE_STORE = 'queue';

let dbPromise: Promise<IDBPDatabase> | null = null;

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

export async function loadCachedTrip(): Promise<TripData | null> {
  try {
    const db = await getDb();
    return (await db.get(SNAPSHOT_STORE, 'trip')) ?? null;
  } catch {
    return null;
  }
}

export async function saveCachedTrip(data: TripData): Promise<void> {
  try {
    const db = await getDb();
    await db.put(SNAPSHOT_STORE, data, 'trip');
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export async function loadPendingMutations(): Promise<PendingMutation[]> {
  try {
    const db = await getDb();
    const all = (await db.getAll(QUEUE_STORE)) as PendingMutation[];
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

export async function enqueueMutation(mutation: PendingMutation): Promise<void> {
  const db = await getDb();
  await db.put(QUEUE_STORE, mutation);
}

export async function removeMutation(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(QUEUE_STORE, id);
}

/**
 * Merges a patch into an already-queued offline insert (for items edited before syncing).
 */
export async function updateQueuedInsertPayload(
  table: PendingMutation['table'],
  tempId: number,
  patch: Record<string, unknown>
): Promise<boolean> {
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
}

/**
 * Removes a queued offline insert (for offline-created items deleted before syncing).
 */
export async function removeQueuedInsert(
  table: PendingMutation['table'],
  tempId: number
): Promise<boolean> {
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
}

/**
 * Clears all cached trip data and queued mutations (used on sign-out or cache reset).
 */
export async function clearOfflineData(): Promise<void> {
  try {
    const db = await getDb();
    await Promise.all([db.clear(SNAPSHOT_STORE), db.clear(QUEUE_STORE)]);
  } catch {
    // Ignore storage errors
  }
}
