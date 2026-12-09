/**
 * Map Dynamic World probabilities → carbon land classes + primary type decision.
 * Pure functions so calculation agent can log every step of the reasoning.
 */

export type CarbonLandClass =
  | 'wetland'
  | 'forest'
  | 'grassland'
  | 'cropland'
  | 'built'
  | 'bare'
  | 'water_open'
  | 'other';

export interface DynamicWorldStats {
  water?: number;
  trees?: number;
  grass?: number;
  flooded_vegetation?: number;
  crops?: number;
  shrub_and_scrub?: number;
  built?: number;
  bare?: number;
  snow_and_ice?: number;
}

export interface LandCoverDecision {
  /** Normalized fractions of carbon-relevant land classes (sum ≈ 1) */
  landClassFractions: Record<CarbonLandClass, number>;
  /** Raw Dynamic World means (0–1) */
  dynamicWorld: Required<DynamicWorldStats>;
  /** Primary registry slug: wetland | forest | grassland | cropland | mosaic | non_sequestering */
  primaryLandType: string;
  primaryConfidence: number;
  secondary: Array<{ slug: string; fraction: number }>;
  /** Human-readable reasoning chain */
  reasoning: string[];
  /** Wetland component as fraction of AOI */
  wetlandFraction: number;
  /** Forest component as fraction of AOI */
  forestFraction: number;
  /** Whether site is mixed (no single class dominates) */
  isMosaic: boolean;
}

function n(v: number | null | undefined): number {
  if (v == null || Number.isNaN(Number(v))) return 0;
  return Math.min(1, Math.max(0, Number(v)));
}

/**
 * Classify AOI land cover from Dynamic World class probabilities.
 */
