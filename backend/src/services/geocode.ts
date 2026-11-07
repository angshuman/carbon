import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface GeocodeResult {
  placeId?: string;
  address: string;
  lat: number;
  lng: number;
  displayName: string;
  /**
   * Approximate area bounds when the geocoder knows an extent
   * (city, park, admin region). Used to frame the map before drawing an AOI.
   */
  bbox?: {
    south: number;
    west: number;
    north: number;
    east: number;
  };
}

/**
 * Geocode a free-text query via Google Geocoding API when key is set;
 * otherwise use OpenStreetMap Nominatim (no key, rate-limited).
 * Falls back to Nominatim if Google errors or returns zero results for a query
 * that Nominatim can still resolve (e.g. Indian place names).
 */
export async function geocodeSearch(query: string): Promise<GeocodeResult[]> {
  const q = query.trim();
  if (!q) return [];

  const googleKey = (env.googleMapsApiKey || '').trim();
  if (googleKey) {
    try {
      const google = await googleGeocode(q);
      if (google.length > 0) return google;
    } catch (err) {
      console.warn(
        'Google geocode failed, falling back to Nominatim:',
        err instanceof Error ? err.message : err
      );
    }
  }
  return nominatimGeocode(q);
}

export interface ReverseGeocodeResult {
  displayName: string;
  address: string;
  lat: number;
  lng: number;
  /** Structured place parts when available (nearest → coarsest) */
  components: {
    /** Street / house — usually too fine for report titles */
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    village?: string;
    hamlet?: string;
    locality?: string;
    town?: string;
    city?: string;
    cityDistrict?: string;
    municipality?: string;
    /** e.g. taluk / community development block */
    county?: string;
    /** e.g. South 24 Parganas */
    stateDistrict?: string;
    state?: string;
    region?: string;
    postcode?: string;
    country?: string;
  };
}

/**
 * Reverse-geocode a point to an approximate place name / address.
 * Best-effort: returns null on network/API failure so callers can fall back.
 */
export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<ReverseGeocodeResult | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    if (env.googleMapsApiKey) {
      return await googleReverse(lat, lng);
    }
    return await nominatimReverse(lat, lng);
  } catch {
    return null;
  }
}

async function googleReverse(
  lat: number,
  lng: number
): Promise<ReverseGeocodeResult | null> {
  // No result_type filter — we want neighbourhood/sublocality when available,
  // not only city-level political entities (which pull distant metro names).
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('latlng', `${lat},${lng}`);
  url.searchParams.set('key', env.googleMapsApiKey);

  const res = await fetch(url.toString());
  if (!res.ok) return null;
  const data = (await res.json()) as {
    status: string;
    results: Array<{
      formatted_address: string;
      types?: string[];
      address_components: Array<{
        long_name: string;
        short_name: string;
        types: string[];
      }>;
      geometry: { location: { lat: number; lng: number } };
    }>;
  };
  if (data.status !== 'OK' || !data.results?.length) return null;

  // Prefer the most specific non-plus-code result
  const ranked = [...data.results].sort((a, b) => {
    const score = (r: (typeof data.results)[0]) => {
      const t = r.types || [];
      if (t.includes('street_address') || t.includes('premise')) return 0;
      if (t.includes('sublocality') || t.includes('neighborhood')) return 1;
      if (t.includes('locality')) return 2;
      if (t.includes('administrative_area_level_3')) return 3;
      if (t.includes('administrative_area_level_2')) return 4;
      return 5;
    };
    return score(a) - score(b);
  });
  return mapGoogleReverse(ranked[0], lat, lng);
}

function mapGoogleReverse(
  r: {
    formatted_address: string;
    address_components: Array<{
      long_name: string;
      short_name: string;
      types: string[];
    }>;
    geometry: { location: { lat: number; lng: number } };
  },
  lat: number,
  lng: number
): ReverseGeocodeResult {
  const byType = (t: string) =>
    r.address_components.find((c) => c.types.includes(t))?.long_name;
  return {
    displayName: r.formatted_address,
    address: r.formatted_address,
    lat: r.geometry?.location?.lat ?? lat,
    lng: r.geometry?.location?.lng ?? lng,
    components: {
      road: byType('route'),
      neighbourhood:
        byType('neighborhood') ||
        byType('sublocality_level_2') ||
        byType('sublocality_level_1') ||
        byType('sublocality'),
      suburb: byType('sublocality') || byType('sublocality_level_1'),
      locality: byType('locality'),
      village: byType('locality'),
      town: byType('postal_town') || byType('locality'),
      city: byType('locality') || byType('administrative_area_level_3'),
      cityDistrict: byType('administrative_area_level_3'),
      municipality: byType('administrative_area_level_3'),
      county: byType('administrative_area_level_2'),
      stateDistrict: byType('administrative_area_level_2'),
      state: byType('administrative_area_level_1'),
      region: byType('administrative_area_level_1'),
      postcode: byType('postal_code'),
      country: byType('country'),
    },
  };
}

