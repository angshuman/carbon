import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import type { IRegionGeometry } from '../models/Region';
import { AppError } from '../utils/errors';

/**
 * Google Earth Engine integration — live Sentinel-2 + Dynamic World analysis.
 *
 * Requires:
 *   GEE_SERVICE_ACCOUNT_EMAIL
 *   GEE_PRIVATE_KEY_PATH  (path to service-account JSON key)
 *   GEE_PROJECT           (GCP project id; can also come from the JSON)
 *
 * Set GEE_ALLOW_MOCK=true only if you intentionally want mock fallback.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EeModule = any;

export interface GeeAnalysisResult {
  mode: 'live' | 'mock';
  wetlandFraction: number;
  subtypeFractions: Record<string, number>;
  features: {
    meanNdvi?: number;
    meanEvi?: number;
    meanNdwi?: number;
    inundationFrequency?: number;
    yearRange?: string;
    dynamicWorld?: Record<string, number>;
  };
  notes: string[];
}

let eeInitPromise: Promise<EeModule> | null = null;

export function isGeeConfigured(): boolean {
  if (!env.geePrivateKeyPath) return false;
  const keyPath = resolveKeyPath(env.geePrivateKeyPath);
  if (!fs.existsSync(keyPath)) return false;
  // Project can come from env or from the key JSON itself
  if (env.geeProject) return true;
  try {
    const key = JSON.parse(fs.readFileSync(keyPath, 'utf8')) as { project_id?: string };
    return Boolean(key.project_id);
  } catch {
    return false;
  }
}

function resolveKeyPath(p: string): string {
  if (path.isAbsolute(p)) return p;
  // Relative to backend package root
  return path.resolve(__dirname, '../../', p);
}

function loadServiceAccount(): {
  key: Record<string, unknown>;
  project: string;
  email: string;
} {
  if (!env.geePrivateKeyPath) {
    throw new AppError(
      'GEE_PRIVATE_KEY_PATH is not set. Place your service-account JSON and set the path in backend/.env',
      503,
      'GEE_NOT_CONFIGURED'
    );
  }
  const keyPath = resolveKeyPath(env.geePrivateKeyPath);
  if (!fs.existsSync(keyPath)) {
    throw new AppError(
      `GEE private key file not found at: ${keyPath}`,
      503,
      'GEE_NOT_CONFIGURED'
    );
  }
  const key = JSON.parse(fs.readFileSync(keyPath, 'utf8')) as Record<string, unknown> & {
    project_id?: string;
    client_email?: string;
  };
  const project = env.geeProject || key.project_id || '';
  if (!project) {
    throw new AppError(
      'GEE_PROJECT is not set and project_id missing from key JSON',
      503,
      'GEE_NOT_CONFIGURED'
    );
  }
  const email =
    env.geeServiceAccountEmail ||
    (typeof key.client_email === 'string' ? key.client_email : '');
  return { key, project, email };
}

async function getEe(): Promise<EeModule> {
  if (eeInitPromise) return eeInitPromise;

  eeInitPromise = (async () => {
    // Dynamic require so TypeScript builds without always needing types
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ee = require('@google/earthengine') as EeModule;
    const { key, project } = loadServiceAccount();

    await new Promise<void>((resolve, reject) => {
      ee.data.authenticateViaPrivateKey(
        key,
        () => {
          ee.initialize(
            null,
            null,
            () => resolve(),
            (err: Error) => reject(err),
            null,
            project
          );
        },
        (err: Error) => reject(err)
      );
    });

    console.log(`GEE initialized (project=${project})`);
    return ee;
  })();

  try {
    return await eeInitPromise;
  } catch (err) {
    eeInitPromise = null;
    throw err;
  }
}

function eeEvaluate<T>(computed: { evaluate: (cb: (result: T, err?: Error) => void) => void }): Promise<T> {
  return new Promise((resolve, reject) => {
    computed.evaluate((result, err) => {
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve(result);
    });
  });
}

/**
 * Run wetland classification + feature extraction for an AOI.
 * Uses Dynamic World land-cover probabilities + Sentinel-2 spectral indices.
 */
