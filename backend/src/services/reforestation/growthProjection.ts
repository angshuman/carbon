/**
 * Year-by-year carbon projection for reforestation plantings.
 *
 * Combines:
 *  - Species mean sequestration rates (t C/ha/yr at mature/mid-rotation)
 *  - Establishment growth curve (slow early years → full rate by establishment)
 *  - Climate-adjusted establishment survival (mortality concentrated in years 1–3)
 *  - Ongoing annual mortality after establishment
 *
 * Screening model — not MRV or allometric inventory.
 */

import { C_TO_CO2E } from '../../models/Calculation';
import { getSpecies } from './speciesCatalog';

export interface SpeciesStockingInput {
  slug: string;
  name: string;
  areaHa: number;
  treesPlanted: number;
  /** Climate-adjusted establishment survival 0–100 */
  survivalPct: number;
}

export interface YearProjection {
  year: number;
  /** Incremental sequestration this year (t CO₂e) */
  annualTco2e: number;
  annualTc: number;
  annualTco2eLow: number;
  annualTco2eHigh: number;
  /** Cumulative from year 0 through this year (t CO₂e) */
  cumulativeTco2e: number;
  cumulativeTc: number;
  cumulativeTco2eLow: number;
  cumulativeTco2eHigh: number;
  /** Effective living fraction of original planting (weighted) */
  livingFraction: number;
  /** Growth multiplier vs mature rate (weighted) */
  growthFactor: number;
  bySpecies: Array<{
    slug: string;
    name: string;
    annualTco2e: number;
    cumulativeTco2e: number;
    livingTrees: number;
    growthFactor: number;
  }>;
}

export interface GrowthProjectionResult {
  horizonYears: number;
  method: string;
  notes: string[];
  /** Mature-rate annual (no growth curve, full stock) — reference only */
  matureAnnualTco2e: number;
  /** Mean annual over horizon from growth model */
  meanAnnualTco2e: number;
  /** End-of-horizon cumulative */
  totalCumulativeTco2e: number;
  totalCumulativeTco2eLow: number;
  totalCumulativeTco2eHigh: number;
  series: YearProjection[];
  /** Chart-friendly cumulative series */
  cumulativeChart: Array<{
    x: number;
    y: number;
    yLow: number;
    yHigh: number;
  }>;
  /** Chart-friendly annual series */
  annualChart: Array<{
    x: number;
    y: number;
    yLow: number;
    yHigh: number;
  }>;
}

/**
 * Project yearly carbon capture for a multi-species planting.
 */
