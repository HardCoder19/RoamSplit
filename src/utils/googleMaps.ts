import { Linking, Platform } from 'react-native';
import { ItineraryStop, TransportMode } from '../types';

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

const GENERIC_TITLE_PATTERN =
  /^(arrival|departure|check-?in|check-?out|breakfast|lunch|dinner|brunch|coffee|drinks|free time|rest|relax|explore|travel|transit|transfer|drive|walk|flight|train|hotel|stay)$/i;

function sanitizeQueryPiece(value: string): string {
  return value.replace(/[|]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Resolves a distinct, Google-Maps-searchable location string for an activity.
 * Combines activity title + placeName + country when title names a specific venue
 * or landmark so multiple activities in the same city stay distinct stops on a route.
 */
export function getStopMapQuery(
  stop: Pick<ItineraryStop, 'title' | 'placeName' | 'country' | 'mapLocation'>
): string {
  const custom = stop.mapLocation?.trim();
  if (custom && !isHttpUrl(custom)) {
    return sanitizeQueryPiece(custom);
  }

  const title = sanitizeQueryPiece(stop.title ?? '');
  const place = sanitizeQueryPiece(stop.placeName ?? '');
  const country = sanitizeQueryPiece(stop.country ?? '');

  const parts: string[] = [];

  if (
    title &&
    !GENERIC_TITLE_PATTERN.test(title) &&
    (!place || !place.toLowerCase().includes(title.toLowerCase()))
  ) {
    parts.push(title);
  }

  if (place) {
    const alreadyInTitle =
      parts.length > 0 && parts[0].toLowerCase().includes(place.toLowerCase());
    if (!alreadyInTitle) {
      parts.push(place);
    }
  }

  if (country) {
    const joinedLower = parts.join(', ').toLowerCase();
    if (!joinedLower.includes(country.toLowerCase())) {
      parts.push(country);
    }
  }

  return parts.join(', ') || place || title;
}

/**
 * Short display label shown next to the Google Maps pin on each activity card.
 */
export function getStopMapDisplayLabel(
  stop: Pick<ItineraryStop, 'placeName' | 'country' | 'mapLocation'>
): string {
  const custom = stop.mapLocation?.trim();
  if (custom) {
    if (isHttpUrl(custom)) {
      return stop.placeName || 'Pinned in Google Maps';
    }
    return custom;
  }
  return stop.country && !stop.placeName.toLowerCase().includes(stop.country.toLowerCase())
    ? `${stop.placeName}, ${stop.country}`
    : stop.placeName;
}

function mapTransportToGoogleMode(mode?: TransportMode): 'driving' | 'walking' | 'transit' {
  if (mode === 'walk') return 'walking';
  if (mode === 'train') return 'transit';
  return 'driving';
}

/**
 * Opens a specific activity location pinned in Google Maps.
 */
export function buildGoogleMapsPlaceUrl(
  stop: Pick<ItineraryStop, 'title' | 'placeName' | 'country' | 'mapLocation'>
): string {
  const custom = stop.mapLocation?.trim();
  if (custom && isHttpUrl(custom)) {
    return custom;
  }
  const query = getStopMapQuery(stop);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * Starts Google Maps navigation from the user's current GPS location to a single activity.
 */
export function buildGoogleMapsNavigationUrl(
  stop: Pick<ItineraryStop, 'title' | 'placeName' | 'country' | 'mapLocation' | 'transportFromPrev'>
): string {
  const custom = stop.mapLocation?.trim();
  if (custom && isHttpUrl(custom)) {
    return custom;
  }
  const destination = getStopMapQuery(stop);
  const travelmode = mapTransportToGoogleMode(stop.transportFromPrev);
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    destination
  )}&travelmode=${travelmode}&dir_action=navigate`;
}

/**
 * Builds a multi-stop Google Maps route starting from the user's current GPS location
 * through every stop in the selected day:
 * origin = omitted (Your Location), waypoints = Stop 1..N-1 (%7C-separated), destination = Stop N.
 */
export function buildGoogleMapsDayRouteUrl(stops: ItineraryStop[]): string | null {
  if (stops.length === 0) return null;

  const uniqueQueries: string[] = [];
  for (const s of stops) {
    const q = getStopMapQuery(s);
    if (!q) continue;
    const prev = uniqueQueries[uniqueQueries.length - 1];
    if (!prev || prev.toLowerCase() !== q.toLowerCase()) {
      uniqueQueries.push(q);
    }
  }

  if (uniqueQueries.length === 0) return null;
  if (uniqueQueries.length === 1) {
    return buildGoogleMapsNavigationUrl(stops[0]);
  }

  // Google Maps supports up to 9 intermediate waypoints + 1 final destination from Your Location
  const capped = uniqueQueries.slice(0, 10);
  const destination = capped[capped.length - 1];
  const waypoints = capped.slice(0, -1);

  // Google Maps does not support multi-stop waypoints in transit mode
  const allWalking = stops.every((s) => s.transportFromPrev === 'walk');
  const travelmode = allWalking ? 'walking' : 'driving';

  const encodedDestination = encodeURIComponent(destination);
  const waypointsParam =
    waypoints.length > 0
      ? `&waypoints=${waypoints.map((w) => encodeURIComponent(w)).join('%7C')}`
      : '';

  return `https://www.google.com/maps/dir/?api=1&destination=${encodedDestination}${waypointsParam}&travelmode=${travelmode}`;
}

/**
 * Launches Google Maps cleanly on Web (new tab / mobile app handoff) and Android/iOS native.
 */
export async function openGoogleMapsUrl(url: string | null): Promise<void> {
  if (!url) return;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    await Linking.openURL(url);
  } catch {
    // Fallback ignored if device cannot handle URL
  }
}
