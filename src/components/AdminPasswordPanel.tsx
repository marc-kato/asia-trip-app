import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CloudOff,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  ShieldAlert,
  UserPlus,
  X
} from 'lucide-react';
import type { Traveler, TravelerRole } from '../data/types';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePasswordValue
} from '../lib/passwordValidation';
import { supabase } from '../lib/supabase';
import {
  deriveTravelerInitials,
  MAX_TRAVELER_EMAIL_LENGTH,
  MAX_TRAVELER_INITIALS_LENGTH,
  MAX_TRAVELER_NAME_LENGTH,
  pickDefaultTravelerColor,
  TRAVELER_COLOR_PALETTE,
  validateNewTravelerInput,
  type NewTravelerInput
} from '../lib/travelerAdmin';

interface AdminPasswordPanelProps {
  travelers: Traveler[];
  currentTravelerId: number;
  useRemote: boolean;
  isOnline: boolean;
  onAddTraveler: (
    input: NewTravelerInput
  ) => Promise<{ traveler: Traveler | null; error: string | null }>;
  onChangeRole: (travelerId: number, role: TravelerRole) => Promise<string | null>;
}

async function invokeAdminSetPassword(
  travelerId: number,
  password: string
): Promise<{ ok: true; action?: string } | { ok: false; error: string }> {
  if (!supabase) {
    return { ok: false, error: 'Sign in with live sync to set passwords.' };
  }

  try {
    const { data, error } = await supabase.functions.invoke('admin-set-password', {
      body: { travelerId, password }
    });

    if (error) {
      let detailedMsg = 'Could not update password. Please try again.';
      try {
        const ctx = (error as { context?: Response }).context;
        if (ctx) {
          const body = (await ctx.json().catch(() => null)) as
            | { error?: string; message?: string }
            | null;
          const serverMsg = body?.error || body?.message;
          if (serverMsg) {
            detailedMsg = serverMsg;
          } else if (ctx.status === 401 || ctx.status === 403) {
            detailedMsg = 'Session expired or admin permission denied. Sign in again and retry.';
          }
        }
      } catch {
        // fall back to generic message
      }

      return {
        ok: false,
        error: error.message.includes('Failed to send')
          ? 'Password service is unreachable right now. Check your connection or function deployment.'
          : detailedMsg
      };
    }

    const res = data as { ok?: boolean; action?: string; error?: string } | null;
    if (res?.error) {
      return { ok: false, error: res.error };
    }

    return { ok: true, action: res?.action };
  } catch {
    return { ok: false, error: 'Unexpected error updating password.' };
  }
}

