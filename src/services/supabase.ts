import 'react-native-url-polyfill/auto';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { createClient, SupabaseClient, Session, User } from '@supabase/supabase-js';
import { Trip } from '../types';
import { mergeTripSnapshots } from '../utils/tripSync';

WebBrowser.maybeCompleteAuthSession();

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim() ?? '';
const SUPABASE_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  '';

export const isSupabaseConfigured =
  SUPABASE_URL.length > 0 &&
  SUPABASE_KEY.length > 0 &&
  SUPABASE_URL.startsWith('http');

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: Platform.OS === 'web',
      },
    })
  : null;

export interface CloudSyncStatus {
  configured: boolean;
  authenticated: boolean;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  userAvatarUrl: string | null;
  lastSyncedAt: string | null;
  syncError: string | null;
}

export function extractUserDisplay(user: User | null | undefined) {
  if (!user) {
    return {
      userId: null,
      userEmail: null,
      userName: null,
      userAvatarUrl: null,
    };
  }
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const fullName =
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    (typeof meta.display_name === 'string' && meta.display_name.trim()) ||
    (user.email ? user.email.split('@')[0] : null);
  const avatarUrl =
    (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
    (typeof meta.picture === 'string' && meta.picture) ||
    null;

  return {
    userId: user.id,
    userEmail: user.email ?? null,
    userName: fullName,
    userAvatarUrl: avatarUrl,
  };
}

export async function syncUserProfile(user: User): Promise<string | null> {
  if (!supabase) return null;
  const info = extractUserDisplay(user);

  // Preserve an existing custom uploaded avatar if the user already set one
  const { data: existing } = await supabase
    .from('profiles')
    .select('avatar_url')
    .eq('id', user.id)
    .maybeSingle();

  const existingAvatar =
    typeof existing?.avatar_url === 'string' && existing.avatar_url.trim().length > 0
      ? existing.avatar_url.trim()
      : null;
  const resolvedAvatar = existingAvatar ?? info.userAvatarUrl;

  await supabase.from('profiles').upsert(
    {
      id: user.id,
      display_name: info.userName || 'Traveler',
      avatar_url: resolvedAvatar,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  return resolvedAvatar;
}

export async function fetchUserProfileAvatar(userId: string): Promise<string | null> {
  if (!supabase || !userId) return null;
  const { data } = await supabase
    .from('profiles')
    .select('avatar_url')
    .eq('id', userId)
    .maybeSingle();
  return typeof data?.avatar_url === 'string' && data.avatar_url.trim().length > 0
    ? data.avatar_url.trim()
    : null;
}

/**
 * Uploads a user's profile picture into `avatars/{auth.uid()}/avatar.{ext}`
 * and saves its public cache-busted URL on `profiles.avatar_url`.
 */
export async function uploadProfileAvatar(params: {
  uri?: string;
  base64?: string | null;
  mimeType?: string;
}): Promise<{ url: string | null; error: string | null }> {
  if (!supabase) return { url: null, error: null };
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return { url: null, error: null };

  const mimeType = params.mimeType || 'image/jpeg';
  const ext = mimeType.includes('png')
    ? 'png'
    : mimeType.includes('webp')
      ? 'webp'
      : 'jpg';
  const path = `${userId}/avatar.${ext}`;

  try {
    let body: Blob | Uint8Array | null = null;
    if (params.base64) {
      body = base64ToUint8Array(params.base64);
    } else if (params.uri) {
      const resp = await fetch(params.uri);
      body = await resp.blob();
    }

    if (!body) return { url: null, error: 'No image data to upload.' };

    const { error: uploadErr } = await supabase.storage
      .from('avatars')
      .upload(path, body, { contentType: mimeType, upsert: true });

    if (uploadErr) return { url: null, error: uploadErr.message };

    const { data: pub } = supabase.storage.from('avatars').getPublicUrl(path);
    const cacheBustedUrl = `${pub.publicUrl}?v=${Date.now()}`;

    await supabase
      .from('profiles')
      .upsert(
        {
          id: userId,
          avatar_url: cacheBustedUrl,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

    return { url: cacheBustedUrl, error: null };
  } catch (err) {
    return {
      url: null,
      error: err instanceof Error ? err.message : 'Profile photo upload failed.',
    };
  }
}

export async function clearProfileAvatar(): Promise<void> {
  if (!supabase) return;
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return;

  await supabase
    .from('profiles')
    .update({
      avatar_url: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId);
}

export async function getCurrentSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export function subscribeAuthState(
  onChange: (session: Session | null) => void
): () => void {
  if (!supabase) return () => {};
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((_event, session) => {
    onChange(session);
  });
  return () => subscription.unsubscribe();
}

export async function signInWithGoogle(): Promise<{
  session?: Session | null;
  error: string | null;
}> {
  if (!supabase) {
    return {
      error:
        'Supabase is not configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to .env.',
    };
  }

  try {
    if (Platform.OS === 'web') {
      const redirectTo =
        typeof window !== 'undefined' ? window.location.origin : undefined;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });
      return { error: error?.message ?? null };
    }

    // Native iOS / Android OAuth via system auth browser session
    const redirectTo = Linking.createURL('auth/callback');
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        queryParams: {
          prompt: 'select_account',
        },
      },
    });

    if (error || !data?.url) {
      return { error: error?.message ?? 'Could not start Google Sign-In.' };
    }

    const authResult = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (authResult.type !== 'success' || !authResult.url) {
      return {
        error: authResult.type === 'cancel' ? null : 'Google Sign-In did not complete.',
      };
    }

    const parsed = new URL(authResult.url);
    const code = parsed.searchParams.get('code');
    if (code) {
      const { data: exchanged, error: exchangeErr } =
        await supabase.auth.exchangeCodeForSession(code);
      if (exchangeErr) return { error: exchangeErr.message };
      if (exchanged.session?.user) {
        await syncUserProfile(exchanged.session.user);
      }
      return { session: exchanged.session, error: null };
    }

    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
    const accessToken = hashParams.get('access_token');
    const refreshToken = hashParams.get('refresh_token');
    if (accessToken && refreshToken) {
      const { data: setRes, error: setErr } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      if (setErr) return { error: setErr.message };
      if (setRes.session?.user) {
        await syncUserProfile(setRes.session.user);
      }
      return { session: setRes.session, error: null };
    }

    return { error: 'No auth session returned by Google.' };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Google Sign-In failed.',
    };
  }
}

