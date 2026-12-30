import { useEffect, useRef, useState } from 'react';
import {
  createRealtimeSyncController,
  type RealtimeClientLike,
  type RealtimeConnectionStatus
} from '../lib/realtimeSync';
import { supabase } from '../lib/supabase';

interface UseTripRealtimeParams {
  enabled: boolean;
  isOnline: boolean;
  onRemoteChange: () => void;
}

/**
 * Subscribes to Supabase Realtime Postgres Changes while the user has a live
 * session, is online, and the app is visible in the foreground. Automatically
 * disconnects when backgrounded or offline to save phone battery and free slots.
 */
export function useTripRealtime({
  enabled,
  isOnline,
  onRemoteChange
}: UseTripRealtimeParams): RealtimeConnectionStatus {
  const [status, setStatus] = useState<RealtimeConnectionStatus>('idle');
  const [isVisible, setIsVisible] = useState<boolean>(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  const onRemoteChangeRef = useRef(onRemoteChange);
  onRemoteChangeRef.current = onRemoteChange;

  useEffect(() => {
    const onVisibilityChange = () => {
      setIsVisible(document.visibilityState !== 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    if (!enabled || !isOnline || !isVisible || !supabase) {
      setStatus('idle');
      return;
    }

    const controller = createRealtimeSyncController({
      client: supabase as unknown as RealtimeClientLike,
      onSync: () => onRemoteChangeRef.current(),
      onStatusChange: setStatus
    });

    controller.start();
    return () => controller.stop();
  }, [enabled, isOnline, isVisible]);

  return status;
}
