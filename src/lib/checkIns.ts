import type { CheckIn, CheckInPhase } from '../data/types';

/** How long a traveler remains "Here" (green) after arrival before fading to "Last seen". */
export const CHECKIN_HERE_DURATION_MS = 2 * 60 * 60 * 1000;

/** Total time after arrival a check-in remains visible before automatically disappearing. */
export const CHECKIN_VISIBLE_DURATION_MS = 8 * 60 * 60 * 1000;

export const DEFAULT_ON_THE_WAY_MINUTES = 10;
export const CHECKIN_MAX_ETA_MINUTES = 90;
export const ON_THE_WAY_PRESET_MINUTES = [5, 10, 15, 20, 30] as const;

export type VisibleCheckInPhase = Exclude<CheckInPhase, 'expired'>;

export const CHECKIN_PHASE_COLORS: Record<VisibleCheckInPhase, string> = {
  on_the_way: '#4f46e5',
  here: '#059669',
  last_seen: '#64748b'
};

export const CHECKIN_PHASE_LABELS: Record<VisibleCheckInPhase, string> = {
  on_the_way: 'On the Way',
  here: 'Here Now',
  last_seen: 'Last Seen'
};

export interface CheckInDerivedState {
  phase: CheckInPhase;
  /** Whole minutes remaining until arrival when phase === 'on_the_way'. */
  etaMinutes: number | null;
  /** Effective arrival timestamp in epoch ms (arriving_at if after updated_at, else updated_at). */
  arrivalMs: number | null;
  /** True while the check-in should be rendered on the map (on_the_way, here, or last_seen). */
  isVisible: boolean;
  /** True while the traveler is actively heading there or currently there (not faded to last_seen). */
  isActive: boolean;
}

export function clampEtaMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_ON_THE_WAY_MINUTES;
  return Math.min(CHECKIN_MAX_ETA_MINUTES, Math.max(1, Math.round(minutes)));
}

export function buildArrivingAtIso(etaMinutes: number, nowMs = Date.now()): string {
  return new Date(nowMs + clampEtaMinutes(etaMinutes) * 60_000).toISOString();
}

/**
 * Estimates walking minutes from straight-line distance in meters.
 * Uses a 1.25x street-grid factor at ~4.8 km/h (~64 m/min straight-line),
 * clamped to 5..60 minutes so quick buttons always show a sensible ETA.
 */
export function estimateWalkMinutes(straightDistanceMeters: number): number {
  if (!Number.isFinite(straightDistanceMeters) || straightDistanceMeters <= 0) {
    return DEFAULT_ON_THE_WAY_MINUTES;
  }
  const rawMinutes = straightDistanceMeters / 64;
  if (rawMinutes <= 5) return 5;
  if (rawMinutes <= 15) return Math.round(rawMinutes);
  const roundedToFive = Math.round(rawMinutes / 5) * 5;
  return Math.min(60, Math.max(15, roundedToFive));
}

export function getCheckInArrivalMs(
  ci: Pick<CheckIn, 'updated_at' | 'arriving_at'>
): number | null {
  const updatedMs = Date.parse(ci.updated_at);
  if (!Number.isFinite(updatedMs)) return null;
  if (ci.arriving_at) {
    const arrivingMs = Date.parse(ci.arriving_at);
    if (Number.isFinite(arrivingMs) && arrivingMs > updatedMs) {
      return arrivingMs;
    }
  }
  return updatedMs;
}

/**
 * Derives a check-in's live phase purely from timestamps so
 * `on_the_way -> here -> last_seen -> expired` transitions work even offline.
 */
