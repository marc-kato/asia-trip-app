import { createClient } from '@supabase/supabase-js';

export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
export const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim();

function isPlaceholder(val: string | undefined): boolean {
  if (!val) return true;
  const lower = val.toLowerCase();
  return (
    lower.includes('your-supabase') ||
    lower.includes('your-project-ref') ||
    lower.includes('<your-')
  );
}

export const isSupabaseConfigured = Boolean(
  supabaseUrl && supabaseKey && !isPlaceholder(supabaseUrl) && !isPlaceholder(supabaseKey)
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'asia-2027-auth'
      }
    })
  : null;
