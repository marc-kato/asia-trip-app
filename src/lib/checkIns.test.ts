import { describe, expect, it } from 'vitest';
import type { CheckIn } from '../data/types';
import {
  addEtaMinutes,
  buildArrivingAtIso,
  clampEtaMinutes,
  compareCheckInsForDisplay,
  estimateWalkMinutes,
  estimateWalkMinutesBetween,
  formatCheckInPinName,
  formatCheckInPinSubtitle,
  formatCheckInStripText,
  formatEtaMinutes,
  getCheckInState,
  resolveUntilTimeToIso
} from './checkIns';

function makeCheckIn(overrides: Partial<CheckIn> = {}): CheckIn {
  return {
    traveler_id: 1,
    city_id: 1,
    place_name: 'Glitch Coffee',
    lat: 35.695,
    lng: 139.761,
    status: 'here',
    note: null,
    arriving_at: null,
    updated_at: '2027-03-02T10:00:00Z',
    ...overrides
  };
}

describe('checkIns lifecycle helpers', () => {
  it('transitions automatically from on_the_way -> here -> last_seen -> expired using only timestamps', () => {
    const startMs = Date.parse('2027-03-02T10:00:00Z');
    const ci = makeCheckIn({
      updated_at: '2027-03-02T10:00:00Z',
      arriving_at: buildArrivingAtIso(10, startMs) // 10:10:00Z
    });

    // 2 minutes into a 10 minute walk -> still on_the_way with 8m ETA
    const walking = getCheckInState(ci, Date.parse('2027-03-02T10:02:00Z'));
    expect(walking.phase).toBe('on_the_way');
    expect(walking.etaMinutes).toBe(8);
    expect(walking.isActive).toBe(true);
    expect(walking.isVisible).toBe(true);
    expect(formatCheckInPinName('Marc', walking)).toBe('Marc (On the way · ~8m)');
    expect(formatCheckInStripText(ci, Date.parse('2027-03-02T10:02:00Z'))).toBe(
      '→ Glitch Coffee · ~8m'
    );

    // Exactly at 10:10 -> automatically flips to 'here' with zero network requests
    const arrived = getCheckInState(ci, Date.parse('2027-03-02T10:10:00Z'));
    expect(arrived.phase).toBe('here');
    expect(arrived.etaMinutes).toBeNull();
    expect(arrived.isActive).toBe(true);
    expect(formatCheckInPinSubtitle(ci, Date.parse('2027-03-02T10:25:00Z'))).toBe(
      'Here at Glitch Coffee · 15m ago'
    );

    // 2h + 1m after arrival (12:11) -> automatically fades to muted 'last_seen'
    const faded = getCheckInState(ci, Date.parse('2027-03-02T12:11:00Z'));
    expect(faded.phase).toBe('last_seen');
    expect(faded.isActive).toBe(false);
    expect(faded.isVisible).toBe(true);
    expect(formatCheckInPinSubtitle(ci, Date.parse('2027-03-02T12:55:00Z'))).toBe(
      'Last seen at Glitch Coffee · 3h ago'
    );

    // 3h + 1m after arrival (13:11) -> automatically expires and disappears (2h Here + 1h Last seen)
    const expired = getCheckInState(ci, Date.parse('2027-03-02T13:11:00Z'));
    expect(expired.phase).toBe('expired');
    expect(expired.isActive).toBe(false);
    expect(expired.isVisible).toBe(false);
  });

  it('treats legacy status="left" rows as muted last_seen until auto-hidden', () => {
    const legacyLeft = makeCheckIn({
      status: 'left',
      updated_at: '2027-03-02T10:00:00Z'
    });

    const recent = getCheckInState(legacyLeft, Date.parse('2027-03-02T11:30:00Z'));
    expect(recent.phase).toBe('last_seen');
    expect(recent.isVisible).toBe(true);
    expect(recent.isActive).toBe(false);

    const old = getCheckInState(legacyLeft, Date.parse('2027-03-02T13:05:00Z'));
    expect(old.phase).toBe('expired');
    expect(old.isVisible).toBe(false);
  });

  it('estimates sensible walking ETAs (including multi-hour walks) and clamps manual/buffer ETAs', () => {
    expect(estimateWalkMinutes(200)).toBe(5);
    expect(estimateWalkMinutes(640)).toBe(10);
    expect(estimateWalkMinutes(1600)).toBe(25);
    expect(estimateWalkMinutes(10000)).toBe(155);
    expect(estimateWalkMinutes(100000)).toBe(720);
    expect(clampEtaMinutes(0)).toBe(1);
    expect(clampEtaMinutes(180)).toBe(180);
    expect(clampEtaMinutes(900)).toBe(720);
    expect(clampEtaMinutes(12.4)).toBe(12);

    // Coordinate walk estimates return null for same spot (<= 100m) and walk minutes otherwise
    expect(
      estimateWalkMinutesBetween({ lat: 35.695, lng: 139.761 }, { lat: 35.695, lng: 139.761 })
    ).toBeNull();
    expect(
      estimateWalkMinutesBetween({ lat: 35.6895, lng: 139.6917 }, { lat: 35.698, lng: 139.6917 })
    ).toBe(15);

    // Relative ETA buffer additions (e.g. walk time + 10m to finish getting ready)
    expect(addEtaMinutes(12, 10)).toBe(22);
    expect(addEtaMinutes(715, 10)).toBe(720);
  });

  it('sorts here first, then on_the_way, then last_seen', () => {
    const now = Date.parse('2027-03-02T12:00:00Z');
    const lastSeen = makeCheckIn({ traveler_id: 1, updated_at: '2027-03-02T09:30:00Z' });
    const onTheWay = makeCheckIn({
      traveler_id: 2,
      updated_at: '2027-03-02T11:55:00Z',
      arriving_at: '2027-03-02T12:10:00Z'
    });
    const here = makeCheckIn({ traveler_id: 3, updated_at: '2027-03-02T11:30:00Z' });

    const ordered = [lastSeen, onTheWay, here].sort((a, b) =>
      compareCheckInsForDisplay(a, b, now)
    );
    expect(ordered.map((c) => c.traveler_id)).toEqual([3, 2, 1]);
  });

  it('does not add +1 minute to 5m or 30m ETAs when clock tick is slightly stale or skewed', () => {
    const savedAt = Date.parse('2027-03-02T10:45:20Z');
    const fiveMin = makeCheckIn({
      updated_at: new Date(savedAt).toISOString(),
      arriving_at: buildArrivingAtIso(5, savedAt)
    });
    // Stale 30s clock tick from 10:45:00 should still show 5m, not 6m
    expect(getCheckInState(fiveMin, Date.parse('2027-03-02T10:45:00Z')).etaMinutes).toBe(5);

    // Minor server clock skew (updated_at 2s earlier than client Date.now()) should still show 30m, not 31m
    const thirtyMin = makeCheckIn({
      updated_at: new Date(savedAt - 2000).toISOString(),
      arriving_at: buildArrivingAtIso(30, savedAt)
    });
    expect(getCheckInState(thirtyMin, savedAt - 2000).etaMinutes).toBe(30);

    // Final seconds before arrival still show 1m until arriving_at is reached
    expect(getCheckInState(fiveMin, savedAt + 4 * 60_000 + 45_000).etaMinutes).toBe(1);
  });

  it('supports multi-hour On the way ETAs and formats hours + minutes cleanly', () => {
    const startMs = Date.parse('2027-03-02T10:00:00Z');
    const longTrip = makeCheckIn({
      updated_at: '2027-03-02T10:00:00Z',
      arriving_at: buildArrivingAtIso(95, startMs) // 1h 35m
    });

    const state = getCheckInState(longTrip, startMs);
    expect(state.phase).toBe('on_the_way');
    expect(state.etaMinutes).toBe(95);
    expect(formatCheckInPinName('Marc', state)).toBe('Marc (On the way · ~1h 35m)');
    expect(formatCheckInStripText(longTrip, startMs)).toBe('→ Glitch Coffee · ~1h 35m');
    expect(formatEtaMinutes(60)).toBe('1h');
    expect(formatEtaMinutes(135)).toBe('2h 15m');
    expect(clampEtaMinutes(1000)).toBe(720);
  });

  it('honors custom expires_at for Here -> Last seen -> Expired transitions', () => {
    const startMs = Date.parse('2027-03-02T10:00:00Z');
    const fourHourStay = makeCheckIn({
      updated_at: '2027-03-02T10:00:00Z',
      expires_at: '2027-03-02T14:00:00Z'
    });

    // Still Here after 3.5h (past the default 2h window!)
    expect(getCheckInState(fourHourStay, Date.parse('2027-03-02T13:30:00Z')).phase).toBe('here');
    // Fades to Last seen right after 14:00
    expect(getCheckInState(fourHourStay, Date.parse('2027-03-02T14:01:00Z')).phase).toBe(
      'last_seen'
    );
    // Still Last seen 45m after expires_at
    expect(getCheckInState(fourHourStay, Date.parse('2027-03-02T14:45:00Z')).phase).toBe(
      'last_seen'
    );
    // Auto-hides 1h+ after expires_at
    expect(getCheckInState(fourHourStay, Date.parse('2027-03-02T15:01:00Z')).phase).toBe(
      'expired'
    );

    // Midnight rollover for local time picker (e.g., 22:30 -> 01:00 next day)
    const lateNight = new Date(2027, 2, 2, 22, 30, 0).getTime();
    const resolved = resolveUntilTimeToIso('01:00', lateNight);
    expect(resolved).not.toBeNull();
    const resolvedDate = new Date(resolved!);
    expect(resolvedDate.getDate()).toBe(3);
    expect(resolvedDate.getHours()).toBe(1);
    expect(resolvedDate.getMinutes()).toBe(0);
    expect(startMs).toBeGreaterThan(0);
  });
});
