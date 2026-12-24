import { describe, expect, it } from 'vitest';
import {
  formatPasswordError,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePasswordChange,
  validatePasswordValue
} from './passwordValidation';

describe('validatePasswordValue', () => {
  it('accepts valid passwords and rejects control characters, spaces, and bad lengths', () => {
    expect(validatePasswordValue('good-pass-2027')).toBeNull();
    expect(validatePasswordValue('line1\nline2')).toBe(
      'Password cannot contain control characters or line breaks.'
    );
    expect(validatePasswordValue('null\0charpass')).toBe(
      'Password cannot contain control characters or line breaks.'
    );
    expect(validatePasswordValue(' leading123')).toBe('Password cannot start or end with spaces.');
    expect(validatePasswordValue('short')).toBe(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
    );
    expect(validatePasswordValue('x'.repeat(MAX_PASSWORD_LENGTH + 1))).toBe(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
    );
  });
});

describe('validatePasswordChange', () => {
  it('accepts a valid password change', () => {
    expect(
      validatePasswordChange({
        currentPassword: 'old-password-1',
        newPassword: 'new-password-2',
        confirmPassword: 'new-password-2'
      })
    ).toBeNull();
  });

  it('requires current password', () => {
    expect(
      validatePasswordChange({
        currentPassword: '',
        newPassword: 'new-password-2',
        confirmPassword: 'new-password-2'
      })
    ).toBe('Enter your current password.');
  });

  it('rejects leading or trailing spaces in new password', () => {
    expect(
      validatePasswordChange({
        currentPassword: 'old-password-1',
        newPassword: ' new-password-2',
        confirmPassword: ' new-password-2'
      })
    ).toBe('New password cannot start or end with spaces.');

    expect(
      validatePasswordChange({
        currentPassword: 'old-password-1',
        newPassword: 'new-password-2 ',
        confirmPassword: 'new-password-2 '
      })
    ).toBe('New password cannot start or end with spaces.');
  });

  it('enforces minimum and maximum password length', () => {
    expect(
      validatePasswordChange({
        currentPassword: 'old-password-1',
        newPassword: 'a'.repeat(MIN_PASSWORD_LENGTH - 1),
        confirmPassword: 'a'.repeat(MIN_PASSWORD_LENGTH - 1)
      })
    ).toBe(`New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`);

    expect(
      validatePasswordChange({
        currentPassword: 'old-password-1',
        newPassword: 'a'.repeat(MAX_PASSWORD_LENGTH + 1),
        confirmPassword: 'a'.repeat(MAX_PASSWORD_LENGTH + 1)
      })
    ).toBe(`New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`);
  });

  it('rejects reusing the current password', () => {
    expect(
      validatePasswordChange({
        currentPassword: 'same-password-1',
        newPassword: 'same-password-1',
        confirmPassword: 'same-password-1'
      })
    ).toBe('New password must be different from your current password.');
  });

  it('rejects mismatched confirmation', () => {
    expect(
      validatePasswordChange({
        currentPassword: 'old-password-1',
        newPassword: 'new-password-2',
        confirmPassword: 'different-password-3'
      })
    ).toBe('New passwords do not match.');
  });
});

describe('formatPasswordError', () => {
  it('maps invalid credentials during verification to a clear message', () => {
    expect(formatPasswordError('Invalid login credentials', 'verify')).toBe(
      'Current password is incorrect.'
    );
  });

  it('maps rate limit errors during verification', () => {
    expect(formatPasswordError('Email rate limit exceeded', 'verify')).toBe(
      'Too many attempts. Wait a moment and try again.'
    );
  });

  it('maps same-password error during update', () => {
    expect(
      formatPasswordError('New password should be different from the old password.', 'update')
    ).toBe('New password must be different from your current password.');
  });

  it('falls back cleanly on empty messages', () => {
    expect(formatPasswordError(undefined, 'verify')).toBe('Could not verify your current password.');
    expect(formatPasswordError('', 'update')).toBe('Could not update password. Please try again.');
  });
});
