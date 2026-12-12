import type { City } from '../data/types';

const TILE_CACHE_NAME = 'map-tiles-cache';
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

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
  sources?: Record<string, { url?: string; tiles?: string[] }>;
}

interface TileJson {
  tiles?: string[];
}

export async function cacheCityMapForOffline(
  city: City,
  pinCoords: Array<{ lat: number; lng: number }>,
  onProgress?: (done: number, total: number) => void
): Promise<{ cachedCount: number; failedCount: number }> {
  if (!navigator.onLine) {
    throw new Error('Connect to Wi-Fi first to cache map tiles.');
  }
  if (!('caches' in window)) {
    throw new Error('Offline Cache Storage is not supported in this browser.');
  }

  const cache = await caches.open(TILE_CACHE_NAME);

  // 1. Cache the MapLibre style JSON and discover vector tile template URLs
  const urlsToCache = new Set<string>([STYLE_URL]);
  let tileTemplate: string | null = null;

  try {
    const styleRes = await fetch(STYLE_URL);
    if (styleRes.ok) {
      await cache.put(STYLE_URL, styleRes.clone());
      const styleJson = (await styleRes.json()) as StyleJson;

      // Cache sprite sheets if present
      if (styleJson.sprite) {
        urlsToCache.add(`${styleJson.sprite}.json`);
        urlsToCache.add(`${styleJson.sprite}.png`);
        urlsToCache.add(`${styleJson.sprite}@2x.json`);
        urlsToCache.add(`${styleJson.sprite}@2x.png`);
      }

      // Inspect vector sources to locate the TileJSON / tile template
      const sources = Object.values(styleJson.sources ?? {});
      for (const src of sources) {
        if (src.tiles && src.tiles.length > 0) {
          tileTemplate = src.tiles[0];
          break;
        }
        if (src.url) {
          urlsToCache.add(src.url);
          try {
            const tjRes = await fetch(src.url);
            if (tjRes.ok) {
              await cache.put(src.url, tjRes.clone());
              const tj = (await tjRes.json()) as TileJson;
              if (tj.tiles && tj.tiles.length > 0) {
                tileTemplate = tj.tiles[0];
                break;
              }
            }
          } catch {
            // Ignore tilejson failure
          }
        }
      }
    }
  } catch {
    throw new Error('Could not reach map tile server right now.');
  }

  // 2. Compute bounding box around city center + all saved pins (with generous padding)
  const points = [{ lat: city.center_lat, lng: city.center_lng }, ...pinCoords];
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
  const pad = 0.025;
  minLat -= pad;
  maxLat += pad;
  minLng -= pad;
  maxLng += pad;

  // 3. Collect tile URLs across zooms 11..14 (capped at 60 tiles per city so it finishes fast!)
  if (tileTemplate) {
    const zooms = [11, 12, 13, 14];
    let tileCount = 0;
    const MAX_TILES = 60;

    outer: for (const z of zooms) {
      const xMin = lngToTileX(minLng, z);
      const xMax = lngToTileX(maxLng, z);
      const yMin = latToTileY(maxLat, z);
      const yMax = latToTileY(minLat, z);

      for (let x = xMin; x <= xMax; x++) {
        for (let y = yMin; y <= yMax; y++) {
          const url = tileTemplate
            .replace('{z}', String(z))
            .replace('{x}', String(x))
            .replace('{y}', String(y));
          urlsToCache.add(url);
          tileCount += 1;
          if (tileCount >= MAX_TILES) break outer;
        }
      }
    }
  }

  // 4. Fetch & store in small concurrent batches
  const list = Array.from(urlsToCache);
  let done = 0;
  let cachedCount = 0;
  let failedCount = 0;
  const BATCH_SIZE = 6;

  onProgress?.(0, list.length);

  for (let i = 0; i < list.length; i += BATCH_SIZE) {
    const batch = list.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (url) => {
        try {
          const res = await fetch(url);
          if (res.ok) {
            await cache.put(url, res);
            cachedCount += 1;
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        } finally {
          done += 1;
          onProgress?.(done, list.length);
        }
      })
    );
  }

  return { cachedCount, failedCount };
}
