import { useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react';
import type { Traveler } from '../data/types';
import { supabase } from '../lib/supabase';

interface AdminPasswordPanelProps {
  travelers: Traveler[];
  useRemote: boolean;
  isOnline: boolean;
}

export function AdminPasswordPanel({ travelers, useRemote, isOnline }: AdminPasswordPanelProps) {
  const [passwords, setPasswords] = useState<Record<number, string>>({});
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<Record<number, { ok: boolean; msg: string }>>({});

  const travelersWithEmail = travelers.filter((t) => Boolean(t.email));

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

    setSavingId(traveler.id);
    setFeedback((prev) => {
      const copy = { ...prev };
      delete copy[traveler.id];
      return copy;
    });

    const { data, error } = await supabase.functions.invoke('admin-set-password', {
      body: { travelerId: traveler.id, password: pw }
    });

    setSavingId(null);

    if (error) {
      setFeedback((prev) => ({
        ...prev,
        [traveler.id]: {
          ok: false,
          msg: error.message.includes('Failed to send')
            ? 'Deploy the "admin-set-password" Edge Function in Supabase first.'
            : error.message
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
          Admin: Traveler Passwords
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
          <strong>Admin only.</strong> Creates a traveler's login account (if new) or resets their password directly—verified server-side by Supabase.
        </div>

        {travelersWithEmail.map((t) => {
          const status = feedback[t.id];
          const isSaving = savingId === t.id;
          return (
            <div key={t.id} className="p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <span>{t.display_name}</span>
                    {t.role === 'admin' && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-teal-100 text-teal-800 font-semibold uppercase">
                        Admin
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 truncate">{t.email}</div>
                </div>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    value={passwords[t.id] ?? ''}
                    onChange={(e) => setPasswords((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    placeholder="New password (min 6 chars)"
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <button
                  type="button"
                  disabled={isSaving || (passwords[t.id] ?? '').trim().length < 6}
                  onClick={() => handleSetPassword(t)}
                  className="px-3 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shrink-0 disabled:opacity-50"
                >
                  {isSaving ? 'Saving…' : 'Set Password'}
                </button>
              </div>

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
