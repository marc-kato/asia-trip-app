import { openDB, type IDBPDatabase } from 'idb';
import type { TripData } from '../data/fallbackSeed';

export type PendingMutation =
  | { id: string; table: 'itinerary_items'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'itinerary_items'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'itinerary_items'; action: 'delete'; rowId: number; createdAt: string }
  | { id: string; table: 'stays'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'stays'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'flights'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'flights'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'insert'; payload: Record<string, unknown>; tempId: number; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'update'; rowId: number; payload: Record<string, unknown>; createdAt: string }
  | { id: string; table: 'docs_and_lists'; action: 'delete'; rowId: number; createdAt: string }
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
