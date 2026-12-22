// Supabase Edge Function: admin-set-password
// Deploy via Supabase CLI (`supabase functions deploy admin-set-password --no-verify-jwt`)
// or Supabase Dashboard -> Edge Functions -> admin-set-password.
//
// Optional secret:
//   ALLOWED_ORIGINS = comma-separated list of allowed web origins
//   (e.g. "https://asia-trip-app.your-domain.workers.dev,http://localhost:5173")
//
// Security:
// 1. Verifies the caller's JWT via Supabase Auth (`getUser`) and checks `email_confirmed_at`.
// 2. Confirms caller has role = 'admin' in public.travelers using exact matching (no ILIKE wildcards).
// 3. Only allows creating/updating passwords for emails listed in public.travelers.
// 4. Uses SUPABASE_SERVICE_ROLE_KEY strictly server-side (auto-injected by Supabase).

import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const DEFAULT_DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const rateLimitBuckets = new Map<number, number[]>();

function checkRateLimit(adminId: number): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (rateLimitBuckets.get(adminId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    rateLimitBuckets.set(adminId, recent);
    return { allowed: false, retryAfterSeconds };
  }
  recent.push(now);
  rateLimitBuckets.set(adminId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false;
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured.includes(origin);
  }

  // Fallback when ALLOWED_ORIGINS secret is not configured yet: log warning and allow local dev / static hosts
  console.warn('admin-set-password: ALLOWED_ORIGINS secret is not set; set it in Supabase Function secrets for strict CORS.');
  if (DEFAULT_DEV_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname.endsWith('.workers.dev') ||
      parsed.hostname.endsWith('.pages.dev') ||
      parsed.hostname.endsWith('.vercel.app')
    );
  } catch {
    return false;
  }
}

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
  if (origin && isOriginAllowed(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(body: Record<string, unknown>, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...buildCorsHeaders(origin), 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin)) {
      return new Response('Forbidden origin', { status: 403, headers: { Vary: 'Origin' } });
    }
    return new Response('ok', { headers: buildCorsHeaders(origin) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, origin);
  }

  if (origin && !isOriginAllowed(origin)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, origin);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401, origin);
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return jsonResponse({ error: 'Missing bearer token' }, 401, origin);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      console.error('admin-set-password: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      return jsonResponse({ error: 'Server configuration error' }, 500, origin);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    // 1. Verify caller's JWT & confirmed email
    const {
      data: { user: caller },
      error: callerErr
    } = await supabaseAdmin.auth.getUser(token);

    if (callerErr || !caller || !caller.email) {
      return jsonResponse({ error: 'Invalid or expired session' }, 401, origin);
    }
    if (!caller.email_confirmed_at) {
      return jsonResponse({ error: 'Email confirmation required' }, 403, origin);
    }

    const normalizedCallerEmail = caller.email.trim().toLowerCase();

    // 2. Confirm caller has role = 'admin' in public.travelers (exact match, no ILIKE wildcards)
    let { data: callerRow, error: roleErr } = await supabaseAdmin
      .from('travelers')
      .select('id, role, email, auth_user_id')
      .eq('auth_user_id', caller.id)
      .maybeSingle();

    if (!callerRow && !roleErr) {
      const byEmail = await supabaseAdmin
        .from('travelers')
        .select('id, role, email, auth_user_id')
        .is('auth_user_id', null)
        .eq('email', normalizedCallerEmail)
        .maybeSingle();
      callerRow = byEmail.data;
      roleErr = byEmail.error;
    }

    if (roleErr) {
      console.error('admin-set-password: role lookup failed', roleErr);
      return jsonResponse({ error: 'Could not verify permissions' }, 500, origin);
    }
    if (!callerRow || callerRow.role !== 'admin') {
      return jsonResponse({ error: 'Forbidden: admin role required' }, 403, origin);
    }

    const limit = checkRateLimit(Number(callerRow.id));
    if (!limit.allowed) {
      return jsonResponse(
        { error: `Too many password updates. Try again in ${limit.retryAfterSeconds}s.` },
        429,
        origin
      );
    }

    // 3. Parse & validate request payload
    let body: { travelerId?: unknown; password?: unknown };
    try {
      body = (await req.json()) as { travelerId?: unknown; password?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400, origin);
    }

    const { travelerId, password } = body;
    if (typeof travelerId !== 'number' || !Number.isInteger(travelerId) || travelerId <= 0) {
      return jsonResponse({ error: 'Valid travelerId is required' }, 400, origin);
    }
    if (typeof password !== 'string') {
      return jsonResponse({ error: 'Password is required' }, 400, origin);
    }
    if (password !== password.trim()) {
      return jsonResponse({ error: 'Password cannot start or end with spaces' }, 400, origin);
    }
    if (password.length < 8 || password.length > 128) {
      return jsonResponse({ error: 'Password must be between 8 and 128 characters' }, 400, origin);
    }
    const cleanPassword = password;

    // 4. Fetch target traveler from allowlist
    const { data: target, error: targetErr } = await supabaseAdmin
      .from('travelers')
      .select('id, display_name, email, auth_user_id')
      .eq('id', travelerId)
      .maybeSingle();

    if (targetErr) {
      console.error('admin-set-password: target lookup failed', targetErr);
      return jsonResponse({ error: 'Could not load traveler' }, 500, origin);
    }
    if (!target) {
      return jsonResponse({ error: 'Traveler not found' }, 404, origin);
    }
    if (!target.email) {
      return jsonResponse({ error: `${target.display_name} has no email address configured` }, 400, origin);
    }

    const normalizedEmail = target.email.trim().toLowerCase();

    // 5. Find existing auth.users account by auth_user_id or paginated email lookup
    let existingUserId: string | null = target.auth_user_id ?? null;

    if (!existingUserId) {
      const perPage = 200;
      for (let page = 1; page <= 20; page++) {
        const { data: listData, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
          page,
          perPage
        });
        if (listErr) throw listErr;
        const found = listData.users.find((u) => u.email?.toLowerCase() === normalizedEmail);
        if (found) {
          existingUserId = found.id;
          break;
        }
        if (listData.users.length < perPage) break;
      }
    }

    let action: 'created' | 'updated';
    let finalUserId: string;

    if (existingUserId) {
      const { data: updated, error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(
        existingUserId,
        { email: normalizedEmail, password: cleanPassword, email_confirm: true }
      );
      if (updateErr) throw updateErr;
      action = 'updated';
      finalUserId = updated.user.id;
    } else {
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        password: cleanPassword,
        email_confirm: true
      });
      if (createErr) throw createErr;
      action = 'created';
      finalUserId = created.user.id;
    }

    // 6. Link auth_user_id and normalized email on public.travelers
    const { error: linkErr } = await supabaseAdmin
      .from('travelers')
      .update({ auth_user_id: finalUserId, email: normalizedEmail })
      .eq('id', target.id);

    if (linkErr) {
      console.error('admin-set-password: failed to link auth_user_id', linkErr);
      return jsonResponse({ error: 'Password updated, but failed to link traveler record' }, 500, origin);
    }

    return jsonResponse(
      {
        ok: true,
        action,
        displayName: target.display_name,
        email: normalizedEmail
      },
      200,
      origin
    );
  } catch (err) {
    console.error('admin-set-password: unexpected error', err);
    return jsonResponse({ error: 'Internal server error' }, 500, origin);
  }
});
