/**
 * OSM raster tiles for the species PDF site map.
 * Tiles are placed in PDFKit; circles overlay in PDF space.
 */

const TILE = 256;
const MAP_PX_W = 768;
const MAP_PX_H = 400;
const UA =
  'CarbonCaptureEstimator/1.0 (species-report; https://github.com/angshuman/carbon)';

export type MapTile = {
  /** Pixel offset in the map window (may be negative). */
  x: number;
  y: number;
  png: Buffer;
};

export type SiteBasemap = {
  zoom: number;
  mapPxW: number;
  mapPxH: number;
  originX: number;
  originY: number;
  tiles: MapTile[];
};

export function lngToWorldX(lng: number, zoom: number): number {
  return ((lng + 180) / 360) * TILE * 2 ** zoom;
}

export function latToWorldY(lat: number, zoom: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
  return y * TILE * 2 ** zoom;
}

export function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392804097 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
}

export function zoomToFit(
  lat: number,
  radiusKm: number,
  mapPxW = MAP_PX_W,
  mapPxH = MAP_PX_H
): number {
  const diameterM = Math.max(radiusKm, 1) * 2 * 1000 * 1.45;
  const minPx = Math.min(mapPxW, mapPxH);
  const mppNeeded = diameterM / minPx;
  const z = Math.log2(
    (156543.03392804097 * Math.cos((lat * Math.PI) / 180)) / mppNeeded
  );
  if (!Number.isFinite(z)) return 10;
  return Math.max(5, Math.min(15, Math.floor(z)));
}

async function fetchTilePng(z: number, x: number, y: number): Promise<Buffer | null> {
  const n = 2 ** z;
  if (y < 0 || y >= n) return null;
  const tx = ((x % n) + n) % n;
  const url = `https://tile.openstreetmap.org/${z}/${tx}/${y}.png`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'image/png' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 32 ? buf : null;
  } catch {
    return null;
  }
}

async function poolMap<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }
  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

export async function fetchSiteBasemap(input: {
  lat: number;
  lng: number;
  radiiKm: number[];
}): Promise<SiteBasemap | null> {
  const outer = Math.max(...input.radiiKm.filter((r) => r > 0), 5);
  const zoom = zoomToFit(input.lat, outer);
  const originX = lngToWorldX(input.lng, zoom) - MAP_PX_W / 2;
  const originY = latToWorldY(input.lat, zoom) - MAP_PX_H / 2;
  const x0 = Math.floor(originX / TILE);
  const y0 = Math.floor(originY / TILE);
  const x1 = Math.floor((originX + MAP_PX_W - 1) / TILE);
  const y1 = Math.floor((originY + MAP_PX_H - 1) / TILE);

  const jobs: Array<{ tx: number; ty: number }> = [];
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      jobs.push({ tx, ty });
    }
  }

  const fetched = await poolMap(jobs, 2, async ({ tx, ty }) => {
    const png = await fetchTilePng(zoom, tx, ty);
    if (!png) return null;
    return {
      x: tx * TILE - originX,
      y: ty * TILE - originY,
      png,
    } satisfies MapTile;
  });

  const tiles = fetched.filter((t): t is MapTile => Boolean(t));
  if (tiles.length < Math.ceil(jobs.length / 2)) return null;

  return {
    zoom,
    mapPxW: MAP_PX_W,
    mapPxH: MAP_PX_H,
    originX,
    originY,
    tiles,
  };
}
