import { useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react';
import type { Traveler, TravelerRole } from '../data/types';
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
  const [savingPasswordId, setSavingPasswordId] = useState<number | null>(null);
  const [savingRoleId, setSavingRoleId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Record<number, { ok: boolean; msg: string }>>({});

  async function handleRoleChange(traveler: Traveler, nextRole: TravelerRole) {
    if (traveler.role === nextRole) return;
    setSavingRoleId(traveler.id);
    setFeedback((prev) => {
      const copy = { ...prev };
      delete copy[traveler.id];
      return copy;
    });

    const err = await onChangeRole(traveler.id, nextRole);
    setSavingRoleId(null);

    if (err) {
      setFeedback((prev) => ({ ...prev, [traveler.id]: { ok: false, msg: err } }));
    } else {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: true, msg: `Role updated to ${nextRole}.` }
      }));
    }
  }

  async function handleSetPassword(traveler: Traveler) {
    const pw = (passwords[traveler.id] ?? '').trim();
    if (pw.length < 6) {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: 'Password must be at least 6 characters.' }
      }));
      return;
    }

    if (!useRemote || !supabase) {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: { ok: false, msg: 'Sign in with live Supabase to set passwords.' }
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

    setSavingPasswordId(traveler.id);
    setFeedback((prev) => {
      const copy = { ...prev };
      delete copy[traveler.id];
      return copy;
    });

    const { data, error } = await supabase.functions.invoke('admin-set-password', {
      body: { travelerId: traveler.id, password: pw }
    });

    setSavingPasswordId(null);

    if (error) {
      let detailedMsg = error.message;
      try {
        const ctx = (error as { context?: Response }).context;
        if (ctx) {
          const status = ctx.status;
          const body = (await ctx.json().catch(() => null)) as { error?: string; message?: string } | null;
          const serverMsg = body?.error || body?.message;
          if (serverMsg) {
            detailedMsg = `${status}: ${serverMsg}`;
          } else if (status === 401) {
            detailedMsg = '401 Unauthorized — turn OFF "Verify JWT with legacy secret" in Edge Function Details, then retry.';
          } else {
            detailedMsg = `HTTP ${status}: ${error.message}`;
          }
        }
      } catch {
        // fall back to error.message
      }

      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: {
          ok: false,
          msg: error.message.includes('Failed to send')
            ? 'Deploy the "admin-set-password" Edge Function in Supabase first.'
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
          const isSavingPw = savingPasswordId === t.id;
          const isSavingRole = savingRoleId === t.id;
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
                      value={passwords[t.id] ?? ''}
                      onChange={(e) => setPasswords((prev) => ({ ...prev, [t.id]: e.target.value }))}
                      placeholder="New password (min 6 chars)"
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={isSavingPw || (passwords[t.id] ?? '').trim().length < 6}
                    onClick={() => handleSetPassword(t)}
                    className="px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 transition disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
                  >
                    {isSavingPw ? 'Saving…' : 'Set Password'}
                  </button>
                </div>
              )}

              {status && (
                <p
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
