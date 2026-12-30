import { describe, expect, it } from 'vitest';
import {
  deriveTravelerInitials,
  formatAddTravelerDbError,
  pickDefaultTravelerColor,
  TRAVELER_COLOR_PALETTE,
  validateNewTravelerInput
} from './travelerAdmin';

describe('travelerAdmin helpers', () => {
  it('derives initials from single and multi-word names', () => {
    expect(deriveTravelerInitials('Kenji')).toBe('KE');
    expect(deriveTravelerInitials('Marc Kato')).toBe('MK');
    expect(deriveTravelerInitials('Mary Jane Watson')).toBe('MW');
    expect(deriveTravelerInitials('Jean-Luc')).toBe('JL');
    expect(deriveTravelerInitials('A')).toBe('A');
    expect(deriveTravelerInitials('   ')).toBe('');
  });

  it('picks an unused palette color before cycling', () => {
    expect(pickDefaultTravelerColor([])).toBe(TRAVELER_COLOR_PALETTE[0]);
    expect(pickDefaultTravelerColor([{ color: TRAVELER_COLOR_PALETTE[0] }])).toBe(
      TRAVELER_COLOR_PALETTE[1]
    );
    const allUsed = TRAVELER_COLOR_PALETTE.map((color) => ({ color }));
    expect(pickDefaultTravelerColor(allUsed)).toBe(TRAVELER_COLOR_PALETTE[0]);
  });

  it('validates and normalizes a valid traveler input', () => {
    const res = validateNewTravelerInput(
      {
        display_name: '  Kenji Sato  ',
        initials: '',
        color: '#2563EB',
        role: 'editor',
        email: '  Kenji@Example.COM '
      },
      [{ display_name: 'Marc', email: 'marc@example.com' }]
    );

    expect(res).toEqual({
      ok: true,
      value: {
        display_name: 'Kenji Sato',
        initials: 'KS',
        color: '#2563eb',
        role: 'editor',
        email: 'kenji@example.com'
      }
    });
  });

  it('allows null/blank email for non-login travelers', () => {
    const res = validateNewTravelerInput(
      {
        display_name: 'Nora',
        initials: 'nr',
        color: '#0f766e',
        role: 'viewer',
        email: '   '
      },
      []
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.email).toBeNull();
      expect(res.value.initials).toBe('NR');
    }
  });

  it('rejects duplicate names, duplicate emails, invalid emails, and overly long initials', () => {
    const existing = [{ display_name: 'Marc', email: 'marc@example.com' }];

    expect(
      validateNewTravelerInput(
        { display_name: 'marc', initials: 'MK', color: '#0f766e', role: 'editor', email: null },
        existing
      ).ok
    ).toBe(false);

    expect(
      validateNewTravelerInput(
        {
          display_name: 'Chris',
          initials: 'CH',
          color: '#0f766e',
          role: 'editor',
          email: 'MARC@example.com'
        },
        existing
      ).ok
    ).toBe(false);

    expect(
      validateNewTravelerInput(
        {
          display_name: 'Chris',
          initials: 'CH',
          color: '#0f766e',
          role: 'editor',
          email: 'not-an-email'
        },
        existing
      ).ok
    ).toBe(false);

    expect(
      validateNewTravelerInput(
        {
          display_name: 'Chris',
          initials: 'CHRIS',
          color: '#0f766e',
          role: 'editor',
          email: null
        },
        existing
      ).ok
    ).toBe(false);
  });

  it('formats Postgres unique and RLS errors into friendly messages', () => {
    expect(
      formatAddTravelerDbError({
        code: '23505',
        message: 'duplicate key value violates unique constraint "travelers_display_name_key"'
      })
    ).toBe('A traveler with that name already exists.');

    expect(
      formatAddTravelerDbError({
        code: '23505',
        message: 'duplicate key value violates unique constraint "travelers_lower_email_uidx"'
      })
    ).toBe('A traveler with that email address already exists.');

    expect(
      formatAddTravelerDbError({
        code: '42501',
        message: 'new row violates row-level security policy for table "travelers"'
      })
    ).toBe('Only trip admins can add travelers.');
  });
});
