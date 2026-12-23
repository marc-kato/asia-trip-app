import { describe, expect, it } from 'vitest';
import { matchesTravelerSeat } from './travelerMatch';

describe('matchesTravelerSeat', () => {
  it('matches exact display names case-insensitively', () => {
    expect(matchesTravelerSeat('Marc', { display_name: 'Marc' })).toBe(true);
    expect(matchesTravelerSeat('  sim ', { display_name: 'Sim' })).toBe(true);
    expect(matchesTravelerSeat('BOUN', { display_name: 'Boun' })).toBe(true);
  });

  it('matches David nicknames (Dree and Dave)', () => {
    expect(matchesTravelerSeat('Dree', { display_name: 'David' })).toBe(true);
    expect(matchesTravelerSeat('dree', { display_name: 'David' })).toBe(true);
    expect(matchesTravelerSeat('Dave', { display_name: 'David' })).toBe(true);
    expect(matchesTravelerSeat('Dree', { display_name: 'Marc' })).toBe(false);
  });

  it('matches common shortened names (Whit, Vic)', () => {
    expect(matchesTravelerSeat('Whit', { display_name: 'Whitney' })).toBe(true);
    expect(matchesTravelerSeat('Vic', { display_name: 'Victoria' })).toBe(true);
  });

  it('rejects empty or unrelated names', () => {
    expect(matchesTravelerSeat('', { display_name: 'David' })).toBe(false);
    expect(matchesTravelerSeat('Al', { display_name: 'Alex' })).toBe(false);
    expect(matchesTravelerSeat('Alex', { display_name: 'David' })).toBe(false);
  });
});
