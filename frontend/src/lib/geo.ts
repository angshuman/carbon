/**
 * Lightweight spherical polygon area (matches backend utils/geo).
 * Ring coordinates: [lng, lat][]
 */

const EARTH_RADIUS_M = 6378137;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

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

export function polygonAreaHa(geometry: {
  type: string;
  coordinates: unknown;
}): number {
  const m2ToHa = 1 / 10000;
  if (geometry.type === 'Polygon') {
    const coords = geometry.coordinates as number[][][];
    if (!coords?.length) return 0;
    let area = ringAreaM2(coords[0]);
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

/** Default caps by tier when org.features.maxAoiAreaHa is missing (legacy orgs). */
export const DEFAULT_MAX_AOI_HA: Record<string, number> = {
  trial: 2_500,
  starter: 10_000,
  professional: 25_000,
  enterprise: 50_000,
};

export function maxAoiAreaHaFromOrg(org?: {
  licenseTier?: string;
  freeUsage?: boolean;
  features?: { maxAoiAreaHa?: number };
} | null): number {
  const fromFeature = org?.features?.maxAoiAreaHa;
  if (typeof fromFeature === 'number' && fromFeature > 0) return fromFeature;
  if (org?.freeUsage) return DEFAULT_MAX_AOI_HA.enterprise;
  const tier = org?.licenseTier || 'trial';
  return DEFAULT_MAX_AOI_HA[tier] ?? DEFAULT_MAX_AOI_HA.trial;
}

/** Max half-side km for square buffer so area ≤ maxHa */
export function maxHalfSideKmForAreaHa(maxHa: number): number {
  const sideKm = Math.sqrt(Math.max(maxHa, 1) / 100);
  return Math.max(0.1, Math.round((sideKm / 2) * 10) / 10);
}

export const INDIA_BBOX = {
  south: 6.5,
  west: 68.0,
  north: 35.7,
  east: 97.5,
} as const;

export function isPointInIndiaBbox(lat: number, lng: number): boolean {
  return (
    lat >= INDIA_BBOX.south &&
    lat <= INDIA_BBOX.north &&
    lng >= INDIA_BBOX.west &&
    lng <= INDIA_BBOX.east
  );
}

export function circleAreaHa(radiusKm: number): number {
  const r = Math.max(0, radiusKm) * 1000;
  return (Math.PI * r * r) / 10000;
}

export function formatAreaHa(ha: number): string {
  if (!Number.isFinite(ha)) return '—';
  if (ha >= 1000) return `${ha.toLocaleString(undefined, { maximumFractionDigits: 0 })} ha`;
  if (ha >= 10) return `${ha.toFixed(1)} ha`;
  if (ha >= 1) return `${ha.toFixed(2)} ha`;
  return `${ha.toFixed(3)} ha`;
}