export async function analyzeWetlandAoi(
  geometry: IRegionGeometry,
  areaHa: number
): Promise<GeeAnalysisResult> {
  const allowMock = (process.env.GEE_ALLOW_MOCK ?? 'false').toLowerCase() === 'true';

  if (!isGeeConfigured()) {
    if (allowMock) {
      return mockAnalyze(geometry, areaHa, 'GEE not configured; GEE_ALLOW_MOCK=true');
    }
    throw new AppError(
      'Google Earth Engine is not configured. Set GEE_PRIVATE_KEY_PATH and GEE_PROJECT (and register the service account with Earth Engine). Or set GEE_ALLOW_MOCK=true for demos only.',
      503,
      'GEE_NOT_CONFIGURED'
    );
  }

  try {
    return await liveAnalyze(geometry, areaHa);
  } catch (err) {
    console.error('GEE live analysis failed:', err);
    if (allowMock) {
      const mock = await mockAnalyze(geometry, areaHa, 'Live GEE failed; mock fallback');
      mock.notes.push(err instanceof Error ? err.message : String(err));
      return mock;
    }
    throw new AppError(
      `Google Earth Engine analysis failed: ${err instanceof Error ? err.message : String(err)}`,
      502,
      'GEE_FAILED'
    );
  }
}

