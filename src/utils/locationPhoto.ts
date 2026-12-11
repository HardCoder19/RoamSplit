import { Platform } from 'react-native';
import { DestinationTheme } from '../types';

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

const photoCache = new Map<string, string | null>();
const inflightRequests = new Map<string, Promise<string | null>>();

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

function isUsablePhotoUrl(url: string | undefined, width?: number, height?: number): url is string {
  if (!url) return false;
  if (BAD_IMAGE_PATTERN.test(url)) return false;
  if (!/\.(jpe?g|webp|png)(\?|$)/i.test(url)) return false;
  if (width && height && width < 240) return false;
  return true;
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

export function getCachedLocationPhoto(placeName: string, country?: string): string | null | undefined {
  const key = `${placeName.trim().toLowerCase()}|${(country ?? '').trim().toLowerCase()}`;
  return photoCache.get(key);
}

export async function fetchLocationPhoto(
  placeName: string,
  country?: string,
  _theme?: DestinationTheme
): Promise<string | null> {
  const cleanPlace = placeName.trim();
  const cleanCountry = (country ?? '').trim();
  if (!cleanPlace) return null;

  const cacheKey = `${cleanPlace.toLowerCase()}|${cleanCountry.toLowerCase()}`;
  if (photoCache.has(cacheKey)) {
    return photoCache.get(cacheKey) ?? null;
  }

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    try {
      const strippedPlace = cleanPlace
        .replace(/^(arrival|departure|check-?in|stay|hotel|visit|explore)\s+(at|in|to|from)\s+/i, '')
        .trim();

      const queries = Array.from(
        new Set(
          [
            cleanCountry ? `${cleanPlace}, ${cleanCountry}` : cleanPlace,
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

      const commonsRes = await searchCommonsPhoto(queries[0]);
      if (!commonsRes.ok) hadNetworkError = true;
      if (commonsRes.url) {
        photoCache.set(cacheKey, commonsRes.url);
        return commonsRes.url;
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
  stops: { placeName: string; country?: string; imageUrl?: string; theme?: DestinationTheme }[]
): void {
  stops.forEach((stop) => {
    if (!stop.imageUrl && stop.placeName) {
      void fetchLocationPhoto(stop.placeName, stop.country, stop.theme);
    }
  });
}
