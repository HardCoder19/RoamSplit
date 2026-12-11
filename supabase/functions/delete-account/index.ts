// Supabase Edge Function: delete-account
// Permanently deletes the authenticated user's hosted trips, storage assets,
// removes them from joined trips' member lists, deletes their profile, and
// deletes their auth.users record via Supabase Admin API.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

async function removeStorageFolder(
  admin: ReturnType<typeof createClient>,
  bucket: string,
  folder: string
) {
  try {
    const { data: items } = await admin.storage.from(bucket).list(folder, { limit: 100 });
    if (items && items.length > 0) {
      const paths = items.map((item) => `${folder}/${item.name}`);
      await admin.storage.from(bucket).remove(paths);
    }
  } catch {
    // Best-effort storage cleanup
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Supabase environment variables are missing.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: 'Authorization header is required.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();

    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: 'Invalid or expired session.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const uid = user.id;
    const emailLower = (user.email ?? '').trim().toLowerCase();
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 1. Remove the user from payload.members of any joined (non-owned) trips
    const { data: joinedRows } = await admin
      .from('trip_memberships')
      .select('trip_id')
      .eq('user_id', uid)
      .neq('role', 'owner');

    if (joinedRows && joinedRows.length > 0) {
      const joinedTripIds = joinedRows.map((r) => r.trip_id as string);
      const { data: snapshots } = await admin
        .from('trip_snapshots')
        .select('id, owner_id, payload')
        .in('id', joinedTripIds);

      for (const snap of snapshots ?? []) {
        if (snap.owner_id === uid || !snap.payload) continue;
        const payload = snap.payload as Record<string, unknown>;
        const members = Array.isArray(payload.members)
          ? (payload.members as Array<Record<string, unknown>>)
          : [];
        const removedIds: string[] = [];
        const remaining = members.filter((m) => {
          const matchesUid = m.userId === uid;
          const matchesEmail =
            emailLower && typeof m.email === 'string' && m.email.toLowerCase() === emailLower;
          if (matchesUid || matchesEmail) {
            if (typeof m.id === 'string') removedIds.push(m.id);
            return false;
          }
          return true;
        });

        if (removedIds.length > 0) {
          const prevDeleted = Array.isArray(payload.deletedMemberIds)
            ? (payload.deletedMemberIds as string[])
            : [];
          const nextDeleted = Array.from(new Set([...prevDeleted, ...removedIds])).slice(-200);
          const now = new Date().toISOString();
          await admin
            .from('trip_snapshots')
            .update({
              payload: {
                ...payload,
                members: remaining,
                deletedMemberIds: nextDeleted,
                updatedAt: now,
              },
              updated_at: now,
            })
            .eq('id', snap.id);
        }
      }
    }

    // 2. Delete all trips hosted (owned) by this user + their receipt/doc storage files
    const { data: ownedTrips } = await admin
      .from('trip_snapshots')
      .select('id')
      .eq('owner_id', uid);

    for (const t of ownedTrips ?? []) {
      const tripId = t.id as string;
      await removeStorageFolder(admin, 'receipts', tripId);
      await removeStorageFolder(admin, 'trip-docs', tripId);
    }

    if (ownedTrips && ownedTrips.length > 0) {
      await admin.from('trip_snapshots').delete().eq('owner_id', uid);
    }

    // 3. Remove any remaining memberships, user-scoped storage files, and profile row
    await admin.from('trip_memberships').delete().eq('user_id', uid);
    await removeStorageFolder(admin, 'avatars', uid);
    await removeStorageFolder(admin, 'receipts', uid);
    await removeStorageFolder(admin, 'trip-docs', uid);
    await admin.from('profiles').delete().eq('id', uid);

    // 4. Permanently delete the Supabase Auth user
    const { error: deleteErr } = await admin.auth.admin.deleteUser(uid);
    if (deleteErr) {
      return new Response(
        JSON.stringify({ error: deleteErr.message }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ deleted: true }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Account deletion failed.',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