export function AdminPasswordPanel({
  travelers,
  currentTravelerId,
  useRemote,
  isOnline,
  onAddTraveler,
  onChangeRole
}: AdminPasswordPanelProps) {
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPasswordIds, setSavingPasswordIds] = useState<Record<number, boolean>>({});
  const [savingRoleIds, setSavingRoleIds] = useState<Record<number, boolean>>({});
  const [feedback, setFeedback] = useState<Record<number, { ok: boolean; msg: string }>>({});

  // Add Traveler form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newInitials, setNewInitials] = useState('');
  const [initialsEdited, setInitialsEdited] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<TravelerRole>('editor');
  const [newColor, setNewColor] = useState<string>(() => pickDefaultTravelerColor(travelers));
  const [newInitialPassword, setNewInitialPassword] = useState('');
  const [addingTraveler, setAddingTraveler] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  function openAddForm() {
    setNewName('');
    setNewInitials('');
    setInitialsEdited(false);
    setNewEmail('');
    setNewRole('editor');
    setNewColor(pickDefaultTravelerColor(travelers));
    setNewInitialPassword('');
    setAddError(null);
    setShowAddForm(true);
  }

  function closeAddForm() {
    setShowAddForm(false);
    setAddError(null);
  }

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    setAddError(null);

    if (useRemote && !isOnline) {
      setAddError('You need an internet connection to add a traveler.');
      return;
    }

    const validated = validateNewTravelerInput(
      {
        display_name: newName,
        initials: newInitials,
        color: newColor,
        role: newRole,
        email: newEmail.trim() || null
      },
      travelers
    );

    if (!validated.ok) {
      setAddError(validated.error);
      return;
    }

    const shouldSetPassword = Boolean(useRemote && validated.value.email && newInitialPassword);
    if (shouldSetPassword) {
      const pwErr = validatePasswordValue(newInitialPassword, 'Initial password');
      if (pwErr) {
        setAddError(pwErr);
        return;
      }
    }

    setAddingTraveler(true);
    try {
      const { traveler: created, error } = await onAddTraveler(validated.value);
      if (error || !created) {
        setAddError(error ?? 'Could not add traveler. Please try again.');
        return;
      }

      const passwordToSet = shouldSetPassword ? newInitialPassword : '';
      closeAddForm();

      if (passwordToSet && useRemote && supabase) {
        setSavingPasswordIds((prev) => ({ ...prev, [created.id]: true }));
        const pwRes = await invokeAdminSetPassword(created.id, passwordToSet);
        setSavingPasswordIds((prev) => {
          const copy = { ...prev };
          delete copy[created.id];
          return copy;
        });

        if (pwRes.ok) {
          setFeedback((prev) => ({
            ...prev,
            [created.id]: {
              ok: true,
              msg: 'Traveler added & login account created!'
            }
          }));
        } else {
          setFeedback((prev) => ({
            ...prev,
            [created.id]: {
              ok: false,
              msg: `Traveler added, but password failed: ${pwRes.error}`
            }
          }));
        }
      } else {
        setFeedback((prev) => ({
          ...prev,
          [created.id]: {
            ok: true,
            msg: created.email
              ? 'Traveler added! Set a password below to enable sign-in.'
              : 'Traveler added to the trip roster.'
          }
        }));
      }
    } catch {
      setAddError('Unexpected error adding traveler. Please try again.');
    } finally {
      setAddingTraveler(false);
    }
  }

  async function handleRoleChange(traveler: Traveler, nextRole: TravelerRole) {
    if (traveler.role === nextRole) return;
    if (
      !window.confirm(
        `Change ${traveler.display_name}'s role from "${traveler.role}" to "${nextRole}"?`
      )
    ) {
      return;
    }

    setSavingRoleIds((prev) => ({ ...prev, [traveler.id]: true }));
    setFeedback((prev) => {
      const copy = { ...prev };
      delete copy[traveler.id];
      return copy;
    });

    try {
      const err = await onChangeRole(traveler.id, nextRole);
      if (err) {
        setFeedback((prev) => ({ ...prev, [traveler.id]: { ok: false, msg: err } }));
      } else {
        setFeedback((prev) => ({
          ...prev,
          [traveler.id]: { ok: true, msg: `Role updated to ${nextRole}.` }
        }));
      }
    } catch {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: 'Could not update role. Please try again.' }
      }));
    } finally {
      setSavingRoleIds((prev) => {
        const copy = { ...prev };
        delete copy[traveler.id];
        return copy;
      });
    }
  }

  async function handleSetPassword(traveler: Traveler) {
    const pw = passwords[traveler.id] ?? '';
    const validationErr = validatePasswordValue(pw, 'Password');
    if (validationErr) {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: validationErr }
      }));
      return;
    }

    if (!useRemote || !supabase) {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: 'Sign in with live sync to set passwords.' }
      }));
      return;
    }

    if (!isOnline) {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: 'You need internet to update passwords.' }
      }));
      return;
    }

    setSavingPasswordIds((prev) => ({ ...prev, [traveler.id]: true }));
    setFeedback((prev) => {
      const copy = { ...prev };
      delete copy[traveler.id];
      return copy;
    });

    try {
      const res = await invokeAdminSetPassword(traveler.id, pw);
      if (!res.ok) {
        setFeedback((prev) => ({
          ...prev,
          [traveler.id]: { ok: false, msg: res.error }
        }));
        return;
      }

      setPasswords((prev) => ({ ...prev, [traveler.id]: '' }));
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: {
          ok: true,
          msg: res.action === 'created' ? 'Account created & password set!' : 'Password updated!'
        }
      }));
    } finally {
      setSavingPasswordIds((prev) => {
        const copy = { ...prev };
        delete copy[traveler.id];
        return copy;
      });
    }
  }

  const previewInitials =
    (newInitials.trim() || deriveTravelerInitials(newName) || '?').toUpperCase();

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
          <ShieldAlert className="w-4 h-4 text-teal-700" />
          Admin: Travelers &amp; Passwords
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => (showAddForm ? closeAddForm() : openAddForm())}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
              showAddForm
                ? 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                : 'bg-teal-700 text-white hover:bg-teal-800'
            }`}
          >
            {showAddForm ? <X className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
            {showAddForm ? 'Close' : 'Add Traveler'}
          </button>
          <button
            type="button"
            onClick={() => setShowPasswords((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
          >
            {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showPasswords ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>

      {/* Add Traveler Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddSubmit}
          className="bg-white border border-teal-200 rounded-2xl p-3.5 space-y-3 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-teal-700" />
              New Traveler
            </h3>
            <span className="text-[11px] text-slate-500">Added to group roster immediately</span>
          </div>

          {useRemote && !isOnline && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
              <CloudOff className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span>You&apos;re offline. Reconnect to add a traveler.</span>
            </div>
          )}

          {/* Avatar preview + Name + Initials */}
          <div className="flex items-end gap-2.5">
            <div
              className="w-9 h-9 rounded-xl text-white text-xs font-bold flex items-center justify-center shrink-0 shadow-2xs"
              style={{ backgroundColor: newColor }}
              aria-hidden="true"
            >
              {previewInitials}
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <label htmlFor="admin-add-name" className="text-xs font-semibold text-slate-700">
                Name
              </label>
              <input
                id="admin-add-name"
                type="text"
                required
                maxLength={MAX_TRAVELER_NAME_LENGTH}
                disabled={addingTraveler}
                value={newName}
                onChange={(e) => {
                  const next = e.target.value;
                  setNewName(next);
                  if (!initialsEdited) {
                    setNewInitials(deriveTravelerInitials(next));
                  }
                  if (addError) setAddError(null);
                }}
                placeholder="e.g. Kenji"
                className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
              />
            </div>
            <div className="w-18 shrink-0 space-y-1">
              <label htmlFor="admin-add-initials" className="text-xs font-semibold text-slate-700">
                Initials
              </label>
              <input
                id="admin-add-initials"
                type="text"
                required
                maxLength={MAX_TRAVELER_INITIALS_LENGTH}
                disabled={addingTraveler}
                value={newInitials}
                onChange={(e) => {
                  setInitialsEdited(true);
                  setNewInitials(e.target.value.toUpperCase());
                  if (addError) setAddError(null);
                }}
                placeholder="KJ"
                className="w-full px-2 py-1.5 text-center uppercase font-semibold text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
              />
            </div>
          </div>

          {/* Email + Role */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2 space-y-1">
              <label htmlFor="admin-add-email" className="text-xs font-semibold text-slate-700">
                Login Email <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <div className="relative">
                <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="admin-add-email"
                  type="email"
                  autoComplete="off"
                  maxLength={MAX_TRAVELER_EMAIL_LENGTH}
                  disabled={addingTraveler}
                  value={newEmail}
                  onChange={(e) => {
                    setNewEmail(e.target.value);
                    if (addError) setAddError(null);
                  }}
                  placeholder="traveler@example.com"
                  className="w-full pl-8 pr-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="admin-add-role" className="text-xs font-semibold text-slate-700">
                Role
              </label>
              <select
                id="admin-add-role"
                disabled={addingTraveler}
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as TravelerRole)}
                className="w-full px-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 font-semibold text-slate-700 capitalize focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>

          {/* Avatar Color Swatches */}
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-700 block">Badge Color</span>
            <div className="flex flex-wrap gap-1.5">
              {TRAVELER_COLOR_PALETTE.map((hex) => {
                const selected = newColor.toLowerCase() === hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    disabled={addingTraveler}
                    aria-label={`Select badge color ${hex}`}
                    aria-pressed={selected}
                    onClick={() => setNewColor(hex)}
                    style={{ backgroundColor: hex }}
                    className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-slate-800 scale-105'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5 text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional Initial Password (only when email is entered in live sync mode) */}
          {useRemote && newEmail.trim().length > 0 && (
            <div className="space-y-1">
              <label htmlFor="admin-add-password" className="text-xs font-semibold text-slate-700">
                Initial Password <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="admin-add-password"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  maxLength={MAX_PASSWORD_LENGTH}
                  disabled={addingTraveler || !isOnline}
                  value={newInitialPassword}
                  onChange={(e) => {
                    setNewInitialPassword(e.target.value);
                    if (addError) setAddError(null);
                  }}
                  placeholder={`Set now (min ${MIN_PASSWORD_LENGTH} chars) or leave blank`}
                  className="w-full pl-8 pr-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Creates &amp; confirms their login immediately. Leave blank to set a password later.
              </p>
            </div>
          )}

          {addError && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700 flex items-start gap-1.5 leading-snug"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{addError}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={addingTraveler}
              onClick={closeAddForm}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={addingTraveler || (useRemote && !isOnline) || !newName.trim()}
              className="px-3.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
            >
              {addingTraveler ? 'Adding…' : 'Add Traveler'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
        <div className="px-4 py-2.5 bg-teal-50/60 text-[11px] text-teal-900 leading-relaxed">
          <strong>Admin only.</strong> Add travelers, manage roles (<code>admin</code>,{' '}
          <code>editor</code>, <code>viewer</code>), and create or reset login passwords.
        </div>

        {travelers.map((t) => {
          const status = feedback[t.id];
          const isSavingPw = Boolean(savingPasswordIds[t.id]);
          const isSavingRole = Boolean(savingRoleIds[t.id]);
          const isSelf = t.id === currentTravelerId;

          return (
            <div key={t.id} className="p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-8 h-8 rounded-xl text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-2xs"
                    style={{ backgroundColor: t.color || '#0f766e' }}
                    aria-hidden="true"
                  >
                    {t.initials}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <span className="truncate">{t.display_name}</span>
                      {isSelf && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold shrink-0">
                          You
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 truncate">
                      {t.email ?? 'No login email'}
                    </div>
                  </div>
                </div>

                <select
                  aria-label={`Role for ${t.display_name}`}
                  value={t.role}
                  disabled={isSelf || isSavingRole}
                  title={isSelf ? 'Cannot change your own admin role' : 'Change traveler role'}
                  onChange={(e) => handleRoleChange(t, e.target.value as TravelerRole)}
                  className="text-xs rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700 capitalize disabled:opacity-60"
                >
                  <option value="admin">Admin</option>
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
              </div>

              {t.email && (
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPasswords ? 'text' : 'password'}
                      autoComplete="new-password"
                      maxLength={MAX_PASSWORD_LENGTH}
                      aria-label={`New password for ${t.display_name}`}
                      value={passwords[t.id] ?? ''}
                      onChange={(e) =>
                        setPasswords((prev) => ({ ...prev, [t.id]: e.target.value }))
                      }
                      placeholder={`New password (min ${MIN_PASSWORD_LENGTH} chars)`}
                      className="w-full pl-8 pr-2.5 py-1.5 text-base sm:text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isSavingPw || (passwords[t.id] ?? '').length < MIN_PASSWORD_LENGTH}
                    onClick={() => handleSetPassword(t)}
                    className="px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 transition disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
                  >
                    {isSavingPw ? 'Saving…' : 'Set Password'}
                  </button>
                </div>
              )}

              {status && (
                <p
                  role={status.ok ? 'status' : 'alert'}
                  className={`text-xs flex items-center gap-1 ${
                    status.ok ? 'text-emerald-700 font-medium' : 'text-red-600'
                  }`}
                >
                  {status.ok && <Check className="w-3.5 h-3.5 shrink-0" />}
                  {status.msg}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
