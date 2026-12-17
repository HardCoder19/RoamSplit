import { Platform } from 'react-native';
import { DestinationTheme } from '../types';
import { supabase } from '../services/supabase';

export const WIKIMEDIA_USER_AGENT = 'RoamSplit/1.0 (https://roamsplit.vercel.app)';

export const NATIVE_PHOTO_HEADERS: Record<string, string> = {
  'User-Agent': WIKIMEDIA_USER_AGENT,
  Accept: 'image/webp,image/jpeg,image/png,*/*',
};

const WIKI_API_HEADERS: Record<string, string> | undefined =
  Platform.OS === 'web'
    ? undefined
    : {
        'User-Agent': WIKIMEDIA_USER_AGENT,
        Accept: 'application/json',
      };

export interface LocationPhotoInput {
  placeName: string;
  title?: string;
  mapLocation?: string;
  country?: string;
  theme?: DestinationTheme;
  lat?: number;
  lng?: number;
}

const photoCache = new Map<string, string | null>();
const inflightRequests = new Map<string, Promise<string | null>>();

// If place-photo Edge Function reports GOOGLE_PLACES_API_KEY is not configured yet,
// skip extra round-trips for a few minutes and fall back directly to Wikimedia.
let placesUnconfiguredUntil = 0;

const BAD_IMAGE_PATTERN =
  /(\.svg(\?|$)|flag[_ -]?of|coat[_ -]?of[_ -]?arms|locator|location[_ -]?map|blank[_ -]?map|district[_ -]?map|emblem|seal[_ -]?of|[/_ -](logo|diagram|chart|signature)([/_ .-]|$))/i;

interface WikiPage {
  index?: number;
  title?: string;
  thumbnail?: {
    source?: string;
    width?: number;
    height?: number;
  };
  imageinfo?: {
    thumburl?: string;
    url?: string;
    width?: number;
    height?: number;
  }[];
}

function normalizeInput(
  inputOrPlace: string | LocationPhotoInput,
  country?: string,
  theme?: DestinationTheme
): LocationPhotoInput {
  if (typeof inputOrPlace === 'string') {
    return { placeName: inputOrPlace, country, theme };
  }
  return inputOrPlace;
}

function buildSpecificQuery(input: LocationPhotoInput): string {
  const cleanMap = (input.mapLocation ?? '').trim();
  const cleanTitle = (input.title ?? '').trim();
  const cleanPlace = (input.placeName ?? '').trim();
  const cleanCountry = (input.country ?? '').trim();

  if (cleanMap) {
    if (cleanCountry && !cleanMap.toLowerCase().includes(cleanCountry.toLowerCase())) {
      return `${cleanMap}, ${cleanCountry}`;
    }
    return cleanMap;
  }

  if (cleanTitle && cleanPlace) {
    const titleLower = cleanTitle.toLowerCase();
    const placeLower = cleanPlace.toLowerCase();
    const base = titleLower.includes(placeLower)
      ? cleanTitle
      : `${cleanTitle}, ${cleanPlace}`;
    if (cleanCountry && !base.toLowerCase().includes(cleanCountry.toLowerCase())) {
      return `${base}, ${cleanCountry}`;
    }
    return base;
  }

  const base = cleanTitle || cleanPlace;
  if (cleanCountry && base && !base.toLowerCase().includes(cleanCountry.toLowerCase())) {
    return `${base}, ${cleanCountry}`;
  }
  return base;
}

function buildCacheKey(input: LocationPhotoInput): string {
  const specific = buildSpecificQuery(input).toLowerCase();
  const place = (input.placeName ?? '').trim().toLowerCase();
  const country = (input.country ?? '').trim().toLowerCase();
  return `${specific}|${place}|${country}`;
}

function isUsablePhotoUrl(url: string | undefined, width?: number, height?: number): url is string {
  if (!url) return false;
  if (BAD_IMAGE_PATTERN.test(url)) return false;
  if (!/\.(jpe?g|webp|png)(\?|$)/i.test(url)) return false;
  if (width && height && width < 240) return false;
  return true;
}

async function fetchGooglePlacePhoto(
  query: string,
  lat?: number,
  lng?: number,
  forceRefresh = false
): Promise<string | null> {
  if (!supabase || !query.trim()) return null;
  if (!forceRefresh && Date.now() < placesUnconfiguredUntil) return null;

  try {
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) return null;

    const { data, error } = await supabase.functions.invoke('place-photo', {
      body: {
        query,
        lat: Number.isFinite(lat) ? lat : undefined,
        lng: Number.isFinite(lng) ? lng : undefined,
        forceRefresh,
      },
    });

    if (error || !data) return null;
    if (data.configured === false) {
      placesUnconfiguredUntil = Date.now() + 5 * 60 * 1000;
      return null;
    }
    return typeof data.url === 'string' && data.url.startsWith('http') ? data.url : null;
  } catch {
    return null;
  }
}

async function searchWikipediaPhoto(
  query: string
): Promise<{ url: string | null; ok: boolean }> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrsearch: query,
    gsrlimit: '6',
    prop: 'pageimages',
    piprop: 'thumbnail',
    pithumbsize: '1000',
    pilicense: 'any',
  });

  const res = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: WIKI_API_HEADERS,
  });
  if (!res.ok) return { url: null, ok: false };

  const data = (await res.json()) as {
    query?: { pages?: Record<string, WikiPage> };
  };
  const pages = Object.values(data.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99)
  );

  // First pass: prefer landscape photographs
  for (const page of pages) {
    const thumb = page.thumbnail;
    if (
      isUsablePhotoUrl(thumb?.source, thumb?.width, thumb?.height) &&
      (!thumb?.width || !thumb?.height || thumb.width >= thumb.height * 0.85)
    ) {
      return { url: thumb!.source!, ok: true };
    }
  }

  // Second pass: accept any valid photograph
  for (const page of pages) {
    const thumb = page.thumbnail;
    if (isUsablePhotoUrl(thumb?.source, thumb?.width, thumb?.height)) {
      return { url: thumb!.source!, ok: true };
    }
  }

  return { url: null, ok: true };
}