export function projectCarbonGrowth(input: {
  species: SpeciesStockingInput[];
  horizonYears: number;
}): GrowthProjectionResult {
  const horizon = Math.max(1, Math.min(100, Math.floor(input.horizonYears)));
  const notes: string[] = [
    'Growth curve: sequestration ramps from low early productivity to mature rate over species establishment years.',
    'Survival: establishment mortality applied mainly in years 1–3; light annual mortality thereafter.',
    'Rates are screening literature midpoints (t C/ha/yr), converted with 44/12 to t CO₂e.',
  ];

  type SpState = {
    slug: string;
    name: string;
    areaHa: number;
    treesPlanted: number;
    establishmentSurvival: number;
    annualMortality: number;
    establishmentYears: number;
    rate: number;
    rateLow: number;
    rateHigh: number;
  };

  const states: SpState[] = input.species.map((s) => {
    const cat = getSpecies(s.slug);
    const establishmentSurvival = clamp01((s.survivalPct ?? 75) / 100);
    // Faster-growing / short-rotation species: slightly higher ongoing mortality
    const establishmentYears = cat?.establishmentYears ?? 10;
    const annualMortality =
      establishmentYears <= 6 ? 0.018 : establishmentYears <= 10 ? 0.012 : 0.008;
    return {
      slug: s.slug,
      name: s.name,
      areaHa: Math.max(0, s.areaHa),
      treesPlanted: Math.max(0, s.treesPlanted),
      establishmentSurvival,
      annualMortality,
      establishmentYears,
      rate: cat?.rateTcPerHaYr ?? 1.5,
      rateLow: cat?.rateLow ?? (cat?.rateTcPerHaYr ?? 1.5) * 0.4,
      rateHigh: cat?.rateHigh ?? (cat?.rateTcPerHaYr ?? 1.5) * 2,
    };
  });

  let matureAnnualTc = 0;
  for (const st of states) {
    matureAnnualTc += st.areaHa * st.rate;
  }

  const series: YearProjection[] = [];
  let cumTc = 0;
  let cumLow = 0;
  let cumHigh = 0;
  let cumTco2e = 0;

  // Year 0 = planting year (negligible growth)
  series.push({
    year: 0,
    annualTco2e: 0,
    annualTc: 0,
    annualTco2eLow: 0,
    annualTco2eHigh: 0,
    cumulativeTco2e: 0,
    cumulativeTc: 0,
    cumulativeTco2eLow: 0,
    cumulativeTco2eHigh: 0,
    livingFraction: 1,
    growthFactor: 0,
    bySpecies: states.map((st) => ({
      slug: st.slug,
      name: st.name,
      annualTco2e: 0,
      cumulativeTco2e: 0,
      livingTrees: st.treesPlanted,
      growthFactor: 0,
    })),
  });

  const speciesCumTco2e = new Map<string, number>();
  for (const st of states) speciesCumTco2e.set(st.slug, 0);

  for (let year = 1; year <= horizon; year++) {
    let annualTc = 0;
    let annualLow = 0;
    let annualHigh = 0;
    let weightLiving = 0;
    let weightGrowth = 0;
    let weightArea = 0;
    const bySpecies: YearProjection['bySpecies'] = [];

    for (const st of states) {
      const livingFrac = livingFractionAtYear(
        year,
        st.establishmentSurvival,
        st.annualMortality
      );
      const g = growthFactorAtYear(year, st.establishmentYears);
      const factor = livingFrac * g;
      const tc = st.areaHa * st.rate * factor;
      const lo = st.areaHa * st.rateLow * factor;
      const hi = st.areaHa * st.rateHigh * factor;
      annualTc += tc;
      annualLow += lo;
      annualHigh += hi;
      weightLiving += livingFrac * st.areaHa;
      weightGrowth += g * st.areaHa;
      weightArea += st.areaHa;

      const annTco2e = tc * C_TO_CO2E;
      const prev = speciesCumTco2e.get(st.slug) || 0;
      const next = prev + annTco2e;
      speciesCumTco2e.set(st.slug, next);

      bySpecies.push({
        slug: st.slug,
        name: st.name,
        annualTco2e: round4(annTco2e),
        cumulativeTco2e: round4(next),
        livingTrees: Math.floor(st.treesPlanted * livingFrac),
        growthFactor: round4(g),
      });
    }

    cumTc += annualTc;
    cumLow += annualLow;
    cumHigh += annualHigh;
    cumTco2e = cumTc * C_TO_CO2E;

    series.push({
      year,
      annualTc: round4(annualTc),
      annualTco2e: round4(annualTc * C_TO_CO2E),
      annualTco2eLow: round4(annualLow * C_TO_CO2E),
      annualTco2eHigh: round4(annualHigh * C_TO_CO2E),
      cumulativeTc: round4(cumTc),
      cumulativeTco2e: round4(cumTco2e),
      cumulativeTco2eLow: round4(cumLow * C_TO_CO2E),
      cumulativeTco2eHigh: round4(cumHigh * C_TO_CO2E),
      livingFraction: round4(weightArea > 0 ? weightLiving / weightArea : 0),
      growthFactor: round4(weightArea > 0 ? weightGrowth / weightArea : 0),
      bySpecies,
    });
  }

  const meanAnnualTco2e = horizon > 0 ? cumTco2e / horizon : 0;
  const last = series[series.length - 1];

  return {
    horizonYears: horizon,
    method: 'growth_curve_x_establishment_survival_x_area_rates_v1',
    notes,
    matureAnnualTco2e: round4(matureAnnualTc * C_TO_CO2E),
    meanAnnualTco2e: round4(meanAnnualTco2e),
    totalCumulativeTco2e: last.cumulativeTco2e,
    totalCumulativeTco2eLow: last.cumulativeTco2eLow,
    totalCumulativeTco2eHigh: last.cumulativeTco2eHigh,
    series,
    cumulativeChart: series.map((s) => ({
      x: s.year,
      y: s.cumulativeTco2e,
      yLow: s.cumulativeTco2eLow,
      yHigh: s.cumulativeTco2eHigh,
    })),
    annualChart: series.map((s) => ({
      x: s.year,
      y: s.annualTco2e,
      yLow: s.annualTco2eLow,
      yHigh: s.annualTco2eHigh,
    })),
  };
}

/**
 * Living fraction of original planting at end of year `year`.
 * Early mortality drives down to establishmentSurvival by year 3;
 * then compound annual mortality.
 */
export function livingFractionAtYear(
  year: number,
  establishmentSurvival: number,
  annualMortality: number
): number {
  const S = clamp01(establishmentSurvival);
  if (year <= 0) return 1;
  if (year <= 3) {
    // Smooth approach to establishment survival over first 3 years
    // year 1: closer to 1, year 3: ~S
    const t = year / 3;
    // Convex early loss (more death early)
    return 1 - (1 - S) * Math.pow(t, 0.85);
  }
  return S * Math.pow(1 - annualMortality, year - 3);
}

/**
 * Growth multiplier vs mature mean annual rate.
 * Chapman–Richards style ramp: slow start, approaches ~1 by establishmentYears,
 * slight plateau after (never far above 1 for screening).
 */
export function growthFactorAtYear(year: number, establishmentYears: number): number {
  if (year <= 0) return 0;
  const T = Math.max(3, establishmentYears);
  // Asymptotic: 1 - exp(-k y), choose k so at y=T factor ≈ 0.92
  const k = -Math.log(0.08) / T;
  const g = 1 - Math.exp(-k * year);
  // Soft cap / mild post-peak hold (mature stands still sequester at ~rate)
  return Math.min(1.05, g);
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
