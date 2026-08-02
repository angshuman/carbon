import { C_TO_CO2E } from '../../models/Calculation';
import type {
  EstimateInput,
  ICalculationResult,
  ISubtypeBreakdown,
  LandTypeMeta,
  LandTypeProvider,
} from './types';

/**
 * Screening-level forest net biomass + soil C accumulation rates (t C/ha/yr).
 * Highly site-specific; IPCC AFOLU / forest inventory syntheses (order-of-magnitude).
 */
export const FOREST_META: LandTypeMeta = {
  slug: 'forest',
  name: 'Forest',
  description: 'Tree-dominated systems (tropical, temperate, boreal proxies).',
  subtypes: [
    {
      slug: 'tropical_forest',
      label: 'Tropical / subtropical forest',
      rateTcPerHaYr: 2.5,
      rateLow: 0.5,
      rateHigh: 6.0,
      notes: 'High NPP; deforestation risk dominates permanence',
    },
    {
      slug: 'temperate_forest',
      label: 'Temperate forest',
      rateTcPerHaYr: 1.5,
      rateLow: 0.4,
      rateHigh: 3.5,
      notes: 'Managed stands vary widely with age and silviculture',
    },
    {
      slug: 'boreal_forest',
      label: 'Boreal / cold forest',
      rateTcPerHaYr: 0.6,
      rateLow: 0.2,
      rateHigh: 1.5,
      notes: 'Slow growth; large soil C stocks at risk from fire/thaw',
    },
    {
      slug: 'woody_regrowth',
      label: 'Woody regrowth / secondary forest',
      rateTcPerHaYr: 2.0,
      rateLow: 0.5,
      rateHigh: 5.0,
      notes: 'Often higher short-term rates during recovery',
    },
  ],
  defaultUncertaintyFraction: 0.4,
  caveats: [
    'Forest rates here are screening defaults, not inventory-grade growth & yield.',
    'Age class, species, and disturbance history dominate true sequestration.',
    'Harvest, fire, pests, and land-use change control permanence.',
  ],
};

function pickFractions(
  lat: number,
  overrides?: Record<string, number>
): Record<string, number> {
  if (overrides && Object.keys(overrides).length) return normalize(overrides);
  const abs = Math.abs(lat);
  if (abs < 23.5) {
    return normalize({
      tropical_forest: 0.55,
      woody_regrowth: 0.25,
      temperate_forest: 0.15,
      boreal_forest: 0.05,
    });
  }
  if (abs < 50) {
    return normalize({
      temperate_forest: 0.55,
      woody_regrowth: 0.25,
      tropical_forest: 0.1,
      boreal_forest: 0.1,
    });
  }
  return normalize({
    boreal_forest: 0.55,
    temperate_forest: 0.25,
    woody_regrowth: 0.15,
    tropical_forest: 0.05,
  });
}

export const forestProvider: LandTypeProvider = {
  meta: FOREST_META,
  estimate(input: EstimateInput): ICalculationResult {
    const lat =
      (input.remoteSensingSummary?.centroidLat as number | undefined) ?? 0;
    const fractions = pickFractions(lat, input.subtypeFractions);
    return aggregate(FOREST_META, input, fractions, 'forest_literature_rates_rs_extent');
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
  meta: LandTypeMeta,
  input: EstimateInput,
  fractions: Record<string, number>,
  method: string
): ICalculationResult {
  const { areaHa, projectionYears, includeMethaneNote, regionalOverrides } = input;
  const breakdown: ISubtypeBreakdown[] = [];
  let annualTc = 0;
  let annualTcLow = 0;
  let annualTcHigh = 0;

  for (const subtype of meta.subtypes) {
    const frac = fractions[subtype.slug] ?? 0;
    if (frac <= 0) continue;
    const subArea = areaHa * frac;
    const rate = regionalOverrides?.[subtype.slug] ?? subtype.rateTcPerHaYr;
    const ann = subArea * rate;
    const annLow = subArea * subtype.rateLow;
    const annHigh = subArea * subtype.rateHigh;
    annualTc += ann;
    annualTcLow += annLow;
    annualTcHigh += annHigh;
    breakdown.push({
      subtype: subtype.slug,
      label: subtype.label,
      areaHa: round(subArea, 4),
      rateTcPerHaYr: rate,
      rateLow: subtype.rateLow,
      rateHigh: subtype.rateHigh,
      annualSequestrationTc: round(ann, 4),
      annualSequestrationTcLow: round(annLow, 4),
      annualSequestrationTcHigh: round(annHigh, 4),
      annualSequestrationTco2e: round(ann * C_TO_CO2E, 4),
      notes: subtype.notes,
    });
  }

  const caveats = [...meta.caveats];
  if (includeMethaneNote) {
    caveats.unshift(
      'Figures are CO₂ sequestration proxies only; full GHG balance (N₂O, CH₄, harvest emissions) not included.'
    );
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
    uncertaintyFraction: meta.defaultUncertaintyFraction,
    method,
    caveats,
    remoteSensingSummary: input.remoteSensingSummary,
  };
}

function round(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
