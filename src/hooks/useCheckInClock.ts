import { useEffect, useState } from 'react';
import type { CheckIn } from '../data/types';
import { getCheckInState } from '../lib/checkIns';

/**
 * Returns a reactive `nowMs` timestamp that ticks every 30s while any visible
 * check-ins exist, refreshes whenever check-ins change, and updates immediately
 * when the app returns to the foreground.
 * This lets `on_the_way -> here -> last_seen -> expired` update smoothly offline.
 */
export function useCheckInClock(checkIns: CheckIn[]): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  let latestCheckInMs = 0;
  for (const ci of checkIns) {
    const ms = Date.parse(ci.updated_at);
    if (Number.isFinite(ms) && ms > latestCheckInMs) {
      latestCheckInMs = ms;
    }
  }
  const effectiveNowMs = Math.max(nowMs, latestCheckInMs);
  const hasVisibleCheckIns = checkIns.some((ci) => getCheckInState(ci, effectiveNowMs).isVisible);

  useEffect(() => {
    setNowMs(Date.now());
  }, [checkIns]);

  useEffect(() => {
    if (!hasVisibleCheckIns) return;
    const tick = () => setNowMs(Date.now());
    const intervalId = window.setInterval(tick, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [hasVisibleCheckIns]);

  return effectiveNowMs;
}