export async function signInWithEmail(email: string, password: string) {
  if (!supabase) {
    return {
      error:
        'Supabase is not configured. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to .env.',
    };
  }
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (data.session?.user) {
    await syncUserProfile(data.session.user).catch(() => {});
  }
  return { session: data.session, error: error?.message ?? null };
}

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName: string
) {
  if (!supabase) {
    return {
      error: 'Supabase is not configured. Add your project URL and key to .env.',
    };
  }
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: { display_name: displayName.trim() || 'Traveler' },
    },
  });
  if (data.session?.user) {
    await syncUserProfile(data.session.user).catch(() => {});
  }
  return { session: data.session, error: error?.message ?? null };
}

export async function signOutCloud() {
  signedUrlCache.clear();
  if (!supabase) return;
  await supabase.auth.signOut();
}

function attachOwnerId(trip: Trip, ownerId?: string | null): Trip {
  const resolvedOwner = ownerId || trip.ownerUserId;
  if (!resolvedOwner || trip.ownerUserId === resolvedOwner) return trip;
  return { ...trip, ownerUserId: resolvedOwner };
}

/**
 * Persists a trip snapshot into `trip_snapshots` using a Read-Merge-Write flow:
 * 1. Reads the latest cloud snapshot (if one exists) and merges concurrent expenses,
 *    settlements, crew members, avatars, and stops via `mergeTripSnapshots`.
 * 2. Updates the row (works for both owners and joined crewmates), or inserts
 *    with owner_id = auth.uid() if the trip does not exist in Supabase yet.
 * Returns the merged trip so the caller can update local state with any concurrent
 * changes that arrived from friends.
 */
