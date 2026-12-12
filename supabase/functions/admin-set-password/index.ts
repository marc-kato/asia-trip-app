// Supabase Edge Function: admin-set-password
// Deploy in Supabase Dashboard -> Edge Functions -> Deploy a new function -> Via Editor
// Name the function: admin-set-password
//
// Security:
// 1. Verifies the caller's JWT via Supabase Auth.
// 2. Checks public.travelers to confirm the caller has role = 'admin' (403 otherwise).
// 3. Only allows creating/updating passwords for emails listed in public.travelers.
// 4. Uses SUPABASE_SERVICE_ROLE_KEY strictly server-side (auto-injected by Supabase).

import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const token = authHeader.replace('Bearer ', '').trim();
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    // 1. Verify caller's JWT
    const {
      data: { user: caller },
      error: callerErr
    } = await supabaseAdmin.auth.getUser(token);

    if (callerErr || !caller || !caller.email) {
      return jsonResponse({ error: 'Invalid or expired session' }, 401);
    }

    // 2. Confirm caller has role = 'admin' in public.travelers
    let { data: callerRow, error: roleErr } = await supabaseAdmin
      .from('travelers')
      .select('id, role, email')
      .eq('auth_user_id', caller.id)
      .maybeSingle();

    if (!callerRow && !roleErr) {
      const byEmail = await supabaseAdmin
        .from('travelers')
        .select('id, role, email')
        .ilike('email', caller.email.trim())
        .maybeSingle();
      callerRow = byEmail.data;
      roleErr = byEmail.error;
    }

    if (roleErr) {
      return jsonResponse({ error: `Role lookup failed: ${roleErr.message}` }, 500);
    }
    if (!callerRow || callerRow.role !== 'admin') {
      return jsonResponse(
        { error: `Forbidden: admin role required (signed in as ${caller.email})` },
        403
      );
    }

    // 3. Validate request payload
    const { travelerId, password } = (await req.json()) as {
      travelerId?: number;
      password?: string;
    };

    if (!travelerId || typeof travelerId !== 'number') {
      return jsonResponse({ error: 'travelerId is required' }, 400);
    }
    if (!password || typeof password !== 'string' || password.length < 6) {
      return jsonResponse({ error: 'Password must be at least 6 characters' }, 400);
    }

    // 4. Fetch target traveler from allowlist
    const { data: target, error: targetErr } = await supabaseAdmin
      .from('travelers')
      .select('id, display_name, email, auth_user_id')
      .eq('id', travelerId)
      .maybeSingle();

    if (targetErr || !target) {
      return jsonResponse({ error: 'Traveler not found' }, 404);
    }
    if (!target.email) {
      return jsonResponse({ error: `${target.display_name} has no email address configured` }, 400);
    }

    const normalizedEmail = target.email.trim().toLowerCase();

    // 5. Find existing auth.users account by auth_user_id or email
    let existingUserId: string | null = target.auth_user_id ?? null;

    if (!existingUserId) {
      const { data: listData, error: listErr } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 200
      });
      if (listErr) throw listErr;
      const found = listData.users.find((u) => u.email?.toLowerCase() === normalizedEmail);
      if (found) existingUserId = found.id;
    }

    let action: 'created' | 'updated';
    let finalUserId: string;

    if (existingUserId) {
      const { data: updated, error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(
        existingUserId,
        { password, email_confirm: true }
      );
      if (updateErr) throw updateErr;
      action = 'updated';
      finalUserId = updated.user.id;
    } else {
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: normalizedEmail,
        password,
        email_confirm: true
      });
      if (createErr) throw createErr;
      action = 'created';
      finalUserId = created.user.id;
    }

    // 6. Link auth_user_id on public.travelers
    await supabaseAdmin
      .from('travelers')
      .update({ auth_user_id: finalUserId })
      .eq('id', target.id);

    return jsonResponse({
      ok: true,
      action,
      displayName: target.display_name,
      email: normalizedEmail
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return jsonResponse({ error: message }, 500);
  }
});
