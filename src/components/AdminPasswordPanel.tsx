import { useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react';
import type { Traveler, TravelerRole } from '../data/types';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  validatePasswordValue
} from '../lib/passwordValidation';
import { supabase } from '../lib/supabase';

interface AdminPasswordPanelProps {
  travelers: Traveler[];
  currentTravelerId: number;
  useRemote: boolean;
  isOnline: boolean;
  onChangeRole: (travelerId: number, role: TravelerRole) => Promise<string | null>;
}

export function AdminPasswordPanel({
  travelers,
  currentTravelerId,
  useRemote,
  isOnline,
  onChangeRole
}: AdminPasswordPanelProps) {
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPasswordIds, setSavingPasswordIds] = useState<Record<number, boolean>>({});
  const [savingRoleIds, setSavingRoleIds] = useState<Record<number, boolean>>({});
  const [feedback, setFeedback] = useState<Record<number, { ok: boolean; msg: string }>>({});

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
      const { data, error } = await supabase.functions.invoke('admin-set-password', {
        body: { travelerId: traveler.id, password: pw }
      });

      if (error) {
        let detailedMsg = 'Could not update password. Please try again.';
        try {
          const ctx = (error as { context?: Response }).context;
          if (ctx) {
            const body = (await ctx.json().catch(() => null)) as { error?: string; message?: string } | null;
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

        setFeedback((prev) => ({
          ...prev,
          [traveler.id]: {
            ok: false,
            msg: error.message.includes('Failed to send')
              ? 'Password service is unreachable right now. Check your connection or function deployment.'
              : detailedMsg
          }
        }));
        return;
      }

      const res = data as { ok?: boolean; action?: string; error?: string } | null;
      if (res?.error) {
        setFeedback((prev) => ({
          ...prev,
          [traveler.id]: { ok: false, msg: res.error! }
        }));
        return;
      }

      setPasswords((prev) => ({ ...prev, [traveler.id]: '' }));
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: {
          ok: true,
          msg: res?.action === 'created' ? 'Account created & password set!' : 'Password updated!'
        }
      }));
    } catch {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: 'Unexpected error updating password.' }
      }));
    } finally {
      setSavingPasswordIds((prev) => {
        const copy = { ...prev };
        delete copy[traveler.id];
        return copy;
      });
    }
  }

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
          <ShieldAlert className="w-4 h-4 text-teal-700" />
          Admin: Roles &amp; Passwords
        </h2>
        <button
          type="button"
          onClick={() => setShowPasswords((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
        >
          {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {showPasswords ? 'Hide' : 'Show'}
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-2xs">
        <div className="px-4 py-2.5 bg-teal-50/60 text-[11px] text-teal-900 leading-relaxed">
          <strong>Admin only.</strong> Manage traveler roles (<code>admin</code>, <code>editor</code>, <code>viewer</code>) and create or reset login passwords.
        </div>

        {travelers.map((t) => {
          const status = feedback[t.id];
          const isSavingPw = Boolean(savingPasswordIds[t.id]);
          const isSavingRole = Boolean(savingRoleIds[t.id]);
          const isSelf = t.id === currentTravelerId;

          return (
            <div key={t.id} className="p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <span>{t.display_name}</span>
                    {isSelf && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                        You
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 truncate">{t.email ?? 'No login email'}</div>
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
                      onChange={(e) => setPasswords((prev) => ({ ...prev, [t.id]: e.target.value }))}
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
                  {status.ok && <Check className="w-3.5 h-3.5" />}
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
