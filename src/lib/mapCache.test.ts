import { afterEach, describe, expect, it, vi } from 'vitest';
import type { City } from '../data/types';
import {
  buildCityTileUrls,
  cacheCityMapForOffline,
  DEFAULT_MAX_OFFLINE_TILES,
  getOfflineStorageStatus,
  requestPersistentStorage,
  resetPersistentStorageCacheForTest
} from './mapCache';

const TOKYO: City = {
  id: 1,
  slug: 'tokyo',
  name: 'Tokyo',
  country: 'Japan',
  start_date: '2027-03-01',
  end_date: '2027-03-06',
  center_lat: 35.6762,
  center_lng: 139.6503,
  sort_order: 1,
  scope: 'all',
  traveler_ids: [],
  transit_tips: null,
  exchange_tips: null
};

const TEMPLATE = 'https://tiles.example.com/{z}/{x}/{y}.pbf';

function extractZoom(url: string): number {
  const m = url.match(/tiles\.example\.com\/(\d+)\//);
  return m ? Number(m[1]) : -1;
}

describe('buildCityTileUrls', () => {
  it('always includes z11 and z12 overview tiles before z13/z14 even with 30 spread-out pins', () => {
    const pins = Array.from({ length: 30 }, (_, idx) => ({
      lat: TOKYO.center_lat + ((idx % 6) - 2.5) * 0.04,
      lng: TOKYO.center_lng + (Math.floor(idx / 6) - 2) * 0.05
    }));

    const urls = buildCityTileUrls(TEMPLATE, TOKYO, pins, DEFAULT_MAX_OFFLINE_TILES);
    const zooms = urls.map(extractZoom);

    expect(urls.length).toBeLessThanOrEqual(DEFAULT_MAX_OFFLINE_TILES);
    expect(new Set(urls).size).toBe(urls.length);
    expect(zooms.filter((z) => z === 11).length).toBeGreaterThan(0);
    expect(zooms.filter((z) => z === 12).length).toBeGreaterThan(0);
    expect(zooms.filter((z) => z === 13).length).toBeGreaterThan(0);

    // Overview zooms must be scheduled before detail zooms
    const lastZ11 = zooms.lastIndexOf(11);
    const firstZ12 = zooms.indexOf(12);
    const lastZ12 = zooms.lastIndexOf(12);
    const firstZ13 = zooms.indexOf(13);
    expect(lastZ11).toBeLessThan(firstZ12);
    expect(lastZ12).toBeLessThan(firstZ13);

    const firstZ14 = zooms.indexOf(14);
    if (firstZ14 !== -1) {
      expect(zooms.lastIndexOf(13)).toBeLessThan(firstZ14);
    }
  });

  it('strictly enforces custom maxTiles caps while keeping overview tiles first', () => {
    const pins = [
      { lat: 35.6595, lng: 139.7004 },
      { lat: 35.7148, lng: 139.7967 }
    ];

    const urls = buildCityTileUrls(TEMPLATE, TOKYO, pins, 12);
    expect(urls.length).toBeLessThanOrEqual(12);
    expect(urls.some((u) => extractZoom(u) === 11)).toBe(true);
  });
});

describe('cacheCityMapForOffline abort handling', () => {
  it('immediately rejects with AbortError when signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      cacheCityMapForOffline(TOKYO, [], undefined, controller.signal)
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('persistent offline storage helpers', () => {
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    resetPersistentStorageCacheForTest();
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true
    });
  });

  it('requests persistent storage once and reports offline storage usage', async () => {
    const persisted = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const persist = vi.fn().mockResolvedValue(true);
    const estimate = vi.fn().mockResolvedValue({ usage: 12.6 * 1024 * 1024 });

    Object.defineProperty(globalThis, 'navigator', {
      value: { storage: { persisted, persist, estimate } },
      configurable: true
    });

    expect(await requestPersistentStorage()).toBe(true);
    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);

    const status = await getOfflineStorageStatus();
    expect(status).toEqual({ persisted: true, usedMb: 12.6 });
  });
});
