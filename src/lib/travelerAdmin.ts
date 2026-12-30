import type { Traveler, TravelerRole } from '../data/types';

export interface NewTravelerInput {
  display_name: string;
  initials: string;
  color: string;
  role: TravelerRole;
  email: string | null;
}

export const TRAVELER_COLOR_PALETTE = [
  '#0f766e',
  '#0d9488',
  '#0284c7',
  '#2563eb',
  '#1d4ed8',
  '#4f46e5',
  '#7c3aed',
  '#9333ea',
  '#059669',
  '#16a34a',
  '#d97706',
  '#e11d48'
] as const;

const VALID_ROLES = new Set<TravelerRole>(['admin', 'editor', 'viewer']);
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export const MAX_TRAVELER_NAME_LENGTH = 60;
export const MAX_TRAVELER_INITIALS_LENGTH = 3;
export const MAX_TRAVELER_EMAIL_LENGTH = 254;

export function deriveTravelerInitials(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/[\s-]+/)
    .map((part) => part.replace(/[^a-zA-Z0-9]/g, ''))
    .filter(Boolean);

  if (parts.length === 0) return '';
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function pickDefaultTravelerColor(existingTravelers: Pick<Traveler, 'color'>[]): string {
  const used = new Set(existingTravelers.map((t) => (t.color ?? '').trim().toLowerCase()));
  const unused = TRAVELER_COLOR_PALETTE.find((hex) => !used.has(hex.toLowerCase()));
  return unused ?? TRAVELER_COLOR_PALETTE[existingTravelers.length % TRAVELER_COLOR_PALETTE.length];
}

export function validateNewTravelerInput(
  input: NewTravelerInput,
  existingTravelers: Pick<Traveler, 'display_name' | 'email'>[]
): { ok: true; value: NewTravelerInput } | { ok: false; error: string } {
  const displayName = input.display_name.trim();
  if (!displayName) {
    return { ok: false, error: 'Traveler name is required.' };
  }
  if (displayName.length > MAX_TRAVELER_NAME_LENGTH) {
    return {
      ok: false,
      error: `Traveler name must be ${MAX_TRAVELER_NAME_LENGTH} characters or fewer.`
    };
  }
  if (CONTROL_CHAR_RE.test(displayName)) {
    return { ok: false, error: 'Traveler name cannot contain control characters.' };
  }

  const normalizedName = displayName.toLowerCase();
  if (existingTravelers.some((t) => t.display_name.trim().toLowerCase() === normalizedName)) {
    return { ok: false, error: `A traveler named "${displayName}" already exists.` };
  }

  const rawInitials = (input.initials.trim() || deriveTravelerInitials(displayName)).toUpperCase();
  if (!rawInitials) {
    return { ok: false, error: 'Initials are required.' };
  }
  if (rawInitials.length > MAX_TRAVELER_INITIALS_LENGTH) {
    return {
      ok: false,
      error: `Initials must be ${MAX_TRAVELER_INITIALS_LENGTH} characters or fewer.`
    };
  }
  if (CONTROL_CHAR_RE.test(rawInitials)) {
    return { ok: false, error: 'Initials cannot contain control characters.' };
  }

  const rawEmail = (input.email ?? '').trim().toLowerCase();
  let email: string | null = null;
  if (rawEmail) {
    if (rawEmail.length > MAX_TRAVELER_EMAIL_LENGTH || !EMAIL_RE.test(rawEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (existingTravelers.some((t) => (t.email ?? '').trim().toLowerCase() === rawEmail)) {
      return { ok: false, error: 'A traveler with that email address already exists.' };
    }
    email = rawEmail;
  }

  const color = input.color.trim();
  const normalizedColor = HEX_COLOR_RE.test(color) ? color.toLowerCase() : TRAVELER_COLOR_PALETTE[0];

  if (!VALID_ROLES.has(input.role)) {
    return { ok: false, error: 'Please select a valid traveler role.' };
  }

  return {
    ok: true,
    value: {
      display_name: displayName,
      initials: rawInitials,
      color: normalizedColor,
      role: input.role,
      email
    }
  };
}

export function formatAddTravelerDbError(
  error: { code?: string; message?: string } | null | undefined
): string {
  const code = error?.code ?? '';
  const raw = error?.message ?? '';
  const msg = raw.toLowerCase();

  if (code === '23505' || msg.includes('duplicate key') || msg.includes('unique constraint')) {
    if (msg.includes('email')) {
      return 'A traveler with that email address already exists.';
    }
    if (msg.includes('display_name')) {
      return 'A traveler with that name already exists.';
    }
    return 'A traveler with those details already exists.';
  }

  if (
    code === '42501' ||
    msg.includes('row-level security') ||
    msg.includes('permission denied')
  ) {
    return 'Only trip admins can add travelers.';
  }

  return raw || 'Failed to add traveler.';
}
