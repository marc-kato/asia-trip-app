import { isSupabaseConfigured } from './lib/supabase';

export default function App() {
  return (
    <main className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-teal-800">Asia 2027</h1>
          <span
            className={`text-xs font-medium px-2.5 py-1 rounded-full ${
              isSupabaseConfigured
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}
          >
            {isSupabaseConfigured ? 'Supabase Connected' : 'Setup Pending'}
          </span>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed">
          Phase 0 scaffold is ready for your Macau, Hong Kong, Vientiane, Luang Prabang, and Bangkok group trip.
        </p>
        <ol className="text-xs text-slate-600 space-y-1.5 list-decimal pl-4">
          <li>Run <code className="bg-slate-100 px-1 py-0.5 rounded">supabase/schema.sql</code> and <code className="bg-slate-100 px-1 py-0.5 rounded">supabase/seed.sql</code> in Supabase SQL Editor.</li>
          <li>Copy <code className="bg-slate-100 px-1 py-0.5 rounded">.env.example</code> to <code className="bg-slate-100 px-1 py-0.5 rounded">.env.local</code> and paste your Supabase Publishable Key.</li>
          <li>Move to Phase 1 to enable Auth, Itinerary (All &amp; Individual), Map, Stays, and Offline sync.</li>
        </ol>
      </div>
    </main>
  );
}
