import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface GeocodeResult {
  placeId?: string;
  address: string;
  lat: number;
  lng: number;
  displayName: string;
}

/**
 * Geocode a free-text query via Google Geocoding API when key is set;
 * otherwise use OpenStreetMap Nominatim (no key, rate-limited).
 */
export async function geocodeSearch(query: string): Promise<GeocodeResult[]> {
  if (!query.trim()) return [];

  if (env.googleMapsApiKey) {
    return googleGeocode(query);
  }
  return nominatimGeocode(query);
}

async function googleGeocode(query: string): Promise<GeocodeResult[]> {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('address', query);
  url.searchParams.set('key', env.googleMapsApiKey);

  const res = await fetch(url.toString());
  if (!res.ok) throw new AppError('Geocoding request failed', 502);
  const data = (await res.json()) as {
    status: string;
    results: Array<{
      place_id: string;
      formatted_address: string;
      geometry: { location: { lat: number; lng: number } };
    }>;
  };

  if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
    throw new AppError(`Geocoding error: ${data.status}`, 502);
  }

  return (data.results || []).slice(0, 8).map((r) => ({
    placeId: r.place_id,
    address: r.formatted_address,
    lat: r.geometry.location.lat,
    lng: r.geometry.location.lng,
    displayName: r.formatted_address,
  }));
}

async function nominatimGeocode(query: string): Promise<GeocodeResult[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '8');

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'CarbonCaptureApp/1.0 (dev)' },
  });
  if (!res.ok) throw new AppError('Geocoding request failed', 502);

  const data = (await res.json()) as Array<{
    place_id: number;
    display_name: string;
    lat: string;
    lon: string;
  }>;

  return data.map((r) => ({
    placeId: String(r.place_id),
    address: r.display_name,
    lat: parseFloat(r.lat),
    lng: parseFloat(r.lon),
    displayName: r.display_name,
  }));
}
