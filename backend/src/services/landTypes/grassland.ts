import { C_TO_CO2E } from '../../models/Calculation';
import type {
  EstimateInput,
  ICalculationResult,
  ISubtypeBreakdown,
  LandTypeMeta,
  LandTypeProvider,
} from './types';

/** Screening soil C accumulation rates for grasslands / savanna / scrub (t C/ha/yr). */
export const GRASSLAND_META: LandTypeMeta = {
  slug: 'grassland',
  name: 'Grassland / rangeland',
  description: 'Grass, savanna, and shrub-dominated systems.',
  subtypes: [
    {
      slug: 'mesic_grassland',
      label: 'Mesic grassland',
      rateTcPerHaYr: 0.5,
      rateLow: 0.1,
      rateHigh: 1.5,
      notes: 'Grazing management strongly modulates rates',
    },
    {
      slug: 'dry_rangeland',
      label: 'Dry rangeland / steppe',
      rateTcPerHaYr: 0.25,
      rateLow: 0.05,
      rateHigh: 0.8,
      notes: 'Water-limited; drought risk',
    },
    {
      slug: 'shrubland',
      label: 'Shrubland / scrub',
      rateTcPerHaYr: 0.4,
      rateLow: 0.1,
      rateHigh: 1.2,
      notes: 'Woody encroachment can reclassify toward forest',
    },
  ],
  defaultUncertaintyFraction: 0.45,
  caveats: [
    'Grassland soil C is sensitive to grazing, fire, and climate; rates are screening defaults.',
    'Improved grazing may increase sequestration; overgrazing can reverse it.',
    'Grass vs shrub follows Dynamic World; dry rangeland is not inferred from latitude.',
  ],
};

export const grasslandProvider: LandTypeProvider = {
  meta: GRASSLAND_META,
  estimate(input: EstimateInput): ICalculationResult {
    const fractions = normalize(
      input.subtypeFractions ?? {
        mesic_grassland: 1,
      }
    );
    return aggregate(input, fractions);
  },
};

function normalize(f: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  let s = 0;
  for (const [k, v] of Object.entries(f)) {
    const x = Math.max(0, v);
    out[k] = x;
    s += x;
  }
  if (s <= 0) return f;
  for (const k of Object.keys(out)) out[k] = out[k] / s;
  return out;
}

function aggregate(
  input: EstimateInput,
  fractions: Record<string, number>
): ICalculationResult {
  const { areaHa, projectionYears, includeMethaneNote, regionalOverrides } = input;
  const breakdown: ISubtypeBreakdown[] = [];
  let annualTc = 0;
  let annualTcLow = 0;
  let annualTcHigh = 0;
  for (const subtype of GRASSLAND_META.subtypes) {
    const frac = fractions[subtype.slug] ?? 0;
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
  const caveats = [...GRASSLAND_META.caveats];
  if (includeMethaneNote) {
    caveats.unshift('Livestock CH₄ not included in these soil C figures.');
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
    uncertaintyFraction: GRASSLAND_META.defaultUncertaintyFraction,
    method: 'grassland_literature_rates_rs_extent',
    caveats,
    remoteSensingSummary: input.remoteSensingSummary,
  };
}

function round(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
