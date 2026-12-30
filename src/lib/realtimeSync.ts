export const REALTIME_TABLES = [
  'check_ins',
  'itinerary_items',
  'docs_and_lists',
  'stays',
  'flights',
  'transport_bookings',
  'cities',
  'travel_days'
] as const;

export type RealtimeTable = (typeof REALTIME_TABLES)[number];
export type RealtimeConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error';

export interface RealtimeChannelLike {
  on: (
    type: 'postgres_changes',
    filter: { event: '*'; schema: 'public'; table: string },
    callback: () => void
  ) => RealtimeChannelLike;
  subscribe: (callback?: (status: string) => void) => RealtimeChannelLike;
}

export interface RealtimeClientLike {
  channel: (name: string) => RealtimeChannelLike;
  removeChannel: (channel: RealtimeChannelLike) => Promise<unknown> | unknown;
}

export interface RealtimeSyncControllerOptions {
  client: RealtimeClientLike;
  channelName?: string;
  debounceMs?: number;
  onSync: () => void;
  onStatusChange?: (status: RealtimeConnectionStatus) => void;
  isPageVisible?: () => boolean;
}

export interface RealtimeSyncController {
  start: () => void;
  stop: () => void;
}

const DEFAULT_CHANNEL_NAME = 'asia-trip-live';
const DEFAULT_DEBOUNCE_MS = 600;

/**
 * Manages a single Supabase Realtime channel listening to Postgres changes across
 * all collaborative trip tables, coalescing burst events into one debounced refresh
 * and cleanly tearing down on stop/background/sign-out.
 */
export function createRealtimeSyncController({
  client,
  channelName = DEFAULT_CHANNEL_NAME,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  onSync,
  onStatusChange,
  isPageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
}: RealtimeSyncControllerOptions): RealtimeSyncController {
  let activeChannel: RealtimeChannelLike | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = true;

  const clearDebounce = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const scheduleSync = () => {
    if (stopped || !isPageVisible()) return;
    clearDebounce();
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (stopped || !isPageVisible()) return;
      onSync();
    }, debounceMs);
  };

  return {
    start() {
      if (activeChannel) return;
      stopped = false;
      onStatusChange?.('connecting');

      let channel = client.channel(channelName);
      for (const table of REALTIME_TABLES) {
        channel = channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table },
          scheduleSync
        );
      }

      activeChannel = channel.subscribe((status) => {
        if (stopped || activeChannel !== channel) return;
        if (status === 'SUBSCRIBED') {
          onStatusChange?.('connected');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          onStatusChange?.('error');
        }
      });
    },

    stop() {
      stopped = true;
      clearDebounce();
      const ch = activeChannel;
      activeChannel = null;
      onStatusChange?.('idle');
      if (ch) {
        try {
          void client.removeChannel(ch);
        } catch {
          // Ignore channel teardown errors during offline transitions
        }
      }
    }
  };
}