export async function upsertTripToCloud(
  trip: Trip
): Promise<{ trip?: Trip; error: string | null }> {
  if (!supabase) return { error: null };
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return { error: null };

  const now = new Date().toISOString();

  // Check for an existing cloud snapshot to safely merge concurrent edits
  const { data: existingRow } = await supabase
    .from('trip_snapshots')
    .select('owner_id, payload')
    .eq('id', trip.id)
    .maybeSingle();

  if (existingRow?.payload) {
    const cloudTrip = attachOwnerId(
      existingRow.payload as Trip,
      existingRow.owner_id as string | null
    );
    const mergedTrip: Trip = {
      ...mergeTripSnapshots(trip, cloudTrip),
      updatedAt: now,
    };

    const { error: updateError } = await supabase
      .from('trip_snapshots')
      .update({
        name: mergedTrip.name,
        payload: mergedTrip,
        updated_at: now,
      })
      .eq('id', mergedTrip.id);

    if (updateError) {
      return { error: updateError.message };
    }
    return { trip: mergedTrip, error: null };
  }

  // If another user owns this trip and RLS hid it from SELECT, don't try to re-insert their trip ID
  if (trip.ownerUserId && trip.ownerUserId !== userId) {
    return { error: null };
  }

  const ownedTrip: Trip = {
    ...attachOwnerId(trip, userId),
    updatedAt: now,
  };
  const { error: insertError } = await supabase.from('trip_snapshots').insert({
    id: ownedTrip.id,
    invite_code: ownedTrip.inviteCode,
    name: ownedTrip.name,
    owner_id: userId,
    payload: ownedTrip,
    updated_at: now,
  });

  if (insertError) {
    // 23505 = trip already exists in cloud owned by another account not shared with this user
    if (insertError.code === '23505') {
      return { error: null };
    }
    return { error: insertError.message };
  }
  return { trip: ownedTrip, error: null };
}

/**
 * Enrolls the authenticated user into a friend's trip via the hardened RPC
 * `join_trip_by_invite_code` and returns the trip snapshot.
 */
export async function fetchTripByInviteCode(
  inviteCode: string
): Promise<{ trip: Trip | null; error: string | null }> {
  if (!supabase) {
    return {
      trip: null,
      error: 'Connect Supabase in .env to join trips across devices.',
    };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    return {
      trip: null,
      error: 'Sign in with Google or email first to join a shared trip.',
    };
  }

  const { data, error } = await supabase.rpc('join_trip_by_invite_code', {
    p_invite_code: inviteCode.trim().toUpperCase(),
  });

  if (error) return { trip: null, error: error.message };
  if (!data) return { trip: null, error: 'No trip found with that invite code.' };

  let joinedTrip = data as Trip;
  if (!joinedTrip.ownerUserId && joinedTrip.id) {
    const { data: meta } = await supabase
      .from('trip_snapshots')
      .select('owner_id')
      .eq('id', joinedTrip.id)
      .maybeSingle();
    joinedTrip = attachOwnerId(joinedTrip, meta?.owner_id);
  }
  return { trip: joinedTrip, error: null };
}

export async function fetchCloudTrips(): Promise<{ trips: Trip[]; error: string | null }> {
  if (!supabase) return { trips: [], error: null };
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return { trips: [], error: null };

  const { data, error } = await supabase
    .from('trip_snapshots')
    .select('owner_id, payload')
    .order('updated_at', { ascending: false });

  if (error) return { trips: [], error: error.message };
  const trips = (data ?? [])
    .map((row) =>
      row.payload ? attachOwnerId(row.payload as Trip, row.owner_id as string | null) : null
    )
    .filter((t): t is Trip => Boolean(t?.id));
  return { trips, error: null };
}

