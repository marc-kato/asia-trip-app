import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRealtimeSyncController,
  REALTIME_TABLES,
  type RealtimeChannelLike,
  type RealtimeClientLike,
  type RealtimeConnectionStatus
} from './realtimeSync';

function createMockRealtimeClient() {
  const listeners = new Map<string, () => void>();
  let subscribeCb: ((status: string) => void) | undefined;
  const removedChannels: RealtimeChannelLike[] = [];

  const channel: RealtimeChannelLike = {
    on: vi.fn((_type, filter, callback) => {
      listeners.set(filter.table, callback);
      return channel;
    }),
    subscribe: vi.fn((cb) => {
      subscribeCb = cb;
      return channel;
    })
  };

  const client: RealtimeClientLike = {
    channel: vi.fn(() => channel),
    removeChannel: vi.fn((ch) => {
      removedChannels.push(ch);
      return Promise.resolve('ok');
    })
  };

  return {
    client,
    channel,
    listeners,
    removedChannels,
    emitTableChange(table: string) {
      listeners.get(table)?.();
    },
    emitStatus(status: string) {
      subscribeCb?.(status);
    }
  };
}

describe('createRealtimeSyncController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('subscribes to all collaborative trip tables on a single channel and reports status', () => {
    const mock = createMockRealtimeClient();
    const statuses: RealtimeConnectionStatus[] = [];
    const onSync = vi.fn();

    const controller = createRealtimeSyncController({
      client: mock.client,
      onSync,
      onStatusChange: (s) => statuses.push(s),
      isPageVisible: () => true
    });

    controller.start();
    expect(mock.client.channel).toHaveBeenCalledTimes(1);
    expect(Array.from(mock.listeners.keys())).toEqual(Array.from(REALTIME_TABLES));
    expect(statuses).toEqual(['connecting']);

    mock.emitStatus('SUBSCRIBED');
    expect(statuses).toEqual(['connecting', 'connected']);

    mock.emitStatus('TIMED_OUT');
    expect(statuses).toEqual(['connecting', 'connected', 'error']);

    controller.stop();
    expect(mock.removedChannels).toHaveLength(1);
    expect(statuses[statuses.length - 1]).toBe('idle');
  });

  it('coalesces burst events across multiple tables into a single debounced sync', () => {
    const mock = createMockRealtimeClient();
    const onSync = vi.fn();

    const controller = createRealtimeSyncController({
      client: mock.client,
      debounceMs: 500,
      onSync,
      isPageVisible: () => true
    });

    controller.start();
    mock.emitTableChange('check_ins');
    vi.advanceTimersByTime(200);
    mock.emitTableChange('itinerary_items');
    vi.advanceTimersByTime(200);
    mock.emitTableChange('docs_and_lists');

    expect(onSync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(499);
    expect(onSync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onSync).toHaveBeenCalledTimes(1);

    controller.stop();
  });

  it('ignores events while page is hidden and cancels pending sync on stop', () => {
    const mock = createMockRealtimeClient();
    const onSync = vi.fn();
    let visible = false;

    const controller = createRealtimeSyncController({
      client: mock.client,
      debounceMs: 300,
      onSync,
      isPageVisible: () => visible
    });

    controller.start();
    mock.emitTableChange('check_ins');
    vi.advanceTimersByTime(500);
    expect(onSync).not.toHaveBeenCalled();

    visible = true;
    mock.emitTableChange('check_ins');
    vi.advanceTimersByTime(150);
    controller.stop();
    vi.advanceTimersByTime(500);
    expect(onSync).not.toHaveBeenCalled();
  });
});
