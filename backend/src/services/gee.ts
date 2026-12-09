import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import type { IRegionGeometry } from '../models/Region';
import { AppError } from '../utils/errors';
import { toPlainGeometry } from '../utils/geo';
import { classifyLandCover, type LandCoverDecision } from './landCover';

/**
 * Live GEE land-cover identification + spectral features.
 * Does NOT assume wetland — classifies the AOI then derives measures.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type EeModule = any;

export interface AoiLandCoverAnalysis {
  mode: 'live';
  decision: LandCoverDecision;
  /** @deprecated use decision.wetlandFraction — kept for older report code */
  wetlandFraction: number;
  /** Wetland subtype mix when wetland area is present */
  wetlandSubtypeFractions: Record<string, number>;
  forestSubtypeFractions: Record<string, number>;
  grasslandSubtypeFractions: Record<string, number>;
  croplandSubtypeFractions: Record<string, number>;
  features: {
    meanNdvi?: number;
    meanEvi?: number;
    meanNdwi?: number;
    inundationFrequency?: number;
    yearRange?: string;
    centroidLat?: number;
    centroidLng?: number;
    dynamicWorld?: Record<string, number>;
  };
  notes: string[];
}

/** Back-compat alias shape */
export type GeeAnalysisResult = AoiLandCoverAnalysis & {
  subtypeFractions: Record<string, number>;
};

let eeInitPromise: Promise<EeModule> | null = null;

export function isGeeConfigured(): boolean {
  try {
    const { project } = loadServiceAccount();
    return Boolean(project);
  } catch {
    return false;
  }
}

function resolveKeyPath(p: string): string {
  if (path.isAbsolute(p)) return p;
  return path.resolve(__dirname, '../../', p);
}