async function searchCommonsPhoto(
  query: string
): Promise<{ url: string | null; ok: boolean }> {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    origin: '*',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `${query} filetype:bitmap`,
    gsrlimit: '6',
    prop: 'imageinfo',
    iiprop: 'url|size',
    iiurlwidth: '1000',
  });

  const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
    headers: WIKI_API_HEADERS,
  });
  if (!res.ok) return { url: null, ok: false };

  const data = (await res.json()) as {
    query?: { pages?: Record<string, WikiPage> };
  };
  const pages = Object.values(data.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99)
  );

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    const url = info?.thumburl || info?.url;
    if (
      isUsablePhotoUrl(url, info?.width, info?.height) &&
      (!info?.width || !info?.height || info.width >= info.height * 0.85)
    ) {
      return { url, ok: true };
    }
  }

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    const url = info?.thumburl || info?.url;
    if (isUsablePhotoUrl(url, info?.width, info?.height)) {
      return { url, ok: true };
    }
  }

  return { url: null, ok: true };
}

export function getCachedLocationPhoto(
  inputOrPlace: string | LocationPhotoInput,
  country?: string
): string | null | undefined {
  const input = normalizeInput(inputOrPlace, country);
  return photoCache.get(buildCacheKey(input));
}

export async function fetchLocationPhoto(
  inputOrPlace: string | LocationPhotoInput,
  country?: string,
  theme?: DestinationTheme,
  options?: { forceRefresh?: boolean }
): Promise<string | null> {
  const input = normalizeInput(inputOrPlace, country, theme);
  const cleanPlace = (input.placeName ?? '').trim();
  const cleanCountry = (input.country ?? '').trim();
  const specificQuery = buildSpecificQuery(input);
  if (!specificQuery && !cleanPlace) return null;

  const cacheKey = buildCacheKey(input);
  if (!options?.forceRefresh && photoCache.has(cacheKey)) {
    return photoCache.get(cacheKey) ?? null;
  }

  if (!options?.forceRefresh) {
    const existing = inflightRequests.get(cacheKey);
    if (existing) return existing;
  }

  const task = (async (): Promise<string | null> => {
    try {
      // 1. Primary: Google Places API (New) via cached Supabase Edge Function
      if (specificQuery) {
        const googleUrl = await fetchGooglePlacePhoto(
          specificQuery,
          input.lat,
          input.lng,
          Boolean(options?.forceRefresh)
        );
        if (googleUrl) {
          photoCache.set(cacheKey, googleUrl);
          return googleUrl;
        }
      }

      // 2. Fallback: Wikipedia & Wikimedia Commons (venue-specific queries first)
      const strippedPlace = cleanPlace
        .replace(/^(arrival|departure|check-?in|stay|hotel|visit|explore)\s+(at|in|to|from)\s+/i, '')
        .trim();

      const queries = Array.from(
        new Set(
          [
            specificQuery,
            input.mapLocation?.trim(),
            input.title?.trim(),
            cleanCountry && cleanPlace ? `${cleanPlace}, ${cleanCountry}` : cleanPlace,
            cleanPlace,
            strippedPlace && strippedPlace !== cleanPlace ? strippedPlace : null,
            cleanPlace.split(',')[0]?.trim(),
          ].filter((q): q is string => Boolean(q))
        )
      );

      let hadNetworkError = false;

      for (const q of queries) {
        const wikiRes = await searchWikipediaPhoto(q);
        if (!wikiRes.ok) hadNetworkError = true;
        if (wikiRes.url) {
          photoCache.set(cacheKey, wikiRes.url);
          return wikiRes.url;
        }
      }

      for (const q of queries.slice(0, 2)) {
        const commonsRes = await searchCommonsPhoto(q);
        if (!commonsRes.ok) hadNetworkError = true;
        if (commonsRes.url) {
          photoCache.set(cacheKey, commonsRes.url);
          return commonsRes.url;
        }
      }

      if (cleanCountry) {
        const countryRes = await searchWikipediaPhoto(cleanCountry);
        if (!countryRes.ok) hadNetworkError = true;
        if (countryRes.url) {
          photoCache.set(cacheKey, countryRes.url);
          return countryRes.url;
        }
      }

      if (!hadNetworkError) {
        photoCache.set(cacheKey, null);
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightRequests.delete(cacheKey);
    }
  })();

  inflightRequests.set(cacheKey, task);
  return task;
}

export function prefetchLocationPhotos(
  stops: {
    placeName: string;
    title?: string;
    mapLocation?: string;
    country?: string;
    imageUrl?: string;
    theme?: DestinationTheme;
    lat?: number;
    lng?: number;
  }[]
): void {
  stops.forEach((stop) => {
    if (!stop.imageUrl && (stop.mapLocation || stop.title || stop.placeName)) {
      void fetchLocationPhoto({
        placeName: stop.placeName,
        title: stop.title,
        mapLocation: stop.mapLocation,
        country: stop.country,
        theme: stop.theme,
        lat: stop.lat,
        lng: stop.lng,
      });
    }
  });
}
