// Supabase Edge Function: place-photo
// Fetches the best place/shop-specific photograph from Google Places API (New)
// and caches the resolved Google CDN photo URL in public.place_photo_cache so each
// venue is only looked up once.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const HIT_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MISS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface PlacePhotoCandidate {
  name?: string;
  widthPx?: number;
  heightPx?: number;
}

interface PlacesTextSearchResponse {
  places?: Array<{
    id?: string;
    displayName?: { text?: string };
    photos?: PlacePhotoCandidate[];
  }>;
}

function pickBestPhoto(photos: PlacePhotoCandidate[] | undefined): PlacePhotoCandidate | null {
  if (!Array.isArray(photos) || photos.length === 0) return null;
  const valid = photos.filter((p) => Boolean(p?.name));
  if (valid.length === 0) return null;

  // Prefer crisp landscape photos (ideal for the wide hero stage)
  const landscape = valid
    .filter((p) => (p.widthPx ?? 0) >= (p.heightPx ?? 0) * 1.05 && (p.widthPx ?? 0) >= 600)
    .sort((a, b) => (b.widthPx ?? 0) - (a.widthPx ?? 0));

  if (landscape.length > 0) return landscape[0];

  // Fallback to largest available photo
  return [...valid].sort(
    (a, b) => (b.widthPx ?? 0) * (b.heightPx ?? 0) - (a.widthPx ?? 0) * (a.heightPx ?? 0)
  )[0];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const apiKey = (
      Deno.env.get('GOOGLE_PLACES_API_KEY') ||
      Deno.env.get('google_places_api_key')
    )?.trim();

    if (!apiKey) {
      return new Response(
        JSON.stringify({ url: null, configured: false }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json();
    const rawQuery = typeof body?.query === 'string' ? body.query.trim() : '';
    const lat = typeof body?.lat === 'number' && Number.isFinite(body.lat) ? body.lat : null;
    const lng = typeof body?.lng === 'number' && Number.isFinite(body.lng) ? body.lng : null;
    const forceRefresh = Boolean(body?.forceRefresh);

    if (!rawQuery) {
      return new Response(
        JSON.stringify({ url: null, configured: true }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const cacheKey = rawQuery.toLowerCase().replace(/\s+/g, ' ').slice(0, 220);

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const supabaseAdmin =
      supabaseUrl && serviceRoleKey
        ? createClient(supabaseUrl, serviceRoleKey, {
            auth: { autoRefreshToken: false, persistSession: false },
          })
        : null;

    // 1. Check Supabase cache first
    if (supabaseAdmin && !forceRefresh) {
      const { data: cached } = await supabaseAdmin
        .from('place_photo_cache')
        .select('photo_url, place_name, updated_at')
        .eq('cache_key', cacheKey)
        .maybeSingle();

      if (cached?.updated_at) {
        const ageMs = Date.now() - new Date(cached.updated_at).getTime();
        const ttl = cached.photo_url ? HIT_TTL_MS : MISS_TTL_MS;
        if (ageMs < ttl) {
          return new Response(
            JSON.stringify({
              url: cached.photo_url ?? null,
              placeName: cached.place_name ?? null,
              configured: true,
              cached: true,
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
      }
    }

    // 2. Query Google Places API (New) Text Search with minimal Field Mask
    const searchPayload: Record<string, unknown> = {
      textQuery: rawQuery,
      maxResultCount: 3,
    };
    if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      searchPayload.locationBias = {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: 15000.0,
        },
      };
    }

    const searchRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.photos',
      },
      body: JSON.stringify(searchPayload),
      signal: AbortSignal.timeout(10_000),
    });

    if (!searchRes.ok) {
      const errText = await searchRes.text();
      console.warn(
        JSON.stringify({
          event: 'places_search_failed',
          status: searchRes.status,
          query: rawQuery,
          error: errText.slice(0, 240),
        })
      );
      return new Response(
        JSON.stringify({ url: null, configured: true, error: `Places API (${searchRes.status})` }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const searchData = (await searchRes.json()) as PlacesTextSearchResponse;
    const matchedPlace = (searchData.places ?? []).find(
      (p) => Array.isArray(p.photos) && p.photos.length > 0
    );
    const bestPhoto = pickBestPhoto(matchedPlace?.photos);

    let photoUrl: string | null = null;
    const resolvedPlaceName = matchedPlace?.displayName?.text ?? null;

    // 3. Resolve direct CDN photoUri without exposing API key
    if (bestPhoto?.name) {
      const mediaUrl = `https://places.googleapis.com/v1/${bestPhoto.name}/media?maxWidthPx=1200&skipHttpRedirect=true`;
      const mediaRes = await fetch(mediaUrl, {
        headers: { 'X-Goog-Api-Key': apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      if (mediaRes.ok) {
        const mediaJson = (await mediaRes.json()) as { photoUri?: string };
        if (mediaJson.photoUri && /^https?:\/\//i.test(mediaJson.photoUri)) {
          photoUrl = mediaJson.photoUri;
        }
      }
    }

    // 4. Persist in Supabase cache so repeated views cost $0
    if (supabaseAdmin) {
      await supabaseAdmin.from('place_photo_cache').upsert(
        {
          cache_key: cacheKey,
          query: rawQuery,
          photo_url: photoUrl,
          place_name: resolvedPlaceName,
          source: 'google_places',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'cache_key' }
      );
    }

    return new Response(
      JSON.stringify({
        url: photoUrl,
        placeName: resolvedPlaceName,
        configured: true,
        cached: false,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: 'place_photo_error',
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return new Response(
      JSON.stringify({ url: null, configured: true }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
