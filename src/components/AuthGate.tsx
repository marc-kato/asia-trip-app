import { useState, type FormEvent } from 'react';
import { KeyRound, Mail, MapPin, ShieldCheck } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface AuthGateProps {
  onEnterPreview: () => void;
}

export function AuthGate({ onEnterPreview }: AuthGateProps) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function handleSendCode(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !email.trim()) return;
    setLoading(true);
    setError(null);
    setInfo(null);

    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: true
      }
    });

    setLoading(false);
    if (err) {
      setError(err.message);
    } else {
      setStep('code');
      setInfo(`We emailed a sign-in code to ${email.trim()}.`);
    }
  }

  async function handleVerifyCode(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !email.trim() || !code.trim()) return;
    setLoading(true);
    setError(null);

    const { error: err } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: 'email'
    });

    setLoading(false);
    if (err) {
      setError(err.message);
    }
  }

  async function handleResend() {
    if (!supabase || !email.trim()) return;
    setLoading(true);
    setError(null);
    setInfo(null);

    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true }
    });

    setLoading(false);
    if (err) {
      setError(err.message);
    } else {
      setInfo('Sent a fresh sign-in code. Check your inbox (and spam folder).');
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
          step === 'code' ? (
            <form onSubmit={handleVerifyCode} className="space-y-3.5">
              {info && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 leading-relaxed">
                  {info}
                </div>
              )}
              <div className="space-y-1">
                <label htmlFor="otp-code" className="text-xs font-semibold text-slate-700">
                  Enter Sign-In Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="otp-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    maxLength={8}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\s+/g, ''))}
                    placeholder="123456"
                    className="w-full pl-9 pr-3 py-2.5 text-base font-mono tracking-widest rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  />
                </div>
              </div>
              {error && <p className="text-xs text-red-600">{error}</p>}
              <button
                type="submit"
                disabled={loading || code.trim().length < 6}
                className="w-full py-2.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition disabled:opacity-60"
              >
                {loading ? 'Verifying…' : 'Verify & Sign In'}
              </button>
              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResend}
                  className="font-semibold text-teal-700 hover:underline disabled:opacity-50"
                >
                  Resend code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep('email');
                    setCode('');
                    setError(null);
                    setInfo(null);
                  }}
                  className="text-slate-500 hover:text-slate-800"
                >
                  Change email
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSendCode} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="email" className="text-xs font-semibold text-slate-700">
                  Traveler Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                  />
                </div>
              </div>
              {error && <p className="text-xs text-red-600">{error}</p>}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition disabled:opacity-60"
              >
                {loading ? 'Sending code…' : 'Email Me a Sign-In Code'}
              </button>
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5 justify-center pt-1">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                Private group access · Works inside iPhone &amp; Android Home Screen apps
              </p>
            </form>
          )
        ) : (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 space-y-2 text-xs text-amber-900">
            <p className="font-semibold">Supabase key not configured yet</p>
            <p className="leading-relaxed">
              Add your Publishable Key to <code className="bg-amber-100 px-1 py-0.5 rounded">.env.local</code> for live multi-user sync, or explore the full app now in Local Preview Mode (saved in your browser).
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
