import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  CloudOff,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  Palette,
  ShieldAlert,
  ShieldCheck,
  Sun,
  User,
  X
} from 'lucide-react';
import type { Traveler, TravelerRole } from '../data/types';
import {
  formatPasswordError,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePasswordChange
} from '../lib/passwordValidation';
import { supabase } from '../lib/supabase';
import { THEME_OPTIONS, type ThemeId } from '../lib/theme';
import type { NewTravelerInput } from '../lib/travelerAdmin';
import { AdminPasswordPanel } from './AdminPasswordPanel';
import { ModalShell } from './ModalShell';

interface AccountModalProps {
  traveler: Traveler;
  travelers: Traveler[];
  accountEmail: string | null;
  previewMode: boolean;
  useRemote: boolean;
  hasLiveSession: boolean;
  isOnline: boolean;
  pendingCount: number;
  currentTheme: ThemeId;
  onSelectTheme: (themeId: ThemeId) => void;
  onAddTraveler: (
    input: NewTravelerInput
  ) => Promise<{ traveler: Traveler | null; error: string | null }>;
  onChangeTravelerRole: (travelerId: number, role: TravelerRole) => Promise<string | null>;
  onSignOut: () => void | Promise<void>;
  onPasswordUpdated?: () => void;
  onClose: () => void;
}

