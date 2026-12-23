import type { Traveler } from '../data/types';

// Known traveler nicknames mapped to canonical lowercase display names
const SEAT_NICKNAME_TO_CANONICAL: Record<string, string> = {
  dree: 'david',
  dave: 'david',
  whit: 'whitney',
  vic: 'victoria'
};

export function matchesTravelerSeat(
  seatName: string,
  traveler: Pick<Traveler, 'display_name'>
): boolean {
  const seatNorm = seatName.trim().toLowerCase();
  const displayNorm = traveler.display_name.trim().toLowerCase();
  if (!seatNorm || !displayNorm) return false;
  if (seatNorm === displayNorm) return true;

  const aliased = SEAT_NICKNAME_TO_CANONICAL[seatNorm];
  if (aliased && (aliased === displayNorm || displayNorm.split(/\s+/)[0] === aliased)) {
    return true;
  }

  // Support common shortened names in seat lists (e.g. "Whit" -> "Whitney")
  if (seatNorm.length >= 3 && displayNorm.startsWith(seatNorm)) return true;
  const firstWord = displayNorm.split(/\s+/)[0];
  if (seatNorm === firstWord) return true;
  if (seatNorm.length >= 3 && firstWord.startsWith(seatNorm)) return true;
  return false;
}
