// Supabase Edge Function: admin-set-password
// Deploy via Supabase CLI (`supabase functions deploy admin-set-password --no-verify-jwt`)
// or Supabase Dashboard -> Edge Functions -> admin-set-password.
//
// Required secret for production CORS:
//   ALLOWED_ORIGINS = comma-separated list of allowed web origins
//   (e.g. "https://asia-trip-app.your-domain.workers.dev,http://localhost:5173")
//
// Security:
// 1. Strict fail-closed CORS via _shared/cors.ts.
// 2. Verifies the caller's JWT via Supabase Auth (`getUser`), checks `email_confirmed_at`,
//    and confirms caller has role = 'admin' in public.travelers.
// 3. Enforces pre-parse body size limit (4 KB) and durable sliding-window rate limit.
// 4. Verifies target auth_user_id is not already linked to a different traveler before
//    mutating any Auth password, and emits a structured audit log (never logging passwords).

import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2.49.4';

// --- Self-contained Security Helpers (Dashboard single-file deploy compatible) ---

const DEV_LOCALHOST_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);

function normalizeOrigin(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function isOriginAllowed(origin: string | null, fnName: string): boolean {
  if (!origin) return false;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;

  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  if (configured.length > 0) {
    return configured.includes(normalized);
  }

  const allowLocalhost = (Deno.env.get('ALLOW_LOCALHOST_ORIGINS') ?? '').trim().toLowerCase() === 'true';
  if (allowLocalhost && DEV_LOCALHOST_ORIGINS.has(normalized)) {
    return true;
  }

  console.error(
    `${fnName}: ALLOWED_ORIGINS secret is not set; rejecting cross-origin request. Configure ALLOWED_ORIGINS in Supabase Edge Function secrets.`
  );
  return false;
}

function buildCorsHeaders(origin: string | null, fnName: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
  if (origin && isOriginAllowed(origin, fnName)) {
    headers['Access-Control-Allow-Origin'] = normalizeOrigin(origin);
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  origin: string | null = null,
  fnName = 'edge-fn',
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(origin, fnName),
      'Content-Type': 'application/json',
      ...(extraHeaders ?? {})
    }
  });
}

function handlePreflightAndMethod(req: Request, fnName: string): Response | null {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin, fnName)) {
      return new Response('Forbidden origin', { status: 403, headers: { Vary: 'Origin' } });
    }
    return new Response('ok', { headers: buildCorsHeaders(origin, fnName) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, origin, fnName);
  }

  if (origin && !isOriginAllowed(origin, fnName)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, origin, fnName);
  }

  return null;
}

type TravelerRole = 'admin' | 'editor' | 'viewer';

interface AuthenticatedTraveler {
  id: number;
  display_name: string;
  role: TravelerRole;
  email: string | null;
  auth_user_id: string | null;
}

type AuthResult =
  | { ok: true; supabaseAdmin: SupabaseClient; caller: User; traveler: AuthenticatedTraveler }
  | { ok: false; response: Response };

function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1]?.trim() ?? '';
  return token.length > 0 ? token : null;
}

async function authenticateTraveler(
  req: Request,
  origin: string | null,
  options: { fnName: string; requireAdmin?: boolean }
): Promise<AuthResult> {
  const { fnName, requireAdmin = false } = options;

  const token = extractBearerToken(req.headers.get('Authorization'));
  if (!token) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Missing Authorization header' }, 401, origin, fnName)
    };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceRoleKey) {
    console.error(`${fnName}: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY`);
    return {
      ok: false,
      response: jsonResponse({ error: 'Server configuration error' }, 500, origin, fnName)
    };
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });

  const {
    data: { user: caller },
    error: callerErr
  } = await supabaseAdmin.auth.getUser(token);

  if (callerErr || !caller || !caller.email) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Invalid or expired session' }, 401, origin, fnName)
    };
  }

  if (!caller.email_confirmed_at) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Email confirmation required' }, 403, origin, fnName)
    };
  }

  const normalizedCallerEmail = caller.email.trim().toLowerCase();

  let { data: callerRow, error: travelerErr } = await supabaseAdmin
    .from('travelers')
    .select('id, display_name, role, email, auth_user_id')
    .eq('auth_user_id', caller.id)
    .maybeSingle();

  if (!callerRow && !travelerErr) {
    const byEmail = await supabaseAdmin
      .from('travelers')
      .select('id, display_name, role, email, auth_user_id')
      .is('auth_user_id', null)
      .eq('email', normalizedCallerEmail)
      .maybeSingle();
    callerRow = byEmail.data;
    travelerErr = byEmail.error;
  }

  if (travelerErr) {
    console.error(`${fnName}: traveler lookup failed`, travelerErr);
    return {
      ok: false,
      response: jsonResponse({ error: 'Could not verify traveler access' }, 500, origin, fnName)
    };
  }

  if (!callerRow) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: traveler account required' }, 403, origin, fnName)
    };
  }

  const role: TravelerRole =
    callerRow.role === 'admin' || callerRow.role === 'editor' ? callerRow.role : 'viewer';

  if (requireAdmin && role !== 'admin') {
    return {
      ok: false,
      response: jsonResponse({ error: 'Forbidden: admin role required' }, 403, origin, fnName)
    };
  }

  return {
    ok: true,
    supabaseAdmin,
    caller,
    traveler: {
      id: Number(callerRow.id),
      display_name: String(callerRow.display_name ?? 'Traveler'),
      role,
      email: typeof callerRow.email === 'string' ? callerRow.email : null,
      auth_user_id: typeof callerRow.auth_user_id === 'string' ? callerRow.auth_user_id : null
    }
  };
}