export function AccountModal({
  traveler,
  travelers,
  accountEmail,
  previewMode,
  useRemote,
  hasLiveSession,
  isOnline,
  pendingCount,
  currentTheme,
  onSelectTheme,
  onAddTraveler,
  onChangeTravelerRole,
  onSignOut,
  onPasswordUpdated,
  onClose
}: AccountModalProps) {
  const [activeTab, setActiveTab] = useState<'account' | 'admin'>('account');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const normalizedEmail = (accountEmail ?? traveler.email ?? '').trim().toLowerCase();
  const canChangePassword = Boolean(!previewMode && hasLiveSession && supabase && normalizedEmail);
  const activeThemeOption = THEME_OPTIONS.find((t) => t.id === currentTheme) ?? THEME_OPTIONS[0];

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!canChangePassword || !supabase) {
      setError('Sign in while online to change your password.');
      return;
    }

    if (!isOnline) {
      setError('You need an internet connection to update your password.');
      return;
    }

    const validationError = validatePasswordChange({
      currentPassword,
      newPassword,
      confirmPassword
    });
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    try {
      // Re-verify the user's current password before applying the change
      const { error: verifyErr } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: currentPassword
      });
      if (verifyErr) {
        setError(formatPasswordError(verifyErr.message, 'verify'));
        return;
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword
      });
      if (updateErr) {
        setError(formatPasswordError(updateErr.message, 'update'));
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswords(false);
      setSuccess('Password updated! Use your new password next time you sign in.');
      onPasswordUpdated?.();
    } catch {
      setError('Could not reach the authentication server. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOutClick() {
    if (!previewMode && pendingCount > 0) {
      const confirmed = window.confirm(
        `You have ${pendingCount} unsynced offline ${pendingCount === 1 ? 'change' : 'changes'}. Signing out will clear local cached data. Sign out anyway?`
      );
      if (!confirmed) return;
    }

    setSigningOut(true);
    try {
      await onSignOut();
      onClose();
    } finally {
      setSigningOut(false);
    }
  }

  const submitDisabled =
    saving ||
    !isOnline ||
    !currentPassword ||
    newPassword.length < MIN_PASSWORD_LENGTH ||
    confirmPassword.length < MIN_PASSWORD_LENGTH;

  const isAdmin = traveler.role === 'admin';
  const resolvedTab = isAdmin ? activeTab : 'account';

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel="Account Settings"
      maxWidthClass={isAdmin ? 'sm:max-w-md' : 'sm:max-w-sm'}
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          {resolvedTab === 'admin' ? (
            <ShieldAlert className="w-4 h-4 text-teal-700" />
          ) : (
            <User className="w-4 h-4 text-teal-700" />
          )}
          {resolvedTab === 'admin' ? 'Admin' : 'Account'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close account modal"
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Admin Tab Switcher */}
      {isAdmin && (
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/70 shrink-0">
          <div
            role="tablist"
            aria-label="Account sections"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'account'}
              onClick={() => setActiveTab('account')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition ${
                resolvedTab === 'account'
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="w-3.5 h-3.5" />
              My Account
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'admin'}
              onClick={() => setActiveTab('admin')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition ${
                resolvedTab === 'admin'
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Admin
            </button>
          </div>
        </div>
      )}

      {/* Body */}
      <div className="overflow-y-auto p-4 space-y-4">
        {resolvedTab === 'admin' ? (
          <AdminPasswordPanel
            travelers={travelers}
            currentTravelerId={traveler.id}
            useRemote={useRemote}
            isOnline={isOnline}
            onAddTraveler={onAddTraveler}
            onChangeRole={onChangeTravelerRole}
          />
        ) : (
          <>
        {/* Traveler Profile Summary */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center gap-3">
          <div
            className="w-11 h-11 rounded-2xl text-white text-sm font-bold flex items-center justify-center shrink-0 shadow-2xs"
            style={{ backgroundColor: traveler.color || '#0f766e' }}
            aria-hidden="true"
          >
            {traveler.initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-sm font-bold text-slate-900 truncate">
                {traveler.display_name}
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-700 font-semibold capitalize">
                {traveler.role}
              </span>
              {previewMode && (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                  Preview
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {normalizedEmail || 'No login email configured'}
            </p>
            <p className="text-[11px] text-slate-500 leading-snug mt-1">
              {traveler.role === 'admin'
                ? 'Can manage traveler roles, passwords, and all trip plans.'
                : traveler.role === 'editor'
                  ? 'Can add & edit plans, stays, flights, transit, and checklists.'
                  : 'Can view everything, RSVP, check in on the map, and update your own checklists.'}
            </p>
          </div>
        </div>

        {/* App Theme Section (saved per-device in localStorage; see src/lib/theme.ts) */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-teal-700" />
              App Theme
            </h3>
            <span className="text-[11px] font-medium text-slate-500 truncate">
              {activeThemeOption.name}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="App theme">
            {THEME_OPTIONS.map((t) => {
              const active = t.id === currentTheme;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={t.subtitle}
                  onClick={() => onSelectTheme(t.id)}
                  className={`relative text-left px-2.5 py-2 rounded-2xl border flex items-center gap-2 transition ${
                    active
                      ? 'border-teal-700 bg-teal-50/60 ring-1 ring-teal-700'
                      : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                  }`}
                >
                  <div
                    className="w-8 h-8 rounded-xl border border-slate-300/70 flex items-center justify-center shrink-0 shadow-2xs"
                    style={{ backgroundColor: t.swatchBg }}
                    aria-hidden="true"
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full inline-block"
                      style={{ backgroundColor: t.swatchPrimary }}
                    />
                  </div>
                  <div className="min-w-0 flex-1 pr-3">
                    <div className="text-xs font-bold text-slate-900 leading-tight">
                      {t.name}
                    </div>
                    <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                      {t.isDark ? (
                        <>
                          <Moon className="w-2.5 h-2.5 text-teal-700 shrink-0" />
                          <span>Dark</span>
                        </>
                      ) : (
                        <>
                          <Sun className="w-2.5 h-2.5 text-amber-700 opacity-75 shrink-0" />
                          <span>Light</span>
                        </>
                      )}
                    </div>
                  </div>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-teal-700 text-white flex items-center justify-center"
                    >
                      <Check className="w-2.5 h-2.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="text-[11px] text-slate-500 text-center leading-snug">
            {activeThemeOption.subtitle} · Saved on this device.
          </p>
        </section>

        {/* Change Password Section (collapsible to keep Account modal compact on mobile) */}
        <section className="space-y-2.5">
          <button
            type="button"
            onClick={() => setPasswordOpen((v) => !v)}
            aria-expanded={passwordOpen}
            aria-controls="account-password-panel"
            className="w-full rounded-2xl border border-slate-200 bg-slate-50/70 hover:border-slate-300 px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition"
          >
            <span className="flex items-center gap-2 min-w-0">
              <KeyRound className="w-4 h-4 text-teal-700 shrink-0" />
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-900">Change Password</span>
                <span className="block text-[11px] text-slate-500 truncate">
                  {previewMode
                    ? 'Unavailable in Local Preview Mode'
                    : !hasLiveSession || !supabase
                      ? 'Reconnect online to update'
                      : 'Update your sign-in password'}
                </span>
              </span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                passwordOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {passwordOpen && (
            <div id="account-password-panel" className="space-y-2">
              {previewMode ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 leading-relaxed">
                  Password changes aren&apos;t available in Local Preview Mode. Sign in with your traveler account to update your password.
                </div>
              ) : !hasLiveSession || !supabase ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2 leading-relaxed">
                  <CloudOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>Connect to the internet and sync your session to change your password.</span>
                </div>
              ) : !normalizedEmail ? (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 leading-relaxed">
                  No login email is linked to this traveler profile. Ask your trip admin for help.
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-3">
                  {/* Hidden username field so password managers associate updates with this account */}
                  <input
                    type="email"
                    name="username"
                    autoComplete="username"
                    value={normalizedEmail}
                    readOnly
                    tabIndex={-1}
                    aria-hidden="true"
                    className="sr-only"
                  />

                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => setShowPasswords((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
                    >
                      {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {showPasswords ? 'Hide passwords' : 'Show passwords'}
                    </button>
                  </div>

                  {!isOnline && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
                      <CloudOff className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                      <span>You&apos;re offline. Reconnect to update your password.</span>
                    </div>
                  )}

                  <div className="space-y-1">
                    <label htmlFor="account-current-password" className="text-xs font-semibold text-slate-700">
                      Current Password
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="account-current-password"
                        type={showPasswords ? 'text' : 'password'}
                        autoComplete="current-password"
                        disabled={saving || !isOnline}
                        required
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          if (error) setError(null);
                          if (success) setSuccess(null);
                        }}
                        placeholder="Enter current password"
                        className="w-full pl-8 pr-3 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="account-new-password" className="text-xs font-semibold text-slate-700">
                      New Password
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="account-new-password"
                        type={showPasswords ? 'text' : 'password'}
                        autoComplete="new-password"
                        disabled={saving || !isOnline}
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        maxLength={MAX_PASSWORD_LENGTH}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (error) setError(null);
                          if (success) setSuccess(null);
                        }}
                        placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                        className="w-full pl-8 pr-3 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="account-confirm-password" className="text-xs font-semibold text-slate-700">
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="account-confirm-password"
                        type={showPasswords ? 'text' : 'password'}
                        autoComplete="new-password"
                        disabled={saving || !isOnline}
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        maxLength={MAX_PASSWORD_LENGTH}
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (error) setError(null);
                          if (success) setSuccess(null);
                        }}
                        placeholder="Re-enter new password"
                        className="w-full pl-8 pr-3 py-2 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-start gap-1.5 leading-snug"
                    >
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                  )}

                  {success && (
                    <div
                      role="status"
                      className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700 font-medium flex items-start gap-1.5 leading-snug"
                    >
                      <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{success}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitDisabled}
                    className="w-full py-2.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
                  >
                    {saving ? 'Updating Password…' : 'Update Password'}
                  </button>

                  <p className="text-[11px] text-slate-500 flex items-center gap-1.5 justify-center">
                    <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    Stored securely by Supabase Auth (never in trip tables)
                  </p>
                </form>
              )}
            </div>
          )}
        </section>

        {/* Sign Out */}
        <div className="pt-2 border-t border-slate-200 space-y-2">
          {!previewMode && pendingCount > 0 && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-snug">
              You have {pendingCount} unsynced offline {pendingCount === 1 ? 'change' : 'changes'}. Reconnect to sync before signing out.
            </p>
          )}
          <button
            type="button"
            disabled={signingOut}
            onClick={handleSignOutClick}
            className="w-full py-2.5 px-4 rounded-xl border border-red-200 bg-red-50 text-red-700 hover:opacity-90 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
          >
            <LogOut className="w-3.5 h-3.5" />
            {signingOut ? 'Signing out…' : previewMode ? 'Exit Preview Mode' : 'Sign Out'}
          </button>
        </div>
          </>
        )}
      </div>
    </ModalShell>
  );
}
