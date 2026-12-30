import type { CheckIn, CheckInPhase } from '../data/types';
import { haversineMeters } from './routing';

/** Default duration a traveler remains "Here" (green) after arrival when no custom expires_at is set. */
export const CHECKIN_HERE_DURATION_MS = 2 * 60 * 60 * 1000;

/** How long a check-in remains visible as muted "Last seen" after "Here" ends. */
export const CHECKIN_LAST_SEEN_DURATION_MS = 1 * 60 * 60 * 1000;

/** Default total visibility window (2h Here + 1h Last seen = 3h). */
export const CHECKIN_VISIBLE_DURATION_MS = CHECKIN_HERE_DURATION_MS + CHECKIN_LAST_SEEN_DURATION_MS;

export const DEFAULT_ON_THE_WAY_MINUTES = 10;
export const NEARBY_ON_THE_WAY_MINUTES = 5;
export const DEFAULT_HERE_DURATION_MINUTES = 120;
export const CHECKIN_MAX_ETA_MINUTES = 12 * 60;
export const CHECKIN_MAX_HERE_DURATION_MINUTES = 12 * 60;
export const ON_THE_WAY_PRESET_MINUTES = [5, 10, 15, 20, 30] as const;
export const ON_THE_WAY_ADD_MINUTES = [5, 10, 15] as const;
export const HERE_DURATION_PRESET_MINUTES = [15, 30, 60, 120, 240] as const;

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
  /** Epoch ms when "Here" automatically fades to "Last seen". */
  expiresAtMs: number | null;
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