async function nominatimReverse(
  lat: number,
  lng: number
): Promise<ReverseGeocodeResult | null> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  // 16 ≈ suburb / neighbourhood — nearer than city/metro (zoom 10–12)
  url.searchParams.set('zoom', '16');
  url.searchParams.set('accept-language', 'en');

  const res = await fetch(url.toString(), {
    headers: {
      'User-Agent':
        'CarbonCaptureApp/1.0 (https://github.com/carbon-capture; reverse-geocode)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    display_name?: string;
    lat?: string;
    lon?: string;
    address?: Record<string, string>;
    error?: string;
  };
  if (data.error || !data.display_name) return null;
  const a = data.address || {};
  return {
    displayName: data.display_name,
    address: data.display_name,
    lat: data.lat ? parseFloat(data.lat) : lat,
    lng: data.lon ? parseFloat(data.lon) : lng,
    components: {
      road: a.road || a.pedestrian,
      neighbourhood: a.neighbourhood || a.quarter,
      suburb: a.suburb || a.residential || a.city_block,
      village: a.village,
      hamlet: a.hamlet || a.isolated_dwelling,
      locality: a.locality,
      town: a.town,
      city: a.city,
      cityDistrict: a.city_district || a.district,
      municipality: a.municipality || a.borough,
      county: a.county,
      stateDistrict: a.state_district,
      state: a.state || a.province,
      region: a.region,
      postcode: a.postcode,
      country: a.country,
    },
  };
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
      geometry: {
        location: { lat: number; lng: number };
        viewport?: {
          southwest: { lat: number; lng: number };
          northeast: { lat: number; lng: number };
        };
        bounds?: {
          southwest: { lat: number; lng: number };
          northeast: { lat: number; lng: number };
        };
      };
    }>;
  };

  if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
    throw new AppError(`Geocoding error: ${data.status}`, 502);
  }

  return (data.results || []).slice(0, 8).map((r) => {
    const box = r.geometry.bounds || r.geometry.viewport;
    return {
      placeId: r.place_id,
      address: r.formatted_address,
      lat: r.geometry.location.lat,
      lng: r.geometry.location.lng,
      displayName: r.formatted_address,
      bbox: box
        ? {
            south: box.southwest.lat,
            west: box.southwest.lng,
            north: box.northeast.lat,
            east: box.northeast.lng,
          }
        : undefined,
    };
  });
}

async function nominatimGeocode(query: string): Promise<GeocodeResult[]> {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '8');
  url.searchParams.set('addressdetails', '0');
  // Prefer named places; still returns cities/villages without this filter if none match
  url.searchParams.set(
    'accept-language',
    'en'
  );

  const res = await fetch(url.toString(), {
    headers: {
      // Nominatim usage policy requires a valid identifying User-Agent
      'User-Agent': 'CarbonCaptureApp/1.0 (https://github.com/carbon-capture; map-search)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new AppError(
      `Geocoding request failed (${res.status})${body ? `: ${body.slice(0, 120)}` : ''}`,
      502
    );
  }

  const data = (await res.json()) as Array<{
    place_id: number;
    display_name: string;
    name?: string;
    lat: string;
    lon: string;
    /** Nominatim: [south, north, west, east] as strings */
    boundingbox?: [string, string, string, string];
  }>;

  if (!Array.isArray(data)) {
    throw new AppError('Geocoding returned unexpected response', 502);
  }

  return data.map((r) => {
    let bbox: GeocodeResult['bbox'];
    if (r.boundingbox && r.boundingbox.length === 4) {
      const south = parseFloat(r.boundingbox[0]);
      const north = parseFloat(r.boundingbox[1]);
      const west = parseFloat(r.boundingbox[2]);
      const east = parseFloat(r.boundingbox[3]);
      if ([south, north, west, east].every(Number.isFinite)) {
        bbox = { south, west, north, east };
      }
    }
    return {
      placeId: String(r.place_id),
      address: r.display_name,
      lat: parseFloat(r.lat),
      lng: parseFloat(r.lon),
      displayName: r.display_name,
      bbox,
    };
  });
}
