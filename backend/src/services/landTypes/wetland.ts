import { C_TO_CO2E } from '../../models/Calculation';
import type {
  EstimateInput,
  ICalculationResult,
  ISubtypeBreakdown,
  LandTypeMeta,
  LandTypeProvider,
} from './types';

/**
 * Literature-derived long-term soil carbon burial rates (t C / ha / yr).
 * Sources: Alongi 2020, blue carbon syntheses, IPCC Wetlands Supplement (synthesized in brief).
 */
export const WETLAND_META: LandTypeMeta = {
  slug: 'wetland',
  name: 'Wetland',
  description:
    'Coastal (blue carbon), freshwater marshes/swamps, peatlands, and related wetland systems.',
  subtypes: [
    {
      slug: 'mangroves',
      label: 'Mangroves',
      rateTcPerHaYr: 2.3,
      rateLow: 1.0,
      rateHigh: 10.0,
      notes: 'High sediment trapping; strong blue carbon candidate',
    },
    {
      slug: 'tidal_salt_marshes',
      label: 'Tidal Salt Marshes',
      rateTcPerHaYr: 2.2,
      rateLow: 1.0,
      rateHigh: 8.0,
      notes: 'Similar to mangroves; accretion-driven',
    },
    {
      slug: 'seagrasses',
      label: 'Seagrasses',
      rateTcPerHaYr: 1.4,
      rateLow: 0.5,
      rateHigh: 5.0,
      notes: 'Subtidal; often lower than marshes',
    },
    {
      slug: 'peatlands',
      label: 'Peatlands (bogs, fens)',
      rateTcPerHaYr: 0.35,
      rateLow: 0.2,
      rateHigh: 0.5,
      notes: 'Slow accumulation but enormous stocks; vulnerable to drainage',
    },
    {
      slug: 'freshwater_marshes',
      label: 'Freshwater Marshes',
      rateTcPerHaYr: 1.5,
      rateLow: 0.5,
      rateHigh: 5.0,
      notes: 'Highly site-specific; water level critical',
    },
  ],
  defaultUncertaintyFraction: 0.35,
  caveats: [
    'Remote-sensing estimates are screening-level; expect 20–50%+ uncertainty without local calibration.',
    'Many wetlands emit CH₄; full climate impact requires GHG balance, not only CO₂ sequestration.',
    'Carbon credit issuance requires field validation and recognized standards (Verra, Gold Standard, etc.).',
    'Permanence risk: drainage, fire, sea-level rise, or land-use change can release stored carbon.',
    'Mangrove, tidal marsh, seagrass, and peat are not Dynamic World classes; they stay at 0 unless a dedicated map is added. Flooded vegetation and water-margin map to freshwater marsh.',
  ],
};

/** Default mix when no GEE subtype split is provided — do not invent coastal types. */
const DEFAULT_FRACTIONS: Record<string, number> = {
  freshwater_marshes: 1,
};

function normalizeFractions(
  fractions: Record<string, number> | undefined,
  subtypeSlugs: string[]
): Record<string, number> {
  const base = fractions ?? DEFAULT_FRACTIONS;
  const filtered: Record<string, number> = {};
  let sum = 0;
  for (const slug of subtypeSlugs) {
    const v = Math.max(0, base[slug] ?? 0);
    filtered[slug] = v;
    sum += v;
  }
  if (sum <= 0) {
    return { ...DEFAULT_FRACTIONS };
  }
  for (const slug of subtypeSlugs) {
    filtered[slug] = (filtered[slug] ?? 0) / sum;
  }
  return filtered;
}

export const wetlandProvider: LandTypeProvider = {
  meta: WETLAND_META,

  estimate(input: EstimateInput): ICalculationResult {
    const { areaHa, projectionYears, includeMethaneNote, regionalOverrides } = input;
    const fractions = normalizeFractions(
      input.subtypeFractions,
      WETLAND_META.subtypes.map((s) => s.slug)
    );

    const breakdown: ISubtypeBreakdown[] = [];
    let annualTc = 0;
    let annualTcLow = 0;
    let annualTcHigh = 0;

    for (const subtype of WETLAND_META.subtypes) {
      const frac = fractions[subtype.slug] ?? 0;
      if (frac <= 0) continue;

      const subArea = areaHa * frac;
      const rate =
        regionalOverrides?.[subtype.slug] !== undefined
          ? regionalOverrides[subtype.slug]
          : subtype.rateTcPerHaYr;
      const rateLow = subtype.rateLow;
      const rateHigh = subtype.rateHigh;

      const ann = subArea * rate;
      const annLow = subArea * rateLow;
      const annHigh = subArea * rateHigh;

      annualTc += ann;
      annualTcLow += annLow;
      annualTcHigh += annHigh;

      breakdown.push({
        subtype: subtype.slug,
        label: subtype.label,
        areaHa: round(subArea, 4),
        rateTcPerHaYr: rate,
        rateLow,
        rateHigh,
        annualSequestrationTc: round(ann, 4),
        annualSequestrationTcLow: round(annLow, 4),
        annualSequestrationTcHigh: round(annHigh, 4),
        annualSequestrationTco2e: round(ann * C_TO_CO2E, 4),
        notes: subtype.notes,
      });
    }

    const caveats = [...WETLAND_META.caveats];
    if (includeMethaneNote) {
      caveats.unshift(
        'Net GHG: soil carbon sequestration figures do not subtract CH₄ emissions. Many sites may be net warming in the short-to-medium term when methane is included.'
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
      uncertaintyFraction: WETLAND_META.defaultUncertaintyFraction,
      method:
        input.subtypeFractions || input.remoteSensingSummary
          ? 'hybrid_remote_sensing_literature_rates'
          : 'literature_rates_default_mix',
      caveats,
      remoteSensingSummary: input.remoteSensingSummary,
    };
  },
};

function round(n: number, d: number): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
