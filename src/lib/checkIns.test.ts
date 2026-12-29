import { describe, expect, it } from 'vitest';
import type { CheckIn } from '../data/types';
import {
  buildArrivingAtIso,
  clampEtaMinutes,
  compareCheckInsForDisplay,
  estimateWalkMinutes,
  formatCheckInPinName,
  formatCheckInPinSubtitle,
  formatCheckInStripText,
  getCheckInState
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
    expect(formatCheckInPinSubtitle(ci, Date.parse('2027-03-02T13:10:00Z'))).toBe(
      'Last seen at Glitch Coffee · 3h ago'
    );

    // 8h + 1m after arrival (18:11) -> automatically expires and disappears
    const expired = getCheckInState(ci, Date.parse('2027-03-02T18:11:00Z'));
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

    const old = getCheckInState(legacyLeft, Date.parse('2027-03-02T19:00:00Z'));
    expect(old.phase).toBe('expired');
    expect(old.isVisible).toBe(false);
  });

  it('estimates sensible walking ETAs and clamps manual ETAs', () => {
    expect(estimateWalkMinutes(200)).toBe(5);
    expect(estimateWalkMinutes(640)).toBe(10);
    expect(estimateWalkMinutes(1600)).toBe(25);
    expect(estimateWalkMinutes(10000)).toBe(60);
    expect(clampEtaMinutes(0)).toBe(1);
    expect(clampEtaMinutes(180)).toBe(90);
    expect(clampEtaMinutes(12.4)).toBe(12);
  });

  it('sorts here first, then on_the_way, then last_seen', () => {
    const now = Date.parse('2027-03-02T12:00:00Z');
    const lastSeen = makeCheckIn({ traveler_id: 1, updated_at: '2027-03-02T09:00:00Z' });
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
});
