import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Lock, Mail, MapPin, ShieldCheck } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface AuthGateProps {
  onEnterPreview: () => void;
}

export function AuthGate({ onEnterPreview }: AuthGateProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !email.trim() || !password) return;
    setLoading(true);
    setError(null);
    setInfo(null);

    const normalizedEmail = email.trim();

    try {
      if (mode === 'signin') {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password
        });
        if (err) {
          setError(err.message);
        }
      } else {
        const { data, error: err } = await supabase.auth.signUp({
          email: normalizedEmail,
          password
        });
        if (err) {
          setError(err.message);
        } else if (!data.session) {
          setInfo(
            'Account created! Please check your email for a confirmation link before signing in.'
          );
        }
      }
    } catch {
      setError('Could not reach the authentication server. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-5">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-3xl shadow-sm p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <MapPin className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 leading-tight">Asia 2027</h1>
            <p className="text-xs text-slate-500">Macau · Hong Kong · Laos · Bangkok</p>
          </div>
        </div>

        {isSupabaseConfigured ? (
          <div className="space-y-4">
            {/* Mode Switcher */}
            <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setError(null);
                  setInfo(null);
                }}
                className={`py-2 rounded-lg transition ${
                  mode === 'signin' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setInfo(null);
                }}
                className={`py-2 rounded-lg transition ${
                  mode === 'signup' ? 'bg-white text-teal-800 shadow-2xs' : 'text-slate-500'
                }`}
              >
                First-Time Setup
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="email" className="text-xs font-semibold text-slate-700">
                  Traveler Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2.5 text-base rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="password" className="text-xs font-semibold text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    minLength={mode === 'signup' ? 8 : 6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signin' ? 'Enter your password' : 'Create a password (min 8 chars)'}
                    className="w-full pl-9 pr-10 py-2.5 text-base rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && <p className="text-xs text-red-600 leading-relaxed">{error}</p>}
              {info && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 leading-relaxed">
                  {info}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition disabled:opacity-60"
              >
                {loading
                  ? mode === 'signin'
                    ? 'Signing in…'
                    : 'Creating account…'
                  : mode === 'signin'
                    ? 'Sign In'
                    : 'Create Account & Stay Signed In'}
              </button>

              <p className="text-[11px] text-slate-500 flex items-center gap-1.5 justify-center text-center pt-1">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                Stays signed in automatically on this phone (even offline)
              </p>
            </form>
          </div>
        ) : (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-2 text-xs text-amber-900">
            <p className="font-semibold">Live sync not configured</p>
            <p className="leading-relaxed">
              Sign-in is currently unavailable in this environment. You can explore the app below in Local Preview Mode.
            </p>
          </div>
        )}

        <div className="pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onEnterPreview}
            className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold transition"
          >
            Open Local Preview Mode (Offline Demo)
          </button>
        </div>
      </div>
    </main>
  );
}
