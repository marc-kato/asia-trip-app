export interface CityAccent {
  dot: string;
}

const CITY_ACCENTS: Record<string, CityAccent> = {
  macau: { dot: '#d97706' }, // Amber
  'hong-kong': { dot: '#e11d48' }, // Rose
  vientiane: { dot: '#0ea5e9' }, // Sky Blue
  'luang-prabang': { dot: '#16a34a' }, // True Green
  bangkok: { dot: '#7c3aed' } // Violet
};

// Distinct secondary hues for custom / side-trip cities so added stops never collide with the main route
const FALLBACK_CITY_ACCENTS: CityAccent[] = [
  { dot: '#c026d3' }, // Fuchsia
  { dot: '#ea580c' }, // Orange
  { dot: '#06b6d4' }, // Cyan
  { dot: '#65a30d' }, // Lime
  { dot: '#ec4899' }, // Pink
  { dot: '#ca8a04' } // Yellow-Gold
];

const NEUTRAL_CITY_ACCENT: CityAccent = { dot: '#64748b' };

function hashSlug(slug: string): number {
  let hash = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    hash ^= slug.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getCityStyle(slug: string | undefined): CityAccent {
  if (!slug) return NEUTRAL_CITY_ACCENT;
  const preset = CITY_ACCENTS[slug];
  if (preset) return preset;
  return FALLBACK_CITY_ACCENTS[hashSlug(slug) % FALLBACK_CITY_ACCENTS.length];
}