export function formatEtaMinutes(minutes: number): string {
  const safe = Math.max(1, Math.round(minutes));
  if (safe < 60) return `${safe}m`;
  const hrs = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${hrs}h` : `${hrs}h ${rem}m`;
}

export function formatLocalTimeInput(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatShortClockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/**
 * Resolves a local `HH:MM` clock string into an ISO timestamp after `referenceMs`.
 * If the chosen time is earlier than or within 1 minute of `referenceMs` (e.g., picking
 * 1:00 AM while checking in at 10:30 PM), it automatically rolls forward to the next day.
 */
export function resolveUntilTimeToIso(timeHHMM: string, referenceMs: number): string | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeHHMM.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const target = new Date(referenceMs);
  target.setSeconds(0, 0);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= referenceMs + 60_000) {
    target.setDate(target.getDate() + 1);
  }
  return target.toISOString();
}

/**
 * Estimates walking minutes from straight-line distance in meters.
 * Uses a 1.25x street-grid factor at ~4.8 km/h (~64 m/min straight-line),
 * clamped to 5..CHECKIN_MAX_ETA_MINUTES so Hours/Minutes pickers reflect real walk times.
 */
export function estimateWalkMinutes(straightDistanceMeters: number): number {
  if (!Number.isFinite(straightDistanceMeters) || straightDistanceMeters <= 0) {
    return DEFAULT_ON_THE_WAY_MINUTES;
  }
  const rawMinutes = straightDistanceMeters / 64;
  if (rawMinutes <= 5) return 5;
  if (rawMinutes <= 15) return Math.round(rawMinutes);
  const roundedToFive = Math.round(rawMinutes / 5) * 5;
  return Math.min(CHECKIN_MAX_ETA_MINUTES, Math.max(15, roundedToFive));
}

/**
 * Estimates walking minutes between two lat/lng coordinates.
 * Returns null when the points are essentially the same spot (<= 100m apart).
 */
export function estimateWalkMinutesBetween(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number | null {
  const straightMeters = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  if (!Number.isFinite(straightMeters) || straightMeters <= 100) {
    return null;
  }
  return estimateWalkMinutes(straightMeters);
}

/**
 * Adds a relative minute adjustment (e.g. +10m to finish getting ready) to an ETA,
 * clamping cleanly to the valid 1..CHECKIN_MAX_ETA_MINUTES range.
 */
export function addEtaMinutes(currentMinutes: number, deltaMinutes: number): number {
  return clampEtaMinutes(clampEtaMinutes(currentMinutes) + deltaMinutes);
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

export function getCheckInExpiresAtMs(
  ci: Pick<CheckIn, 'expires_at'>,
  arrivalMs: number
): number {
  if (ci.expires_at) {
    const parsed = Date.parse(ci.expires_at);
    if (Number.isFinite(parsed) && parsed > arrivalMs) {
      return parsed;
    }
  }
  return arrivalMs + CHECKIN_HERE_DURATION_MS;
}

/**
 * Derives a check-in's live phase purely from timestamps so
 * `on_the_way -> here -> last_seen -> expired` transitions work even offline.
 */
export function getCheckInState(ci: CheckIn, nowMs = Date.now()): CheckInDerivedState {
  const updatedMs = Date.parse(ci.updated_at);
  if (!Number.isFinite(updatedMs)) {
    return {
      phase: 'expired',
      etaMinutes: null,
      arrivalMs: null,
      expiresAtMs: null,
      isVisible: false,
      isActive: false
    };
  }

  // Legacy rows explicitly marked 'left' fade directly as muted 'last_seen' until auto-hidden
  if (ci.status === 'left') {
    const ageMs = nowMs - updatedMs;
    if (ageMs <= CHECKIN_VISIBLE_DURATION_MS) {
      return {
        phase: 'last_seen',
        etaMinutes: null,
        arrivalMs: updatedMs,
        expiresAtMs: updatedMs,
        isVisible: true,
        isActive: false
      };
    }
    return {
      phase: 'expired',
      etaMinutes: null,
      arrivalMs: updatedMs,
      expiresAtMs: updatedMs,
      isVisible: false,
      isActive: false
    };
  }

  const arrivalMs = getCheckInArrivalMs(ci) ?? updatedMs;
  const expiresAtMs = getCheckInExpiresAtMs(ci, arrivalMs);
  const effectiveNowMs = Math.max(nowMs, updatedMs);

  if (effectiveNowMs < arrivalMs) {
    const etaMinutes = Math.max(1, Math.round((arrivalMs - effectiveNowMs) / 60_000));
    return {
      phase: 'on_the_way',
      etaMinutes,
      arrivalMs,
      expiresAtMs,
      isVisible: true,
      isActive: true
    };
  }

  if (effectiveNowMs <= expiresAtMs) {
    return {
      phase: 'here',
      etaMinutes: null,
      arrivalMs,
      expiresAtMs,
      isVisible: true,
      isActive: true
    };
  }

  if (effectiveNowMs <= expiresAtMs + CHECKIN_LAST_SEEN_DURATION_MS) {
    return {
      phase: 'last_seen',
      etaMinutes: null,
      arrivalMs,
      expiresAtMs,
      isVisible: true,
      isActive: false
    };
  }

  return {
    phase: 'expired',
    etaMinutes: null,
    arrivalMs,
    expiresAtMs,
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
    return `${displayName} (On the way${state.etaMinutes ? ` · ~${formatEtaMinutes(state.etaMinutes)}` : ''})`;
  }
  if (state.phase === 'here') return `${displayName} (Here)`;
  return `${displayName} (Last seen)`;
}

export function formatCheckInPinSubtitle(ci: CheckIn, nowMs = Date.now()): string {
  const state = getCheckInState(ci, nowMs);
  const refMs = state.arrivalMs ?? Date.parse(ci.updated_at);
  if (state.phase === 'on_the_way') {
    return `On the way to ${ci.place_name} · ~${formatEtaMinutes(state.etaMinutes ?? 1)}`;
  }
  const ago = Number.isFinite(refMs) ? formatRelativeMs(refMs, nowMs) : 'recently';
  if (state.phase === 'here') {
    if (ci.expires_at && state.expiresAtMs !== null) {
      return `Here at ${ci.place_name} · until ${formatShortClockTime(state.expiresAtMs)}`;
    }
    return `Here at ${ci.place_name} · ${ago}`;
  }
  return `Last seen at ${ci.place_name} · ${ago}`;
}

export function formatCheckInStripText(ci: CheckIn, nowMs = Date.now()): string {
  const state = getCheckInState(ci, nowMs);
  const refMs = state.arrivalMs ?? Date.parse(ci.updated_at);
  if (state.phase === 'on_the_way') {
    return `→ ${ci.place_name} · ~${formatEtaMinutes(state.etaMinutes ?? 1)}`;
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
