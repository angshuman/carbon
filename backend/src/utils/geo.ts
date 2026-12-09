/**
 * Lightweight geospatial helpers (no heavy GIS deps required for MVP).
 * Uses spherical approximation for polygon area.
 */

import type { IRegionGeometry } from '../models/Region';

const EARTH_RADIUS_M = 6378137;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Great-circle distance. Each point is `[lng, lat]`. */
export function distanceMeters(
  a: [number, number],
  b: [number, number]
): number {
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Ring is [lng, lat][] — first/last may or may not be closed */
function ringAreaM2(ring: number[][]): number {
  if (ring.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[(i + 1) % ring.length];
    total +=
      toRad(lng2 - lng1) *
      (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

export function polygonAreaHa(
  geometry: { type: string; coordinates: unknown }
): number {
  const m2ToHa = 1 / 10000;
  if (geometry.type === 'Polygon') {
    const coords = geometry.coordinates as number[][][];
    if (!coords?.length) return 0;
    let area = ringAreaM2(coords[0]);
    // subtract holes
    for (let i = 1; i < coords.length; i++) {
      area -= ringAreaM2(coords[i]);
    }
    return Math.max(0, area * m2ToHa);
  }
  if (geometry.type === 'MultiPolygon') {
    const coords = geometry.coordinates as number[][][][];
    let area = 0;
    for (const poly of coords) {
      area += polygonAreaHa({ type: 'Polygon', coordinates: poly });
    }
    return area;
  }
  return 0;
}

export function polygonCentroid(geometry: {
  type: string;
  coordinates: unknown;
}): [number, number] | null {
  let ring: number[][] | undefined;
  if (geometry.type === 'Polygon') {
    ring = (geometry.coordinates as number[][][])[0];
  } else if (geometry.type === 'MultiPolygon') {
    ring = (geometry.coordinates as number[][][][])[0]?.[0];
  }
  if (!ring?.length) return null;
  let x = 0;
  let y = 0;
  let n = 0;
  for (const [lng, lat] of ring) {
    if (typeof lng === 'number' && typeof lat === 'number') {
      x += lng;
      y += lat;
      n++;
    }
  }
  if (!n) return null;
  return [x / n, y / n];
}

/** Build a small square AOI around a point (degrees) — for geocode/search pin → region */
/** Outer ring vertices as {lng, lat}[] (closed ring may repeat first point) */
export function geometryVertices(geometry: {
  type: string;
  coordinates: unknown;
}): Array<{ lng: number; lat: number }> {
  let ring: number[][] | undefined;
  if (geometry.type === 'Polygon') {
    ring = (geometry.coordinates as number[][][])[0];
  } else if (geometry.type === 'MultiPolygon') {
    ring = (geometry.coordinates as number[][][][])[0]?.[0];
  }
  if (!ring?.length) return [];
  return ring
    .filter((c) => c.length >= 2)
    .map(([lng, lat]) => ({ lng, lat }));
}

export function geometryBbox(geometry: {
  type: string;
  coordinates: unknown;
}): { west: number; south: number; east: number; north: number } | null {
  const verts = geometryVertices(geometry);
  if (!verts.length) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const v of verts) {
    west = Math.min(west, v.lng);
    east = Math.max(east, v.lng);
    south = Math.min(south, v.lat);
    north = Math.max(north, v.lat);
  }
  return { west, south, east, north };
}

/**
 * Strip Mongoose subdocument wrappers / extra keys so Earth Engine sees a
 * plain GeoJSON Geometry. Passing a Mongoose object to ee.Geometry() encodes
 * as an unnamed computed value and GEE returns:
 *   Unknown reference to value named ''. Currently known value names are: [].
 */
export function toPlainGeometry(geometry: IRegionGeometry): IRegionGeometry {
  const maybeDoc = geometry as unknown as { toJSON?: () => unknown };
  const raw = JSON.parse(
    JSON.stringify(
      typeof maybeDoc.toJSON === 'function' ? maybeDoc.toJSON() : geometry
    )
  ) as { type?: string; coordinates?: unknown };

  const type = raw?.type;
  if (type !== 'Polygon' && type !== 'MultiPolygon') {
    throw new Error(`Unsupported GeoJSON type for Earth Engine: ${String(type)}`);
  }
  if (raw.coordinates == null) {
    throw new Error('Geometry is missing coordinates');
  }

  if (type === 'Polygon') {
    return {
      type,
      coordinates: (raw.coordinates as number[][][]).map(closeRing),
    };
  }
  return {
    type,
    coordinates: (raw.coordinates as number[][][][]).map((poly) =>
      poly.map(closeRing)
    ),
  };
}

function closeRing(ring: number[][]): number[][] {
  if (!Array.isArray(ring) || ring.length < 3) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (
    first &&
    last &&
    first[0] === last[0] &&
    first[1] === last[1] &&
    first.length === last.length
  ) {
    return ring;
  }
  return [...ring, [...first]];
}

export function squareAroundPoint(
  lng: number,
  lat: number,
  halfSideKm = 1
): { type: 'Polygon'; coordinates: number[][][] } {
  // rough degrees: 1 deg lat ≈ 111 km; lng scales with cos(lat)
  const dLat = halfSideKm / 111;
  const dLng = halfSideKm / (111 * Math.cos(toRad(lat)) || 1);
  const ring = [
    [lng - dLng, lat - dLat],
    [lng + dLng, lat - dLat],
    [lng + dLng, lat + dLat],
    [lng - dLng, lat + dLat],
    [lng - dLng, lat - dLat],
  ];
  return { type: 'Polygon', coordinates: [ring] };
}
