import { C_TO_CO2E } from '../../models/Calculation';
import type {
  EstimateInput,
  ICalculationResult,
  ISubtypeBreakdown,
  LandTypeMeta,
  LandTypeProvider,
} from './types';

/** Cropland soil C change — often near zero without regenerative practice. */
export const CROPLAND_META: LandTypeMeta = {
  slug: 'cropland',
  name: 'Cropland',
  description: 'Cultivated agricultural land.',
  subtypes: [
    {
      slug: 'conventional_cropland',
      label: 'Conventional cropland',
      rateTcPerHaYr: 0.05,
      rateLow: -0.5,
      rateHigh: 0.3,
      notes: 'May be net source under tillage; rate near zero by default',
    },
    {
      slug: 'improved_cropland',
      label: 'Improved / regenerative practices (assumed fraction)',
      rateTcPerHaYr: 0.35,
      rateLow: 0.05,
      rateHigh: 1.0,
      notes: 'Requires verified practice change; not inferred from remote sensing or latitude',
    },
  ],
  defaultUncertaintyFraction: 0.6,
  caveats: [
    'Cropland sequestration is practice-dependent; RS cannot prove regenerative management.',
    'Negative rates (loss) are possible — ranges include soil C decline.',
  ],
};

export const croplandProvider: LandTypeProvider = {
  meta: CROPLAND_META,
  estimate(input: EstimateInput): ICalculationResult {
    // Conservative: mostly conventional unless user override
    const fractions = {
      conventional_cropland: input.subtypeFractions?.conventional_cropland ?? 1,
      improved_cropland: input.subtypeFractions?.improved_cropland ?? 0,
    };
    const { areaHa, projectionYears, includeMethaneNote, regionalOverrides } = input;
    const breakdown: ISubtypeBreakdown[] = [];
    let annualTc = 0;
    let annualTcLow = 0;
    let annualTcHigh = 0;
    for (const subtype of CROPLAND_META.subtypes) {
      const frac = fractions[subtype.slug as keyof typeof fractions] ?? 0;
      if (frac <= 0) continue;
      const subArea = areaHa * frac;
      const rate = regionalOverrides?.[subtype.slug] ?? subtype.rateTcPerHaYr;
      const ann = subArea * rate;
      annualTc += ann;
      annualTcLow += subArea * subtype.rateLow;
      annualTcHigh += subArea * subtype.rateHigh;
      breakdown.push({
        subtype: subtype.slug,
        label: subtype.label,
        areaHa: round(subArea, 4),
        rateTcPerHaYr: rate,
        rateLow: subtype.rateLow,
        rateHigh: subtype.rateHigh,
        annualSequestrationTc: round(ann, 4),
        annualSequestrationTcLow: round(subArea * subtype.rateLow, 4),
        annualSequestrationTcHigh: round(subArea * subtype.rateHigh, 4),
        annualSequestrationTco2e: round(ann * C_TO_CO2E, 4),
        notes: subtype.notes,
      });
    }
    const caveats = [...CROPLAND_META.caveats];
    if (includeMethaneNote) {
      caveats.unshift('N₂O from fertilizer and CH₄ from rice systems not included.');
    }
    const years = Math.max(1, projectionYears || 20);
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
      uncertaintyFraction: CROPLAND_META.defaultUncertaintyFraction,
      method: 'cropland_conservative_literature_rates',
      caveats,
      remoteSensingSummary: input.remoteSensingSummary,
    };
  },
};

function round(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
