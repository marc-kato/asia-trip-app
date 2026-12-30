import type { City } from '../data/types';

const STYLE_CACHE_NAME = 'map-style-cache';
const TILE_CACHE_NAME = 'map-tiles-cache';
const CACHED_CITIES_KEY = 'asia-2027-cached-cities-v1';
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const DEFAULT_MAX_OFFLINE_TILES = 140;

function lngToTileX(lng: number, z: number): number {
  return Math.floor(((lng + 180) / 360) * Math.pow(2, z));
}

function latToTileY(lat: number, z: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z)
  );
}

interface StyleJson {
  sprite?: string;
  glyphs?: string;
  sources?: Record<string, { url?: string; tiles?: string[] }>;
  layers?: Array<{ layout?: { 'text-font'?: unknown } }>;
}

interface TileJson {
  tiles?: string[];
}

export function loadCachedCityIds(): number[] {
  try {
    const raw = localStorage.getItem(CACHED_CITIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

export function markCityCached(cityId: number): number[] {
  const existing = loadCachedCityIds();
  const next = existing.includes(cityId) ? existing : [...existing, cityId];
  try {
    localStorage.setItem(CACHED_CITIES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

let persistentStoragePromise: Promise<boolean> | null = null;

/**
 * Asks the browser to mark origin storage (IndexedDB + Cache Storage) as persistent
 * so mobile browsers (especially iOS Safari) are less likely to evict offline trip
 * snapshots and downloaded map tiles mid-trip.
 */
export function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return Promise.resolve(false);
  }
  if (!persistentStoragePromise) {
    persistentStoragePromise = (async () => {
      try {
        if (typeof navigator.storage.persisted === 'function') {
          const already = await navigator.storage.persisted();
          if (already) return true;
        }
        if (typeof navigator.storage.persist === 'function') {
          return await navigator.storage.persist();
        }
        return false;
      } catch {
        return false;
      }
    })();
  }
  return persistentStoragePromise;
}

export function resetPersistentStorageCacheForTest(): void {
  persistentStoragePromise = null;
}

export async function getOfflineStorageStatus(): Promise<{
  persisted: boolean;
  usedMb: number | null;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.storage) return null;
  try {
    const persisted =
      typeof navigator.storage.persisted === 'function'
        ? await navigator.storage.persisted()
        : false;
    let usedMb: number | null = null;
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && Number.isFinite(est.usage) && est.usage >= 0) {
        usedMb = Math.round((est.usage / (1024 * 1024)) * 10) / 10;
      }
    }
    return { persisted, usedMb };
  } catch {
    return null;
  }
}

function collectFontStacks(styleJson: StyleJson): string[] {
  const stacks = new Set<string>();
  for (const layer of styleJson.layers ?? []) {
    const tf = layer.layout?.['text-font'];
    if (Array.isArray(tf) && typeof tf[0] === 'string' && !tf[0].startsWith('literal')) {
      stacks.add(tf[0]);
    }
  }
  // Fallback standard OpenFreeMap Liberty font stacks
  if (stacks.size === 0) {
    stacks.add('Noto Sans Regular');
    stacks.add('Noto Sans Bold');
  }
  return Array.from(stacks).slice(0, 4);
}

/**
 * Builds an overview-first offline tile URL list capped at `maxTiles`:
 * 1. City-wide overview zooms (z11 & z12) across all pin bounds so zooming out always works.
 * 2. Mid-level zoom (z13) around city center and saved pins.
 * 3. High-detail zoom (z14, 3x3 per pin; MapLibre overzooms smoothly to z15-18) with remaining budget.
 */
export function buildCityTileUrls(
  tileTemplate: string,
  city: Pick<City, 'center_lat' | 'center_lng'>,
  pinCoords: Array<{ lat: number; lng: number }>,
  maxTiles = DEFAULT_MAX_OFFLINE_TILES
): string[] {
  const points = [{ lat: city.center_lat, lng: city.center_lng }, ...pinCoords];
  const tileUrls = new Set<string>();

  const addTile = (z: number, x: number, y: number) => {
    if (tileUrls.size >= maxTiles) return;
    const maxCoord = Math.pow(2, z) - 1;
    if (x < 0 || y < 0 || x > maxCoord || y > maxCoord) return;
    const url = tileTemplate
      .replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y));
    tileUrls.add(url);
  };

  // 1. City-wide overview zooms (11 & 12) covering the full bounding box of all pins
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const pad = 0.02;
  for (const z of [11, 12]) {
    const xMin = lngToTileX(minLng - pad, z);
    const xMax = lngToTileX(maxLng + pad, z);
    const yMin = latToTileY(maxLat + pad, z);
    const yMax = latToTileY(minLat - pad, z);
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        addTile(z, x, y);
      }
    }
  }

  // 2. Mid-level zoom-13 tiles around city center and every saved pin (3x3)
  for (const p of points) {
    if (tileUrls.size >= maxTiles) break;
    const cx = lngToTileX(p.lng, 13);
    const cy = latToTileY(p.lat, 13);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        addTile(13, cx + dx, cy + dy);
      }
    }
  }

  // 3. High-detail zoom-14 tiles around every saved pin (center tile first, then 3x3 ring)
  for (const p of points) {
    if (tileUrls.size >= maxTiles) break;
    addTile(14, lngToTileX(p.lng, 14), latToTileY(p.lat, 14));
  }
  for (const p of points) {
    if (tileUrls.size >= maxTiles) break;
    const cx = lngToTileX(p.lng, 14);
    const cy = latToTileY(p.lat, 14);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        addTile(14, cx + dx, cy + dy);
      }
    }
  }

  return Array.from(tileUrls);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Map caching aborted', 'AbortError');
  }
}