async function readJsonWithLimit<T>(
  req: Request,
  maxBytes: number,
  origin: string | null,
  fnName: string
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const contentLengthHeader = req.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      return {
        ok: false,
        response: jsonResponse({ error: 'Request payload is too large' }, 413, origin, fnName)
      };
    }
  }

  if (!req.body) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Invalid JSON request body' }, 400, origin, fnName)
    };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          response: jsonResponse({ error: 'Request payload is too large' }, 413, origin, fnName)
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'Could not read request body' }, 400, origin, fnName)
    };
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder().decode(combined);
    const parsed = JSON.parse(text) as T;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonResponse({ error: 'Invalid JSON request body' }, 400, origin, fnName)
      };
    }
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'Invalid JSON request body' }, 400, origin, fnName)
    };
  }
}

interface MemoryRateEvent {
  ts: number;
  cost: number;
}

const memoryRateBuckets = new Map<string, MemoryRateEvent[]>();

function checkMemoryRateLimit(
  bucketKey: string,
  windowSeconds: number,
  maxCost: number,
  cost: number
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const cutoff = now - windowMs;
  const recent = (memoryRateBuckets.get(bucketKey) ?? []).filter((e) => e.ts > cutoff);
  const used = recent.reduce((sum, e) => sum + e.cost, 0);

  if (used + cost > maxCost) {
    const oldest = recent[0]?.ts ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    memoryRateBuckets.set(bucketKey, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push({ ts: now, cost });
  memoryRateBuckets.set(bucketKey, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

async function checkWeightedRateLimit(
  supabaseAdmin: SupabaseClient,
  params: { bucketKey: string; windowSeconds: number; maxCost: number; cost?: number }
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const cost = Math.max(1, Math.floor(params.cost ?? 1));

  try {
    const { data, error } = await supabaseAdmin.rpc('check_edge_rate_limit', {
      p_bucket_key: params.bucketKey,
      p_window_seconds: params.windowSeconds,
      p_max_cost: params.maxCost,
      p_cost: cost
    });

    if (!error && Array.isArray(data) && data.length > 0) {
      const row = data[0] as { allowed?: unknown; retry_after_seconds?: unknown };
      if (typeof row.allowed === 'boolean') {
        return {
          allowed: row.allowed,
          retryAfterSeconds:
            typeof row.retry_after_seconds === 'number' && Number.isFinite(row.retry_after_seconds)
              ? Math.max(0, Math.floor(row.retry_after_seconds))
              : 0
        };
      }
    }
  } catch {
    // Fall back to isolate-local sliding window if Migration 020 is not applied yet.
  }

  return checkMemoryRateLimit(params.bucketKey, params.windowSeconds, params.maxCost, cost);
}

// --- Function Configuration & Handler ---

const FN_NAME = 'admin-set-password';
const MAX_BODY_BYTES = 4_096;
const RATE_LIMIT_WINDOW_SECONDS = 5 * 60;
const RATE_LIMIT_MAX_REQUESTS = 20;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

Deno.serve(async (req) => {
  const preflight = handlePreflightAndMethod(req, FN_NAME);
  if (preflight) return preflight;

  const origin = req.headers.get('Origin');

  try {
    // 1. Verify caller's JWT, confirmed email, and admin role
    const auth = await authenticateTraveler(req, origin, {
      fnName: FN_NAME,
      requireAdmin: true
    });
    if (!auth.ok) return auth.response;
    const { supabaseAdmin, traveler: callerTraveler } = auth;

    // 2. Enforce durable sliding-window rate limit
    const limit = await checkWeightedRateLimit(supabaseAdmin, {
      bucketKey: `${FN_NAME}:${callerTraveler.id}`,
      windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
      maxCost: RATE_LIMIT_MAX_REQUESTS,
      cost: 1
    });
    if (!limit.allowed) {
      return jsonResponse(
        {
          error: `Too many password updates. Try again in ${limit.retryAfterSeconds}s.`,
          retryAfterSeconds: limit.retryAfterSeconds
        },
        429,
        origin,
        FN_NAME,
        { 'Retry-After': String(limit.retryAfterSeconds) }
      );
    }

    // 3. Parse & validate request payload (bounded before JSON.parse)
    const parsedBody = await readJsonWithLimit<{ travelerId?: unknown; password?: unknown }>(
      req,
      MAX_BODY_BYTES,
      origin,
      FN_NAME
    );
    if (!parsedBody.ok) return parsedBody.response;

    const { travelerId, password } = parsedBody.data;
    if (typeof travelerId !== 'number' || !Number.isInteger(travelerId) || travelerId <= 0) {
      return jsonResponse({ error: 'Valid travelerId is required' }, 400, origin, FN_NAME);
    }
    if (typeof password !== 'string') {
      return jsonResponse({ error: 'Password is required' }, 400, origin, FN_NAME);
    }
    if (password !== password.trim()) {
      return jsonResponse(
        { error: 'Password cannot start or end with spaces' },
        400,
        origin,
        FN_NAME
      );
    }
    if (CONTROL_CHAR_RE.test(password)) {
      return jsonResponse(
        { error: 'Password cannot contain control characters or line breaks' },
        400,
        origin,
        FN_NAME
      );
    }
    if (password.length < 8 || password.length > 128) {
      return jsonResponse(
        { error: 'Password must be between 8 and 128 characters' },
        400,
        origin,
        FN_NAME
      );
    }
    const cleanPassword = password;

    // 4. Fetch target traveler from allowlist
    const { data: target, error: targetErr } = await supabaseAdmin
      .from('travelers')
      .select('id, display_name, email, auth_user_id')
      .eq('id', travelerId)
      .maybeSingle();

    if (targetErr) {
      console.error(`${FN_NAME}: target lookup failed`, targetErr);
      return jsonResponse({ error: 'Could not load traveler' }, 500, origin, FN_NAME);
    }
    if (!target) {
      return jsonResponse({ error: 'Traveler not found' }, 404, origin, FN_NAME);
    }
    if (!target.email) {
      return jsonResponse(
        { error: `${target.display_name} has no email address configured` },
        400,
        origin,
        FN_NAME
      );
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

    // 6. Prevent cross-account password overwrite before mutating Auth
    if (existingUserId) {
      const { data: conflictingTraveler, error: conflictErr } = await supabaseAdmin
        .from('travelers')
        .select('id, display_name')
        .eq('auth_user_id', existingUserId)
        .neq('id', target.id)
        .maybeSingle();

      if (conflictErr) {
        console.error(`${FN_NAME}: conflict check failed`, conflictErr);
        return jsonResponse({ error: 'Could not verify traveler link' }, 500, origin, FN_NAME);
      }

      if (conflictingTraveler) {
        console.warn(`${FN_NAME}: blocked cross-account auth_user_id collision`, {
          actorTravelerId: callerTraveler.id,
          targetTravelerId: target.id,
          conflictingTravelerId: conflictingTraveler.id
        });
        return jsonResponse(
          {
            error: `This email belongs to an Auth account already linked to ${conflictingTraveler.display_name}.`
          },
          409,
          origin,
          FN_NAME
        );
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

    // 7. Link auth_user_id and normalized email on public.travelers
    const { error: linkErr } = await supabaseAdmin
      .from('travelers')
      .update({ auth_user_id: finalUserId, email: normalizedEmail })
      .eq('id', target.id);

    if (linkErr) {
      console.error(`${FN_NAME}: failed to link auth_user_id`, linkErr);
      return jsonResponse(
        { error: 'Password updated, but failed to link traveler record' },
        500,
        origin,
        FN_NAME
      );
    }

    console.info(`${FN_NAME}: audit`, {
      actorTravelerId: callerTraveler.id,
      targetTravelerId: target.id,
      action,
      timestamp: new Date().toISOString()
    });

    return jsonResponse(
      {
        ok: true,
        action,
        displayName: target.display_name,
        email: normalizedEmail
      },
      200,
      origin,
      FN_NAME
    );
  } catch (err) {
    console.error(`${FN_NAME}: unexpected error`, err);
    return jsonResponse({ error: 'Internal server error' }, 500, origin, FN_NAME);
  }
});
