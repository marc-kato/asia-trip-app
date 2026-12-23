export interface PasswordChangeInput {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export function validatePasswordChange({
  currentPassword,
  newPassword,
  confirmPassword
}: PasswordChangeInput): string | null {
  if (!currentPassword) {
    return 'Enter your current password.';
  }
  if (newPassword !== newPassword.trim()) {
    return 'New password cannot start or end with spaces.';
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
    return `New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (newPassword === currentPassword) {
    return 'New password must be different from your current password.';
  }
  if (confirmPassword !== newPassword) {
    return 'New passwords do not match.';
  }
  return null;
}

export function formatPasswordError(message: string | undefined, phase: 'verify' | 'update'): string {
  const normalized = (message ?? '').trim();
  const lower = normalized.toLowerCase();

  if (phase === 'verify') {
    if (lower.includes('invalid login credentials') || lower.includes('invalid credentials')) {
      return 'Current password is incorrect.';
    }
    if (lower.includes('too many requests') || lower.includes('rate limit')) {
      return 'Too many attempts. Wait a moment and try again.';
    }
    return normalized || 'Could not verify your current password.';
  }

  if (lower.includes('different from the old password') || lower.includes('same password')) {
    return 'New password must be different from your current password.';
  }
  if (lower.includes('reauthentication')) {
    return 'Please sign out and sign back in, then try changing your password again.';
  }
  return normalized || 'Could not update password. Please try again.';
}