async function liveAnalyze(
  geometry: IRegionGeometry,
  areaHa: number
): Promise<GeeAnalysisResult> {
  void areaHa;
  const ee = await getEe();

  const region = ee.Geometry(geometry);
  const start = '2023-01-01';
  const end = '2025-12-31';
  const yearRange = `${start.slice(0, 4)}-${end.slice(0, 4)}`;

  // --- Dynamic World: land cover class probabilities (10 m) ---
  const dw = ee
    .ImageCollection('GOOGLE/DYNAMICWORLD/V1')
    .filterBounds(region)
    .filterDate(start, end)
    .select([
      'water',
      'trees',
      'grass',
      'flooded_vegetation',
      'crops',
      'shrub_and_scrub',
      'built',
      'bare',
      'snow_and_ice',
    ]);

  const dwCount = await eeEvaluate<number>(dw.size());
  if (!dwCount || dwCount < 1) {
    throw new Error(
      'No Dynamic World images found for this AOI/date range. Try a larger region or different location.'
    );
  }

  const dwMean = dw.mean();
  const dwStats = (await eeEvaluate<Record<string, number | null>>(
    dwMean.reduceRegion({
      reducer: ee.Reducer.mean(),
      geometry: region,
      scale: 10,
      maxPixels: 1e9,
      bestEffort: true,
    })
  )) as Record<string, number | null>;

  // --- Sentinel-2 surface reflectance: NDVI / EVI / NDWI ---
  const s2 = ee
    .ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(region)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 40))
    .map((img: EeModule) => {
      const scl = img.select('SCL');
      // Keep vegetation, bare, water, unclassified; drop cloud/shadow/snow-ish
      const mask = scl
        .eq(4)
        .or(scl.eq(5))
        .or(scl.eq(6))
        .or(scl.eq(7))
        .or(scl.eq(11));
      const scaled = img.select(['B2', 'B3', 'B4', 'B8', 'B11']).divide(10000);
      return scaled.updateMask(mask).copyProperties(img, ['system:time_start']);
    });

  const s2Count = await eeEvaluate<number>(s2.size());
  let meanNdvi: number | undefined;
  let meanEvi: number | undefined;
  let meanNdwi: number | undefined;

  if (s2Count && s2Count > 0) {
    const median = s2.median();
    const ndvi = median.normalizedDifference(['B8', 'B4']).rename('NDVI');
    const ndwi = median.normalizedDifference(['B3', 'B8']).rename('NDWI');
    // EVI = 2.5 * (NIR - Red) / (NIR + 6*Red - 7.5*Blue + 1)
    const evi = median
      .expression('2.5 * (NIR - RED) / (NIR + 6 * RED - 7.5 * BLUE + 1)', {
        NIR: median.select('B8'),
        RED: median.select('B4'),
        BLUE: median.select('B2'),
      })
      .rename('EVI');

    const indices = ndvi.addBands(evi).addBands(ndwi);
    const idxStats = (await eeEvaluate<Record<string, number | null>>(
      indices.reduceRegion({
        reducer: ee.Reducer.mean(),
        geometry: region,
        scale: 10,
        maxPixels: 1e9,
        bestEffort: true,
      })
    )) as Record<string, number | null>;

    meanNdvi = num(idxStats.NDVI);
    meanEvi = num(idxStats.EVI);
    meanNdwi = num(idxStats.NDWI);
  }

  // Centroid lat for coastal / tropical priors
  const centroid = await eeEvaluate<{ coordinates: [number, number] }>(region.centroid(1));
  const lat = centroid?.coordinates?.[1] ?? 0;
  const absLat = Math.abs(lat);

  const water = clamp01(num(dwStats.water) ?? 0);
  const flooded = clamp01(num(dwStats.flooded_vegetation) ?? 0);
  const trees = clamp01(num(dwStats.trees) ?? 0);
  const grass = clamp01(num(dwStats.grass) ?? 0);
  const scrub = clamp01(num(dwStats.shrub_and_scrub) ?? 0);
  const crops = clamp01(num(dwStats.crops) ?? 0);
  const bare = clamp01(num(dwStats.bare) ?? 0);
  const built = clamp01(num(dwStats.built) ?? 0);

  // Wetland-relevant fraction of AOI (screening-level)
  let wetlandFraction = clamp01(flooded + water * 0.55 + grass * 0.15 + scrub * 0.1);
  // Spectral boost if green + wet
  if (meanNdwi != null && meanNdvi != null) {
    if (meanNdwi > 0.1 && meanNdvi > 0.25) {
      wetlandFraction = clamp01(wetlandFraction + 0.1);
    }
  }
  // Cap by non-urban residual
  wetlandFraction = clamp01(Math.min(wetlandFraction, 1 - built * 0.8));
  wetlandFraction = Math.max(wetlandFraction, flooded); // at least flooded_vegetation

  const subtypeFractions = deriveSubtypeFractions({
    lat: absLat,
    water,
    flooded,
    trees,
    grass,
    scrub,
    crops,
    bare,
    meanNdvi,
    meanNdwi,
  });

  const inundationFrequency = clamp01(water * 0.6 + flooded * 0.4);

  return {
    mode: 'live',
    wetlandFraction: round4(wetlandFraction),
    subtypeFractions,
    features: {
      meanNdvi: meanNdvi != null ? round4(meanNdvi) : undefined,
      meanEvi: meanEvi != null ? round4(meanEvi) : undefined,
      meanNdwi: meanNdwi != null ? round4(meanNdwi) : undefined,
      inundationFrequency: round4(inundationFrequency),
      yearRange,
      dynamicWorld: {
        water: round4(water),
        flooded_vegetation: round4(flooded),
        trees: round4(trees),
        grass: round4(grass),
        shrub_and_scrub: round4(scrub),
        crops: round4(crops),
        bare: round4(bare),
        built: round4(built),
        scenes: dwCount,
        s2Scenes: s2Count ?? 0,
      },
    },
    notes: [
      'Live Google Earth Engine analysis (Dynamic World + Sentinel-2 SR).',
      'Wetland fraction and subtype mix are screening-level remote-sensing proxies, not field-validated classes.',
      'Subtype rates still use literature tables; RS drives area mix and wetland extent.',
    ],
  };
}

