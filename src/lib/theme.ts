export type ThemeId = 'jade' | 'ivory' | 'sunset' | 'harbour' | 'luang' | 'neon';

export interface ThemeOption {
  id: ThemeId;
  name: string;
  subtitle: string;
  swatchPrimary: string;
  swatchBg: string;
  themeColorMeta: string;
  isDark: boolean;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'jade',
    name: 'Mekong Jade',
    subtitle: 'Deep teal & crisp slate (default)',
    swatchPrimary: '#0f766e',
    swatchBg: '#f8fafc',
    themeColorMeta: '#0f766e',
    isDark: false
  },
  {
    id: 'ivory',
    name: 'Warm Ivory',
    subtitle: 'Warm ivory (#F7F5F0) & deep teal',
    swatchPrimary: '#0f766e',
    swatchBg: '#f7f5f0',
    themeColorMeta: '#f7f5f0',
    isDark: false
  },
  {
    id: 'sunset',
    name: 'Bangkok Sunset',
    subtitle: 'Warm terracotta & soft sand',
    swatchPrimary: '#c2410c',
    swatchBg: '#faf7f2',
    themeColorMeta: '#c2410c',
    isDark: false
  },
  {
    id: 'harbour',
    name: 'Victoria Harbour',
    subtitle: 'Airline navy & cool mist',
    swatchPrimary: '#1e40af',
    swatchBg: '#f8fafc',
    themeColorMeta: '#1e40af',
    isDark: false
  },
  {
    id: 'luang',
    name: 'Luang Prabang Gold',
    subtitle: 'Forest emerald & warm ivory',
    swatchPrimary: '#065f46',
    swatchBg: '#fbf9f4',
    themeColorMeta: '#065f46',
    isDark: false
  },
  {
    id: 'neon',
    name: 'Hong Kong Neon',
    subtitle: 'Dark mode for night markets & bars',
    swatchPrimary: '#06b6d4',
    swatchBg: '#0b1120',
    themeColorMeta: '#0b1120',
    isDark: true
  }
];

// Intentionally stored per-device in localStorage rather than synced to the
// traveler's Supabase profile so the theme applies synchronously before auth
// loads (no light/dark flash), works offline and in preview mode, and lets a
// traveler use different themes across devices (e.g. dark mode on phone only).
const THEME_STORAGE_KEY = 'asia-2027-theme-v1';

export function getSavedTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (saved && THEME_OPTIONS.some((t) => t.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return 'jade';
}

export function applyTheme(themeId: ThemeId): void {
  const option = THEME_OPTIONS.find((t) => t.id === themeId) ?? THEME_OPTIONS[0];
  document.documentElement.setAttribute('data-theme', option.id);
  document.documentElement.style.colorScheme = option.isDark ? 'dark' : 'light';

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', option.themeColorMeta);
  }

  try {
    localStorage.setItem(THEME_STORAGE_KEY, option.id);
  } catch {
    // Ignore storage errors
  }
}