export function classifyLandCover(
  dwIn: DynamicWorldStats,
  opts?: { meanNdvi?: number; meanNdwi?: number; lat?: number }
): LandCoverDecision {
  const reasoning: string[] = [];
  const dw = {
    water: n(dwIn.water),
    trees: n(dwIn.trees),
    grass: n(dwIn.grass),
    flooded_vegetation: n(dwIn.flooded_vegetation),
    crops: n(dwIn.crops),
    shrub_and_scrub: n(dwIn.shrub_and_scrub),
    built: n(dwIn.built),
    bare: n(dwIn.bare),
    snow_and_ice: n(dwIn.snow_and_ice),
  };

  reasoning.push(
    `Dynamic World mean probabilities: water=${pct(dw.water)}, trees=${pct(dw.trees)}, grass=${pct(dw.grass)}, flooded_veg=${pct(dw.flooded_vegetation)}, crops=${pct(dw.crops)}, shrub=${pct(dw.shrub_and_scrub)}, built=${pct(dw.built)}, bare=${pct(dw.bare)}.`
  );

  // Spectral corroboration
  if (opts?.meanNdwi != null && opts?.meanNdvi != null) {
    reasoning.push(
      `Sentinel-2 spectral means: NDVI=${opts.meanNdvi.toFixed(3)}, NDWI=${opts.meanNdwi.toFixed(3)}.`
    );
    if (opts.meanNdwi > 0.15 && dw.flooded_vegetation + dw.water < 0.15) {
      reasoning.push(
        'Elevated NDWI with low flooded_vegetation/water labels — possible missed wet soils; small wetland boost applied.'
      );
      dw.flooded_vegetation = Math.min(1, dw.flooded_vegetation + 0.08);
    }
    if (opts.meanNdvi > 0.55 && dw.trees < 0.2 && dw.grass > 0.3) {
      reasoning.push(
        'High NDVI with modest tree label — productive grass/crop canopy rather than closed canopy forest.'
      );
    }
  }

  // Map DW → carbon classes (can overlap conceptually; we partition mass)
  // Wetland: flooded vegetation + portion of water that is likely vegetated fringe
  let wetland = dw.flooded_vegetation + dw.water * 0.35;
  let forest = dw.trees;
  let grassland = dw.grass + dw.shrub_and_scrub * 0.65;
  let cropland = dw.crops;
  let built = dw.built;
  let bare = dw.bare + dw.snow_and_ice;
  let water_open = dw.water * 0.65; // open water remainder
  let other = 0;

  if (opts?.lat != null) {
    reasoning.push(`AOI centroid latitude ≈ ${opts.lat.toFixed(2)}°.`);
  }

  // Renormalize to sum 1
  const raw: Record<CarbonLandClass, number> = {
    wetland,
    forest,
    grassland,
    cropland,
    built,
    bare,
    water_open,
    other,
  };
  let sum = Object.values(raw).reduce((a, b) => a + b, 0);
  if (sum <= 1e-6) {
    reasoning.push('All DW probabilities near zero — marking as other/unknown.');
    raw.other = 1;
    sum = 1;
  }
  const landClassFractions = {} as Record<CarbonLandClass, number>;
  for (const k of Object.keys(raw) as CarbonLandClass[]) {
    landClassFractions[k] = raw[k] / sum;
  }

  reasoning.push(
    `Partitioned AOI fractions: wetland=${pct(landClassFractions.wetland)}, forest=${pct(landClassFractions.forest)}, grassland=${pct(landClassFractions.grassland)}, cropland=${pct(landClassFractions.cropland)}, built=${pct(landClassFractions.built)}, bare=${pct(landClassFractions.bare)}, open_water=${pct(landClassFractions.water_open)}.`
  );

  // Ranking of sequestering / relevant classes
  const ranked = (
    [
      ['wetland', landClassFractions.wetland],
      ['forest', landClassFractions.forest],
      ['grassland', landClassFractions.grassland],
      ['cropland', landClassFractions.cropland],
    ] as Array<[string, number]>
  ).sort((a, b) => b[1] - a[1]);

  const top = ranked[0];
  const second = ranked[1];
  const nonSeq =
    landClassFractions.built + landClassFractions.bare + landClassFractions.water_open;
  const vegetated =
    landClassFractions.wetland +
    landClassFractions.forest +
    landClassFractions.grassland +
    landClassFractions.cropland;

  let primaryLandType: string;
  let primaryConfidence: number;
  let isMosaic = false;

  // Only all-zero when almost none of the AOI is vegetated. Open water, built,
  // and bare still get 0 rates inside mosaic; they must not wipe the rest.
  if (vegetated < 0.15) {
    primaryLandType = 'non_sequestering';
    primaryConfidence = nonSeq;
    reasoning.push(
      `Decision: non_sequestering — vegetated share is only ${pct(vegetated)} (built/bare/open water ${pct(nonSeq)}). Open water and bare soil do not get a sequestration rate.`
    );
  } else if (top[1] >= 0.45 && top[1] - second[1] >= 0.12) {
    primaryLandType = top[0];
    primaryConfidence = top[1];
    reasoning.push(
      `Decision: primary=${top[0]} — clear majority (${pct(top[1])}) with gap ${pct(top[1] - second[1])} over ${second[0]}.`
    );
  } else if (top[1] >= 0.35 && second[1] < 0.25) {
    primaryLandType = top[0];
    primaryConfidence = top[1];
    reasoning.push(
      `Decision: primary=${top[0]} — plurality (${pct(top[1])}) without strong runner-up.`
    );
  } else {
    // Mosaic: multi-class carbon accounting
    isMosaic = true;
    primaryLandType = 'mosaic';
    primaryConfidence = top[1];
    reasoning.push(
      `Decision: mosaic — no single vegetated class dominates (top ${top[0]}=${pct(top[1])}, second ${second[0]}=${pct(second[1])}). Will allocate carbon by multi-class mix.`
    );
  }

  // Special case: strong wetland signal even if trees high (swamp / wet woodland)
  if (
    landClassFractions.wetland >= 0.25 &&
    landClassFractions.forest >= 0.2 &&
    primaryLandType === 'forest'
  ) {
    reasoning.push(
      'Forest + wetland co-dominance — possible swamp forest or wet woodland; elevating wetland pathway for wet fraction while retaining forest for tree canopy share.'
    );
    // keep forest primary but mosaic if wetland large
    if (landClassFractions.wetland >= 0.3) {
      isMosaic = true;
      primaryLandType = 'mosaic';
      reasoning.push('Reclassified to mosaic due to substantial wetland co-occurrence with trees.');
    }
  }

  const secondary = ranked
    .filter(([slug, f]) => slug !== primaryLandType && f >= 0.08)
    .map(([slug, fraction]) => ({ slug, fraction: round4(fraction) }));

  return {
    landClassFractions: mapRound(landClassFractions),
    dynamicWorld: dw,
    primaryLandType,
    primaryConfidence: round4(primaryConfidence),
    secondary,
    reasoning,
    wetlandFraction: round4(landClassFractions.wetland),
    forestFraction: round4(landClassFractions.forest),
    isMosaic,
  };
}

function pct(x: number): string {
  return `${(x * 100).toFixed(1)}%`;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
function mapRound(f: Record<CarbonLandClass, number>): Record<CarbonLandClass, number> {
  const o = {} as Record<CarbonLandClass, number>;
  for (const k of Object.keys(f) as CarbonLandClass[]) o[k] = round4(f[k]);
  return o;
}