function deriveSubtypeFractions(input: {
  lat: number;
  water: number;
  flooded: number;
  trees: number;
  grass: number;
  scrub: number;
  crops: number;
  bare: number;
  meanNdvi?: number;
  meanNdwi?: number;
}): Record<string, number> {
  const tropical = input.lat < 25;
  const coastalWet = input.water + input.flooded;

  // Start with ecological priors, then reweight with RS
  let mangroves = tropical ? 0.2 + input.trees * 0.35 + coastalWet * 0.2 : 0.02;
  let tidal = tropical
    ? 0.1 + input.flooded * 0.25 + input.grass * 0.15
    : 0.15 + input.flooded * 0.3 + input.grass * 0.15;
  let seagrass = coastalWet > 0.25 ? input.water * 0.45 : input.water * 0.15;
  let peat = !tropical
    ? 0.15 + input.scrub * 0.2 + (input.meanNdvi != null && input.meanNdvi > 0.4 ? 0.1 : 0)
    : 0.05 + input.scrub * 0.1;
  let fresh =
    0.2 +
    input.flooded * 0.25 +
    input.grass * 0.2 +
    input.crops * 0.05 +
    (input.meanNdwi != null && input.meanNdwi > 0 ? 0.05 : 0);

  if (!tropical) mangroves *= 0.15;
  if (input.lat > 50) {
    peat += 0.15;
    mangroves *= 0.05;
    seagrass *= 0.3;
  }

  return normalize({
    mangroves,
    tidal_salt_marshes: tidal,
    seagrasses: seagrass,
    peatlands: peat,
    freshwater_marshes: fresh,
  });
}

function normalize(fractions: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  let sum = 0;
  for (const [k, v] of Object.entries(fractions)) {
    const x = Math.max(0, v);
    out[k] = x;
    sum += x;
  }
  if (sum <= 0) {
    return {
      mangroves: 0.1,
      tidal_salt_marshes: 0.2,
      seagrasses: 0.1,
      peatlands: 0.2,
      freshwater_marshes: 0.4,
    };
  }
  for (const k of Object.keys(out)) {
    out[k] = round4(out[k] / sum);
  }
  return out;
}

function num(v: number | null | undefined): number | undefined {
  if (v == null || Number.isNaN(Number(v))) return undefined;
  return Number(v);
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

async function mockAnalyze(
  geometry: IRegionGeometry,
  areaHa: number,
  reason: string
): Promise<GeeAnalysisResult> {
  let seed = 0;
  try {
    const coords =
      geometry.type === 'Polygon'
        ? (geometry.coordinates as number[][][])[0][0]
        : (geometry.coordinates as number[][][][])[0][0][0];
    seed = Math.abs(Math.sin(coords[0] * 12.9898 + coords[1] * 78.233) * 43758.5453);
  } catch {
    seed = areaHa;
  }
  const r = seed % 1;
  const lat =
    geometry.type === 'Polygon'
      ? (geometry.coordinates as number[][][])[0]?.[0]?.[1] ?? 0
      : 0;
  const tropical = Math.abs(lat) < 25;

  const subtypeFractions = normalize(
    tropical
      ? {
          mangroves: 0.25 + r * 0.15,
          tidal_salt_marshes: 0.15,
          seagrasses: 0.1,
          peatlands: 0.1,
          freshwater_marshes: 0.4 - r * 0.15,
        }
      : {
          mangroves: 0.05,
          tidal_salt_marshes: 0.2 + r * 0.1,
          seagrasses: 0.05,
          peatlands: 0.25,
          freshwater_marshes: 0.45 - r * 0.1,
        }
  );

  return {
    mode: 'mock',
    wetlandFraction: 0.7 + r * 0.25,
    subtypeFractions,
    features: {
      meanNdvi: 0.45 + r * 0.2,
      meanEvi: 0.35 + r * 0.15,
      inundationFrequency: 0.3 + r * 0.4,
      yearRange: '2020-2025',
    },
    notes: [
      `MOCK remote-sensing classification (${reason}).`,
      'Not real satellite data. Configure GEE and leave GEE_ALLOW_MOCK unset/false.',
    ],
  };
}