export async function cacheCityMapForOffline(
  city: City,
  pinCoords: Array<{ lat: number; lng: number }>,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<{ cachedCount: number; failedCount: number }> {
  throwIfAborted(signal);
  if (!navigator.onLine) {
    throw new Error('Connect to Wi-Fi first to cache map tiles.');
  }
  if (!('caches' in window)) {
    throw new Error('Offline Cache Storage is not supported in this browser.');
  }

  void requestPersistentStorage();

  const [styleCache, tileCache] = await Promise.all([
    caches.open(STYLE_CACHE_NAME),
    caches.open(TILE_CACHE_NAME)
  ]);
  throwIfAborted(signal);

  // 1. Cache Style JSON & TileJSON in map-style-cache (matching Workbox's StaleWhileRevalidate route),
  //    and collect Sprites, basic English/Latin Font Glyphs, and vector tiles for map-tiles-cache.
  const urlsToCache = new Set<string>();
  let tileTemplate: string | null = null;
  let styleCached = false;

  try {
    const styleRes = await fetch(STYLE_URL, { signal });
    if (styleRes.ok) {
      await styleCache.put(STYLE_URL, styleRes.clone());
      styleCached = true;
      const styleJson = (await styleRes.json()) as StyleJson;

      if (styleJson.sprite) {
        urlsToCache.add(`${styleJson.sprite}.json`);
        urlsToCache.add(`${styleJson.sprite}.png`);
        urlsToCache.add(`${styleJson.sprite}@2x.json`);
        urlsToCache.add(`${styleJson.sprite}@2x.png`);
      }

      // Pre-cache Latin/English glyph ranges (0-255, 256-511) so street labels appear offline
      if (styleJson.glyphs) {
        const stacks = collectFontStacks(styleJson);
        for (const fontStack of stacks) {
          for (const range of ['0-255', '256-511']) {
            const glyphUrl = styleJson.glyphs
              .replace('{fontstack}', encodeURIComponent(fontStack))
              .replace('{range}', range);
            urlsToCache.add(glyphUrl);
          }
        }
      }

      const sources = Object.values(styleJson.sources ?? {});
      for (const src of sources) {
        throwIfAborted(signal);
        if (src.tiles && src.tiles.length > 0) {
          tileTemplate = src.tiles[0];
          break;
        }
        if (src.url) {
          try {
            const tjRes = await fetch(src.url, { signal });
            if (tjRes.ok) {
              await styleCache.put(src.url, tjRes.clone());
              const tj = (await tjRes.json()) as TileJson;
              if (tj.tiles && tj.tiles.length > 0) {
                tileTemplate = tj.tiles[0];
                break;
              }
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            // Ignore tilejson failure
          }
        }
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error('Could not reach map tile server right now.');
  }

  throwIfAborted(signal);
  if (!styleCached) {
    throw new Error('Could not download map style right now.');
  }

  if (tileTemplate) {
    for (const url of buildCityTileUrls(tileTemplate, city, pinCoords, DEFAULT_MAX_OFFLINE_TILES)) {
      urlsToCache.add(url);
    }
  }

  // 2. Fetch & store in small concurrent batches
  const list = Array.from(urlsToCache);
  let done = 0;
  let cachedCount = 0;
  let failedCount = 0;
  const BATCH_SIZE = 8;

  onProgress?.(0, list.length);

  for (let i = 0; i < list.length; i += BATCH_SIZE) {
    throwIfAborted(signal);
    const batch = list.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (url) => {
        if (signal?.aborted) return;
        try {
          const existing = await tileCache.match(url);
          if (existing) {
            cachedCount += 1;
          } else {
            const res = await fetch(url, { signal });
            if (res.ok) {
              await tileCache.put(url, res);
              cachedCount += 1;
            } else {
              failedCount += 1;
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          failedCount += 1;
        } finally {
          if (!signal?.aborted) {
            done += 1;
            onProgress?.(done, list.length);
          }
        }
      })
    );
  }

  throwIfAborted(signal);
  if (cachedCount > 0) {
    markCityCached(city.id);
  }
  return { cachedCount, failedCount };
}
