import type { IRegionGeometry } from '../models/Region';
import { isGeeConfigured, toEeGeometry } from './gee';

/** Dynamic World label colors (Google standard) + carbon mapping */
export const LAND_COVER_LEGEND: Array<{
  value: number;
  key: string;
  label: string;
  color: string;
  carbonClass: string;
}> = [
  { value: 0, key: 'water', label: 'Water', color: '#419BDF', carbonClass: 'water / open water' },
  { value: 1, key: 'trees', label: 'Trees', color: '#397D49', carbonClass: 'forest' },
  { value: 2, key: 'grass', label: 'Grass', color: '#88B053', carbonClass: 'grassland' },
  {
    value: 3,
    key: 'flooded_vegetation',
    label: 'Flooded vegetation',
    color: '#7A87C6',
    carbonClass: 'wetland',
  },
  { value: 4, key: 'crops', label: 'Crops', color: '#E49635', carbonClass: 'cropland' },
  {
    value: 5,
    key: 'shrub_and_scrub',
    label: 'Shrub & scrub',
    color: '#DFC35A',
    carbonClass: 'grassland / scrub',
  },
  { value: 6, key: 'built', label: 'Built', color: '#C4281B', carbonClass: 'non-sequestering' },
  { value: 7, key: 'bare', label: 'Bare', color: '#A59B8F', carbonClass: 'non-sequestering' },
  {
    value: 8,
    key: 'snow_and_ice',
    label: 'Snow & ice',
    color: '#B39FE1',
    carbonClass: 'non-sequestering',
  },
];

export interface AoiImageryResult {
  overviewMapUrl?: string;
  satelliteThumbUrl?: string;
  satelliteThumbBase64?: string;
  /** Classified land-cover map (pixel colors = Dynamic World classes) */
  classifiedMapBase64?: string;
  classifiedMapUrl?: string;
  landCoverLegend: typeof LAND_COVER_LEGEND;
  notes: string[];
}

/**
 * Build overview basemap + true-color satellite + classified land-cover map.
 */
export async function fetchAoiImagery(input: {
  geometry: IRegionGeometry;
  centroid: { lat: number; lng: number } | null;
  bbox: { west: number; south: number; east: number; north: number } | null;
  regionName: string;
}): Promise<AoiImageryResult> {
  const notes: string[] = [];
  const result: AoiImageryResult = {
    notes,
    landCoverLegend: LAND_COVER_LEGEND,
  };

  if (input.centroid) {
    const { lat, lng } = input.centroid;
    result.overviewMapUrl =
      `https://staticmap.openstreetmap.de/staticmap.php` +
      `?center=${lat},${lng}&zoom=12&size=800x480&maptype=mapnik` +
      `&markers=${lat},${lng},lightblue1`;
    notes.push(
      'Overview basemap is OpenStreetMap static imagery centered on AOI centroid.'
    );
  } else {
    notes.push('No centroid available — basemap omitted.');
  }

  if (isGeeConfigured()) {
    try {
      const thumbs = await fetchGeeMaps(input.geometry);
      if (thumbs.trueColorBase64) {
        result.satelliteThumbBase64 = thumbs.trueColorBase64;
        result.satelliteThumbUrl = thumbs.trueColorUrl;
        notes.push(
          'Satellite panel: Sentinel-2 SR true-color composite (2023–2025 cloud-filtered median).'
        );
      }
      if (thumbs.classifiedBase64) {
        result.classifiedMapBase64 = thumbs.classifiedBase64;
        result.classifiedMapUrl = thumbs.classifiedUrl;
        notes.push(
          'Land-cover map: Dynamic World mode class (most common label 2023–2025) clipped to AOI. Colors match the legend (water, trees, grass, flooded vegetation, crops, shrub, built, bare, snow).'
        );
      }
    } catch (err) {
      notes.push(
        `GEE imagery unavailable: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  } else {
    notes.push('GEE not configured — satellite and classified maps not generated.');
  }

  return result;
}

async function initEe(): Promise<{ ee: any; project: string }> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ee = require('@google/earthengine');
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  const { env } = require('../config/env') as typeof import('../config/env');

  const keyPath = path.isAbsolute(env.geePrivateKeyPath)
    ? env.geePrivateKeyPath
    : path.resolve(__dirname, '../../', env.geePrivateKeyPath);
  const key = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  const project = env.geeProject || key.project_id;

  await new Promise<void>((resolve, reject) => {
    ee.data.authenticateViaPrivateKey(
      key,
      () => {
        ee.initialize(null, null, () => resolve(), (e: Error) => reject(e), null, project);
      },
      (e: Error) => reject(e)
    );
  });
  return { ee, project };
}

async function thumbToBase64(
  image: any,
  params: Record<string, unknown>
): Promise<{ base64?: string; url?: string }> {
  const url: string = await new Promise((resolve, reject) => {
    image.getThumbURL(params, (thumbUrl: string, err: Error) => {
      if (err) reject(err);
      else resolve(thumbUrl);
    });
  });
  try {
    const res = await fetch(url);
    if (!res.ok) return { url };
    const buf = Buffer.from(await res.arrayBuffer());
    return { url, base64: `data:image/png;base64,${buf.toString('base64')}` };
  } catch {
    return { url };
  }
}

async function fetchGeeMaps(geometry: IRegionGeometry): Promise<{
  trueColorBase64?: string;
  trueColorUrl?: string;
  classifiedBase64?: string;
  classifiedUrl?: string;
}> {
  const { ee } = await initEe();
  const region = toEeGeometry(ee, geometry);
  const out: {
    trueColorBase64?: string;
    trueColorUrl?: string;
    classifiedBase64?: string;
    classifiedUrl?: string;
  } = {};

  // True-color S2
  const s2 = ee
    .ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
    .filterBounds(region)
    .filterDate('2023-01-01', '2025-12-31')
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 40))
    .map((img: any) => img.select(['B4', 'B3', 'B2']).divide(10000))
    .median()
    .clip(region);

  const tc = await thumbToBase64(s2, {
    region,
    dimensions: 640,
    format: 'png',
    min: 0,
    max: 0.3,
    bands: ['B4', 'B3', 'B2'],
  });
  out.trueColorBase64 = tc.base64;
  out.trueColorUrl = tc.url;

  // Classified map: mode of Dynamic World labels over time
  const dwMode = ee
    .ImageCollection('GOOGLE/DYNAMICWORLD/V1')
    .filterBounds(region)
    .filterDate('2023-01-01', '2025-12-31')
    .select('label')
    .mode()
    .clip(region);

  const palette = LAND_COVER_LEGEND.map((l) => l.color);
  const classifiedVis = dwMode.visualize({
    min: 0,
    max: 8,
    palette,
  });

  // Outside AOI: transparent / white via mask
  const classified = classifiedVis.updateMask(dwMode.mask());

  const cl = await thumbToBase64(classified, {
    region,
    dimensions: 640,
    format: 'png',
  });
  out.classifiedBase64 = cl.base64;
  out.classifiedUrl = cl.url;

  return out;
}
