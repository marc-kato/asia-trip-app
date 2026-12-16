export type SavedMapOrigin =
  | { type: 'auto' }
  | { type: 'pin'; pinKey: string }
  | { type: 'custom'; name: string; lat: number; lng: number };

const STORAGE_KEY = 'asia-2027-map-origins-v1';

function makeEntryKey(travelerId: number, cityId: number): string {
  return `${travelerId}:${cityId}`;
}

function isFiniteCoord(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidOrigin(raw: unknown): raw is SavedMapOrigin {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Record<string, unknown>;
  if (candidate.type === 'auto') return true;
  if (candidate.type === 'pin') {
    return typeof candidate.pinKey === 'string' && candidate.pinKey.trim().length > 0;
  }
  if (candidate.type === 'custom') {
    return (
      typeof candidate.name === 'string' &&
      candidate.name.trim().length > 0 &&
      isFiniteCoord(candidate.lat) &&
      isFiniteCoord(candidate.lng) &&
      candidate.lat >= -90 &&
      candidate.lat <= 90 &&
      candidate.lng >= -180 &&
      candidate.lng <= 180
    );
  }
  return false;
}

function readAll(): Record<string, SavedMapOrigin> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, SavedMapOrigin> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidOrigin(val)) {
        result[key] = val;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, SavedMapOrigin>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function loadSavedMapOrigin(travelerId: number, cityId: number): SavedMapOrigin {
  const all = readAll();
  return all[makeEntryKey(travelerId, cityId)] ?? { type: 'auto' };
}

export function saveMapOrigin(travelerId: number, cityId: number, origin: SavedMapOrigin): void {
  const all = readAll();
  const key = makeEntryKey(travelerId, cityId);
  if (origin.type === 'auto') {
    delete all[key];
  } else {
    all[key] = origin;
  }
  writeAll(all);
}
