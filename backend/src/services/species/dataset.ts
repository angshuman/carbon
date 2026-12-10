import fs from 'fs';
import path from 'path';
import { distanceMeters } from '../../utils/geo';
import { mediaStatus } from './media';
import type {
  DatasetRecord,
  IucnCat,
  ProtectedAreaRecord,
  SpeciesMeta,
  SpeciesRecord,
} from './types';

const DATA_DIR = path.resolve(__dirname, '../../../datasets/species');

type GridFile = { cellSizeDeg: number; cells: Record<string, number[]> };

/** Occupied cell as [ilat, ilng] on the 0.05° India grid. */
export type OccupancyCell = [number, number];

let loaded:
  | {
      meta: SpeciesMeta;
      species: SpeciesRecord[];
      speciesByKey: Map<number, SpeciesRecord>;
      datasets: DatasetRecord[];
      datasetByKey: Map<string, DatasetRecord>;
      grid: GridFile;
      protectedAreas: ProtectedAreaRecord[];
    }
  | null = null;

let occupancyBySpeciesKey: Map<number, OccupancyCell[]> | null = null;

function readJson<T>(name: string): T {
  const p = path.join(DATA_DIR, name);
  if (!fs.existsSync(p)) {
    throw new Error(
      `Species dataset missing ${name}. Run npm run species:build -w backend`
    );
  }
  return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
}

export function loadSpeciesDataset() {
  if (loaded) return loaded;
  const meta = readJson<SpeciesMeta>('meta.json');
  const species = readJson<SpeciesRecord[]>('species.json');
  const datasets = readJson<DatasetRecord[]>('datasets.json');
  const grid = readJson<GridFile>('grid.json');
  const protectedAreas = readJson<ProtectedAreaRecord[]>('protected_areas.json');
  loaded = {
    meta,
    species,
    speciesByKey: new Map(species.map((s) => [s.key, s])),
    datasets,
    datasetByKey: new Map(datasets.map((d) => [d.key, d])),
    grid,
    protectedAreas,
  };
  occupancyBySpeciesKey = null;
  return loaded;
}

function occupancyIndex(): Map<number, OccupancyCell[]> {
  const d = loadSpeciesDataset();
  if (occupancyBySpeciesKey) return occupancyBySpeciesKey;
  const index = new Map<number, OccupancyCell[]>();
  for (const [cell, idxs] of Object.entries(d.grid.cells)) {
    const colon = cell.indexOf(':');
    const ilat = Number(cell.slice(0, colon));
    const ilng = Number(cell.slice(colon + 1));
    if (!Number.isFinite(ilat) || !Number.isFinite(ilng)) continue;
    for (const idx of idxs) {
      const sp = d.species[idx];
      if (!sp) continue;
      let arr = index.get(sp.key);
      if (!arr) {
        arr = [];
        index.set(sp.key, arr);
      }
      arr.push([ilat, ilng]);
    }
  }
  occupancyBySpeciesKey = index;
  return index;
}

export function occupancyForSpeciesKey(speciesKey: number): {
  speciesKey: number;
  canonical: string;
  cat: IucnCat;
  cellSizeDeg: number;
  cellCount: number;
  cells: OccupancyCell[];
} | null {
  const d = loadSpeciesDataset();
  const sp = d.speciesByKey.get(speciesKey);
  if (!sp) return null;
  const cells = occupancyIndex().get(speciesKey) || [];
  return {
    speciesKey,
    canonical: sp.canonical,
    cat: sp.cat,
    cellSizeDeg: d.grid.cellSizeDeg,
    cellCount: cells.length,
    cells,
  };
}

export function speciesDatasetStatus(): {
  ready: boolean;
  version?: string;
  counts?: SpeciesMeta['counts'];
  media?: ReturnType<typeof mediaStatus>;
  error?: string;
} {
  try {
    const d = loadSpeciesDataset();
    return {
      ready: true,
      version: d.meta.version,
      counts: d.meta.counts,
      media: mediaStatus(),
    };
  } catch (err) {
    return {
      ready: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function cellKey(lat: number, lng: number, cellSizeDeg: number): string {
  return `${Math.floor(lat / cellSizeDeg)}:${Math.floor(lng / cellSizeDeg)}`;
}

/** Occupied-grid cells whose center is within radiusKm of the point. */
export function cellsInRadius(
  lat: number,
  lng: number,
  radiusKm: number,
  cellSizeDeg: number,
  occupied: Record<string, number[]>
): string[] {
  const latPad = radiusKm / 111.32 + cellSizeDeg;
  const cos = Math.cos((lat * Math.PI) / 180) || 0.2;
  const lngPad = radiusKm / (111.32 * cos) + cellSizeDeg;
  const halfDiagKm = (cellSizeDeg * 111.32 * Math.SQRT2) / 2;
  const out: string[] = [];
  const ilat0 = Math.floor((lat - latPad) / cellSizeDeg);
  const ilat1 = Math.floor((lat + latPad) / cellSizeDeg);
  const ilng0 = Math.floor((lng - lngPad) / cellSizeDeg);
  const ilng1 = Math.floor((lng + lngPad) / cellSizeDeg);
  for (let ilat = ilat0; ilat <= ilat1; ilat++) {
    for (let ilng = ilng0; ilng <= ilng1; ilng++) {
      const key = `${ilat}:${ilng}`;
      if (!occupied[key]) continue;
      const cellLat = (ilat + 0.5) * cellSizeDeg;
      const cellLng = (ilng + 0.5) * cellSizeDeg;
      const dKm = distanceMeters([lng, lat], [cellLng, cellLat]) / 1000;
      if (dKm <= radiusKm + halfDiagKm) out.push(key);
    }
  }
  return out;
}

export function emptyByCategory(): Record<IucnCat, number> {
  return { CR: 0, EN: 0, VU: 0 };
}