export function getCheckInState(ci: CheckIn, nowMs = Date.now()): CheckInDerivedState {
  const updatedMs = Date.parse(ci.updated_at);
  if (!Number.isFinite(updatedMs)) {
    return { phase: 'expired', etaMinutes: null, arrivalMs: null, isVisible: false, isActive: false };
  }

  // Legacy rows explicitly marked 'left' fade directly as muted 'last_seen' until auto-hidden
  if (ci.status === 'left') {
    const ageMs = nowMs - updatedMs;
    if (ageMs <= CHECKIN_VISIBLE_DURATION_MS) {
      return {
        phase: 'last_seen',
        etaMinutes: null,
        arrivalMs: updatedMs,
        isVisible: true,
        isActive: false
      };
    }
    return {
      phase: 'expired',
      etaMinutes: null,
      arrivalMs: updatedMs,
      isVisible: false,
      isActive: false
    };
  }

  const arrivalMs = getCheckInArrivalMs(ci) ?? updatedMs;
  const effectiveNowMs = Math.max(nowMs, updatedMs);

  if (effectiveNowMs < arrivalMs) {
    const etaMinutes = Math.max(1, Math.round((arrivalMs - effectiveNowMs) / 60_000));
    return {
      phase: 'on_the_way',
      etaMinutes,
      arrivalMs,
      isVisible: true,
      isActive: true
    };
  }

  const sinceArrivalMs = nowMs - arrivalMs;
  if (sinceArrivalMs <= CHECKIN_HERE_DURATION_MS) {
    return {
      phase: 'here',
      etaMinutes: null,
      arrivalMs,
      isVisible: true,
      isActive: true
    };
  }

  if (sinceArrivalMs <= CHECKIN_VISIBLE_DURATION_MS) {
    return {
      phase: 'last_seen',
      etaMinutes: null,
      arrivalMs,
      isVisible: true,
      isActive: false
    };
  }

  return {
    phase: 'expired',
    etaMinutes: null,
    arrivalMs,
    isVisible: false,
    isActive: false
  };
}

export function formatRelativeMs(referenceMs: number, nowMs = Date.now()): string {
  const diffMin = Math.max(0, Math.round((nowMs - referenceMs) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

export function formatCheckInPinName(
  displayName: string,
  state: CheckInDerivedState
): string {
  if (state.phase === 'on_the_way') {
    return `${displayName} (On the way${state.etaMinutes ? ` · ~${state.etaMinutes}m` : ''})`;
  }
  if (state.phase === 'here') return `${displayName} (Here)`;
  return `${displayName} (Last seen)`;
}

export function formatCheckInPinSubtitle(ci: CheckIn, nowMs = Date.now()): string {
  const state = getCheckInState(ci, nowMs);
  const refMs = state.arrivalMs ?? Date.parse(ci.updated_at);
  if (state.phase === 'on_the_way') {
    return `On the way to ${ci.place_name} · ~${state.etaMinutes ?? 1}m`;
  }
  const ago = Number.isFinite(refMs) ? formatRelativeMs(refMs, nowMs) : 'recently';
  if (state.phase === 'here') {
    return `Here at ${ci.place_name} · ${ago}`;
  }
  return `Last seen at ${ci.place_name} · ${ago}`;
}

export function formatCheckInStripText(ci: CheckIn, nowMs = Date.now()): string {
  const state = getCheckInState(ci, nowMs);
  const refMs = state.arrivalMs ?? Date.parse(ci.updated_at);
  if (state.phase === 'on_the_way') {
    return `→ ${ci.place_name} · ~${state.etaMinutes ?? 1}m`;
  }
  const ago = Number.isFinite(refMs) ? formatRelativeMs(refMs, nowMs) : 'recently';
  if (state.phase === 'here') {
    return `@ ${ci.place_name} · ${ago}`;
  }
  return `last seen @ ${ci.place_name} · ${ago}`;
}

export function compareCheckInsForDisplay(
  a: CheckIn,
  b: CheckIn,
  nowMs = Date.now()
): number {
  const rank = (phase: CheckInPhase): number => {
    if (phase === 'here') return 0;
    if (phase === 'on_the_way') return 1;
    if (phase === 'last_seen') return 2;
    return 3;
  };
  const stateA = getCheckInState(a, nowMs);
  const stateB = getCheckInState(b, nowMs);
  const phaseDiff = rank(stateA.phase) - rank(stateB.phase);
  if (phaseDiff !== 0) return phaseDiff;
  return Date.parse(b.updated_at) - Date.parse(a.updated_at);
}