/** Parse GEE SA JSON from env (raw or base64) or from a key file path. */
function loadServiceAccount(): {
  key: Record<string, unknown>;
  project: string;
  email: string;
} {
  let key: Record<string, unknown> & {
    project_id?: string;
    client_email?: string;
  };

  if (env.geePrivateKeyJson) {
    const raw = env.geePrivateKeyJson.trim();
    try {
      // Allow base64 (Railway multiline secrets sometimes stored that way)
      const jsonStr =
        raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
      key = JSON.parse(jsonStr) as typeof key;
    } catch {
      throw new AppError(
        'GEE_PRIVATE_KEY_JSON is set but is not valid JSON (or base64 JSON).',
        503,
        'GEE_NOT_CONFIGURED'
      );
    }
  } else if (env.geePrivateKeyPath) {
    const keyPath = resolveKeyPath(env.geePrivateKeyPath);
    if (!fs.existsSync(keyPath)) {
      throw new AppError(
        `GEE private key file not found at: ${keyPath}`,
        503,
        'GEE_NOT_CONFIGURED'
      );
    }
    key = JSON.parse(fs.readFileSync(keyPath, 'utf8')) as typeof key;
  } else {
    throw new AppError(
      'GEE is not configured. Set GEE_PRIVATE_KEY_JSON (Railway) or GEE_PRIVATE_KEY_PATH (local file).',
      503,
      'GEE_NOT_CONFIGURED'
    );
  }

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

function eeEvaluate<T>(computed: {
  evaluate: (cb: (result: T, err?: Error) => void) => void;
}): Promise<T> {
  return new Promise((resolve, reject) => {
    computed.evaluate((result, err) => {
      if (err) reject(err instanceof Error ? err : new Error(String(err)));
      else resolve(result);
    });
  });
}

/** Build an EE Geometry from a stored AOI without Mongoose/encoder pitfalls. */
export function toEeGeometry(ee: EeModule, geometry: IRegionGeometry) {
  const plain = toPlainGeometry(geometry);
  if (plain.type === 'Polygon') {
    return ee.Geometry.Polygon(plain.coordinates);
  }
  return ee.Geometry.MultiPolygon(plain.coordinates);
}

/**
 * Identify land cover for any AOI (not wetland-assumed) via Dynamic World + Sentinel-2.
 */
export async function analyzeAoiLandCover(
  geometry: IRegionGeometry,
  areaHa: number
): Promise<AoiLandCoverAnalysis> {
  void areaHa;
  if (!isGeeConfigured()) {
    throw new AppError(
      'Google Earth Engine is not configured. Set GEE_PRIVATE_KEY_JSON (or GEE_PRIVATE_KEY_PATH) and GEE_PROJECT.',
      503,
      'GEE_NOT_CONFIGURED'
    );
  }

  try {
    return await liveLandCoverAnalyze(geometry);
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.error('GEE land-cover analysis failed:', err);
    throw new AppError(
      `Google Earth Engine analysis failed: ${err instanceof Error ? err.message : String(err)}`,
      502,
      'GEE_FAILED'
    );
  }
}

/** @deprecated Use analyzeAoiLandCover — kept for callers expecting wetland-shaped result */
export async function analyzeWetlandAoi(
  geometry: IRegionGeometry,
  areaHa: number
): Promise<GeeAnalysisResult> {
  const r = await analyzeAoiLandCover(geometry, areaHa);
  return {
    ...r,
    subtypeFractions: r.wetlandSubtypeFractions,
  };
}

async function liveLandCoverAnalyze(
  geometry: IRegionGeometry
): Promise<AoiLandCoverAnalysis> {
  const ee = await getEe();
  const region = toEeGeometry(ee, geometry);
  const start = '2023-01-01';
  const end = '2025-12-31';
  const yearRange = `${start.slice(0, 4)}-${end.slice(0, 4)}`;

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

  const s2 = ee
    .ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(region)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 40))
    .map((img: EeModule) => {
      const scl = img.select('SCL');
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

  const centroid = await eeEvaluate<{ coordinates: [number, number] }>(
    region.centroid(1)
  );
  const lng = centroid?.coordinates?.[0] ?? 0;
  const lat = centroid?.coordinates?.[1] ?? 0;

  const decision = classifyLandCover(
    {
      water: num(dwStats.water),
      trees: num(dwStats.trees),
      grass: num(dwStats.grass),
      flooded_vegetation: num(dwStats.flooded_vegetation),
      crops: num(dwStats.crops),
      shrub_and_scrub: num(dwStats.shrub_and_scrub),
      built: num(dwStats.built),
      bare: num(dwStats.bare),
      snow_and_ice: num(dwStats.snow_and_ice),
    },
    { meanNdvi, meanNdwi, lat }
  );

  const { fractions: wetlandSubtypeFractions, note: wetlandSubtypeNote } =
    deriveWetlandSubtypeFractions({
      water: decision.dynamicWorld.water,
      flooded: decision.dynamicWorld.flooded_vegetation,
    });
  const { fractions: grasslandSubtypeFractions, note: grasslandSubtypeNote } =
    deriveGrasslandSubtypeFractions({
      grass: decision.dynamicWorld.grass,
      shrub: decision.dynamicWorld.shrub_and_scrub,
    });
  const forestSubtypeFractions = { tree_cover: 1 };
  const croplandSubtypeFractions = {
    conventional_cropland: 1,
    improved_cropland: 0,
  };

  const inundationFrequency = clamp01(
    decision.dynamicWorld.water * 0.6 +
      decision.dynamicWorld.flooded_vegetation * 0.4
  );

  return {
    mode: 'live',
    decision,
    wetlandFraction: decision.wetlandFraction,
    wetlandSubtypeFractions,
    forestSubtypeFractions,
    grasslandSubtypeFractions,
    croplandSubtypeFractions,
    features: {
      meanNdvi: meanNdvi != null ? round4(meanNdvi) : undefined,
      meanEvi: meanEvi != null ? round4(meanEvi) : undefined,
      meanNdwi: meanNdwi != null ? round4(meanNdwi) : undefined,
      inundationFrequency: round4(inundationFrequency),
      yearRange,
      centroidLat: round4(lat),
      centroidLng: round4(lng),
      dynamicWorld: {
        ...Object.fromEntries(
          Object.entries(decision.dynamicWorld).map(([k, v]) => [k, round4(v)])
        ),
        scenes: dwCount,
        s2Scenes: s2Count ?? 0,
      },
    },
    notes: [
      'Live GEE land-cover identification (Dynamic World + Sentinel-2) — land type is detected, not assumed.',
      `Primary classification: ${decision.primaryLandType} (confidence ${(decision.primaryConfidence * 100).toFixed(1)}%).`,
      ...decision.reasoning.slice(0, 6),
      wetlandSubtypeNote,
      grasslandSubtypeNote,
      'Forest area is Dynamic World trees as one class — tropical/temperate/boreal are not inferred from latitude.',
      'Cropland is conventional unless the analyst sets improved practices; RS cannot see management.',
      'Carbon rates remain literature screening defaults applied to RS-derived extents.',
    ],
  };
}

/**
 * Map wetland *subtypes* from Dynamic World classes we actually queried.
 * DW has water / flooded_vegetation / trees — not mangrove, seagrass, tidal, or peat.
 * Trees stay in the forest class; they are not re-labeled as mangroves.
 */
function deriveGrasslandSubtypeFractions(input: {
  grass: number;
  shrub: number;
}): { fractions: Record<string, number>; note: string } {
  const grass = Math.max(0, input.grass);
  const shrub = Math.max(0, input.shrub) * 0.65;
  const mass = grass + shrub;
  if (mass <= 1e-6) {
    return {
      fractions: { mesic_grassland: 1, dry_rangeland: 0, shrubland: 0 },
      note: 'No grass/shrub signal — grassland subtypes not allocated.',
    };
  }
  return {
    fractions: {
      mesic_grassland: grass / mass,
      shrubland: shrub / mass,
      dry_rangeland: 0,
    },
    note: `Grassland subtypes follow Dynamic World: grass ${((grass / mass) * 100).toFixed(0)}% → grassland, shrub ${((shrub / mass) * 100).toFixed(0)}% → shrubland. Dry rangeland is not a DW class, so it is left at 0.`,
  };
}

function deriveWetlandSubtypeFractions(input: {
  water: number;
  flooded: number;
}): { fractions: Record<string, number>; note: string } {
  const flooded = Math.max(0, input.flooded);
  const waterMargin = Math.max(0, input.water) * 0.35;
  const wetlandMass = flooded + waterMargin;
  const hasWetland = wetlandMass > 1e-6;

  return {
    fractions: {
      mangroves: 0,
      tidal_salt_marshes: 0,
      seagrasses: 0,
      peatlands: 0,
      freshwater_marshes: hasWetland ? 1 : 0,
    },
    note: hasWetland
      ? `Wetland subtypes follow Dynamic World classes, not climate priors: flooded vegetation ${(flooded * 100).toFixed(1)}% + water-margin ${(waterMargin * 100).toFixed(1)}% of AOI → freshwater marsh. Mangrove, tidal marsh, seagrass, and peat are not DW classes, so they are left at 0.`
      : 'No flooded-vegetation or water-margin signal — no wetland subtypes allocated.',
  };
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