export function subscribeToTripRealtime(
  tripId: string,
  onUpdate: (updatedTrip: Trip) => void,
  onDelete?: (deletedTripId: string) => void
): () => void {
  if (!supabase) return () => {};

  const channel = supabase
    .channel(`trip-sync-${tripId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'trip_snapshots',
        filter: `id=eq.${tripId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          onDelete?.(tripId);
          return;
        }
        const record = payload.new as { owner_id?: string | null; payload?: Trip } | null;
        if (record?.payload?.id) {
          onUpdate(attachOwnerId(record.payload, record.owner_id));
        }
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Leaves a joined trip cleanly:
 * 1. Pushes the updated trip payload (without this user in `members`) while RLS still allows UPDATE.
 * 2. Deletes the user's membership row from `trip_memberships`.
 */
export async function leaveTripCloud(
  updatedTripWithoutMe: Trip
): Promise<{ error: string | null }> {
  if (!supabase) return { error: null };
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return { error: null };

  // Update the trip snapshot first so friends see us removed from Members
  await upsertTripToCloud(updatedTripWithoutMe).catch(() => {});

  const { error } = await supabase
    .from('trip_memberships')
    .delete()
    .eq('trip_id', updatedTripWithoutMe.id)
    .eq('user_id', userId);

  if (error) return { error: error.message };
  return { error: null };
}

/**
 * Permanently deletes a trip hosted (owned) by the signed-in user along with
 * its cloud receipt/document storage folder.
 */
export async function deleteTripCloud(
  tripId: string
): Promise<{ error: string | null }> {
  if (!supabase) return { error: null };
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) return { error: null };

  // Best-effort cleanup of cloud receipt & doc files under this trip folder
  for (const bucket of ['receipts', 'trip-docs']) {
    try {
      const { data: files } = await supabase.storage
        .from(bucket)
        .list(tripId, { limit: 100 });
      if (files && files.length > 0) {
        const paths = files.map((f) => `${tripId}/${f.name}`);
        await supabase.storage.from(bucket).remove(paths);
      }
    } catch {
      // Ignore storage cleanup failure so DB deletion still succeeds
    }
  }

  const { error } = await supabase
    .from('trip_snapshots')
    .delete()
    .eq('id', tripId)
    .eq('owner_id', userId);

  if (error) return { error: error.message };
  return { error: null };
}

/**
 * Permanently deletes the signed-in user's account, profile photo, hosted trips,
 * and memberships via the JWT-verified `delete-account` Edge Function.
 */
export async function deleteAccountCloud(): Promise<{ error: string | null }> {
  if (!supabase) {
    return { error: 'Cloud backend is not configured.' };
  }
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) {
    return { error: 'Please sign in first.' };
  }

  const { data, error } = await supabase.functions.invoke('delete-account', {
    method: 'POST',
  });

  if (error) {
    return { error: error.message || 'Could not delete account.' };
  }
  const payload = data as { deleted?: boolean; error?: string } | null;
  if (payload?.error) {
    return { error: payload.error };
  }
  return { error: null };
}

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length * 3) / 4 - padding);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = chars.indexOf(clean[i]);
    const b = chars.indexOf(clean[i + 1]);
    const c = chars.indexOf(clean[i + 2]);
    const d = chars.indexOf(clean[i + 3]);
    out[p++] = (a << 2) | (b >> 4);
    if (c >= 0 && p < out.length) out[p++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0 && p < out.length) out[p++] = ((c & 3) << 6) | d;
  }
  return out;
}

/**
 * Uploads a receipt photo into the trip-scoped folder `receipts/{tripId}/{expenseId}.{ext}`
 * so every member on the trip can view the original bill across devices.
 */
export async function uploadReceiptPhoto(params: {
  tripId: string;
  expenseId: string;
  uri?: string;
  base64?: string | null;
  mimeType?: string;
}): Promise<{ path: string | null; error: string | null }> {
  if (!supabase) return { path: null, error: null };
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return { path: null, error: null };

  const mimeType = params.mimeType || 'image/jpeg';
  const ext = mimeType.includes('png')
    ? 'png'
    : mimeType.includes('webp')
      ? 'webp'
      : 'jpg';
  const path = `${params.tripId}/${params.expenseId}.${ext}`;

  try {
    let body: Blob | Uint8Array | null = null;
    if (params.base64) {
      body = base64ToUint8Array(params.base64);
    } else if (params.uri) {
      const resp = await fetch(params.uri);
      body = await resp.blob();
    }

    if (!body) return { path: null, error: 'No image data to upload.' };

    const { error } = await supabase.storage
      .from('receipts')
      .upload(path, body, { contentType: mimeType, upsert: true });

    if (error) return { path: null, error: error.message };
    signedUrlCache.delete(path);
    return { path, error: null };
  } catch (err) {
    return {
      path: null,
      error: err instanceof Error ? err.message : 'Receipt upload failed.',
    };
  }
}

export async function getReceiptSignedUrl(
  storagePath: string
): Promise<{ url: string | null; error: string | null }> {
  if (!supabase || !storagePath) return { url: null, error: null };

  const cached = signedUrlCache.get(storagePath);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { url: cached.url, error: null };
  }

  const { data, error } = await supabase.storage
    .from('receipts')
    .createSignedUrl(storagePath, 3600);

  if (error || !data?.signedUrl) {
    return { url: null, error: error?.message ?? 'Could not load receipt.' };
  }

  signedUrlCache.set(storagePath, {
    url: data.signedUrl,
    expiresAt: Date.now() + 45 * 60_000,
  });

  return { url: data.signedUrl, error: null };
}
