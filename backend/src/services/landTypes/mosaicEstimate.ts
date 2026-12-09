import { C_TO_CO2E } from '../../models/Calculation';
import type { ICalculationResult, ISubtypeBreakdown } from './types';
import type { LandCoverDecision } from '../landCover';
import { getLandTypeProvider } from './registry';
import type { IRegionGeometry } from '../../models/Region';

/**
 * Multi-class carbon estimate: allocate AOI by detected land class fractions,
 * run each provider on its area share, merge breakdowns.
 */
export function estimateMosaic(input: {
  geometry: IRegionGeometry;
  areaHa: number;
  projectionYears: number;
  includeMethaneNote: boolean;
  decision: LandCoverDecision;
  wetlandSubtypeFractions?: Record<string, number>;
  forestSubtypeFractions?: Record<string, number>;
  grasslandSubtypeFractions?: Record<string, number>;
  croplandSubtypeFractions?: Record<string, number>;
  remoteSensingSummary?: Record<string, unknown>;
  regionalOverrides?: Record<string, number>;
}): ICalculationResult {
  const {
    geometry,
    areaHa,
    projectionYears,
    includeMethaneNote,
    decision,
    wetlandSubtypeFractions,
    forestSubtypeFractions,
    grasslandSubtypeFractions,
    croplandSubtypeFractions,
    remoteSensingSummary,
    regionalOverrides,
  } = input;

  const classes = decision.landClassFractions;
  const breakdown: ISubtypeBreakdown[] = [];
  let annualTc = 0;
  let annualTcLow = 0;
  let annualTcHigh = 0;
  const methods: string[] = [];
  const caveats = new Set<string>();

  const sequestering: Array<{ slug: string; frac: number }> = [
    { slug: 'wetland', frac: classes.wetland },
    { slug: 'forest', frac: classes.forest },
    { slug: 'grassland', frac: classes.grassland },
    { slug: 'cropland', frac: classes.cropland },
  ].filter((c) => c.frac >= 0.02);

  for (const { slug, frac } of sequestering) {
    const provider = getLandTypeProvider(slug);
    if (!provider) continue;
    const classArea = areaHa * frac;
    const partial = provider.estimate({
      geometry,
      areaHa: classArea,
      projectionYears,
      includeMethaneNote,
      subtypeFractions:
        slug === 'wetland'
          ? wetlandSubtypeFractions
          : slug === 'forest'
            ? forestSubtypeFractions
            : slug === 'grassland'
              ? grasslandSubtypeFractions
              : slug === 'cropland'
                ? croplandSubtypeFractions
                : undefined,
      regionalOverrides,
      remoteSensingSummary: {
        ...remoteSensingSummary,
        centroidLat: remoteSensingSummary?.centroidLat,
        landClass: slug,
        landClassFraction: frac,
      },
    });
    methods.push(`${slug}:${partial.method}`);
    partial.caveats.forEach((c) => caveats.add(c));
    // Prefix labels so mosaic is readable
    for (const row of partial.breakdown) {
      breakdown.push({
        ...row,
        label: `${provider.meta.name}: ${row.label}`,
        subtype: `${slug}__${row.subtype}`,
      });
    }
    annualTc += partial.annualSequestrationTc;
    annualTcLow += partial.annualSequestrationTcLow;
    annualTcHigh += partial.annualSequestrationTcHigh;
  }

  // Explicit zero classes for transparency
  const zeroClasses: Array<[string, number, string]> = [
    ['built', classes.built, 'Built / impervious'],
    ['bare', classes.bare, 'Bare / snow'],
    ['water_open', classes.water_open, 'Open water (non-vegetated)'],
  ];
  for (const [slug, frac, label] of zeroClasses) {
    if (frac < 0.02) continue;
    const subArea = areaHa * frac;
    breakdown.push({
      subtype: slug,
      label,
      areaHa: round(subArea, 4),
      rateTcPerHaYr: 0,
      rateLow: 0,
      rateHigh: 0,
      annualSequestrationTc: 0,
      annualSequestrationTcLow: 0,
      annualSequestrationTcHigh: 0,
      annualSequestrationTco2e: 0,
      notes: 'No soil C sequestration credit applied for this class in screening model',
    });
  }

  caveats.add(
    'Land cover was identified from live remote sensing (Dynamic World + Sentinel-2), not assumed a priori as wetland.'
  );
  caveats.add(
    'Mosaic accounting multiplies class area × literature rates; class boundaries are soft (probabilistic).'
  );
  if (includeMethaneNote) {
    caveats.add(
      'Wetland CH₄ and agricultural N₂O/CH₄ not netted against CO₂ sequestration in this screening product.'
    );
  }

  const years = Math.max(1, projectionYears || 20);
  const uncertainty = 0.4;

  return {
    totalAreaHa: round(areaHa, 4),
    annualSequestrationTc: round(annualTc, 4),
    annualSequestrationTcLow: round(annualTcLow, 4),
    annualSequestrationTcHigh: round(annualTcHigh, 4),
    annualSequestrationTco2e: round(annualTc * C_TO_CO2E, 4),
    annualSequestrationTco2eLow: round(annualTcLow * C_TO_CO2E, 4),
    annualSequestrationTco2eHigh: round(annualTcHigh * C_TO_CO2E, 4),
    projectionYears: years,
    projectedTotalTc: round(annualTc * years, 4),
    projectedTotalTco2e: round(annualTc * C_TO_CO2E * years, 4),
    breakdown,
    uncertaintyFraction: uncertainty,
    method: `mosaic_rs_identified[${methods.join('|')}]`,
    caveats: Array.from(caveats),
    remoteSensingSummary: {
      ...remoteSensingSummary,
      landCoverDecision: {
        primaryLandType: decision.primaryLandType,
        primaryConfidence: decision.primaryConfidence,
        isMosaic: decision.isMosaic,
        landClassFractions: decision.landClassFractions,
        reasoning: decision.reasoning,
      },
    },
  };
}

function round(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
