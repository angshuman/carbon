/**
 * Climate + land-cover fitness analysis for planting species.
 * Produces ranked suggestions with survival and stocking estimates.
 */

import {
  SPECIES_CATALOG,
  getSpecies,
  type ClimateZone,
  type TreeSpecies,
} from './speciesCatalog';

export interface SpeciesFitAnalysis {
  slug: string;
  name: string;
  scientificHint?: string;
  /** Overall recommendation 0–100 */
  score: number;
  climateFit: 'excellent' | 'good' | 'marginal' | 'unsuitable';
  climateZones: ClimateZone[];
  siteClimate: ClimateZone;
  /** Estimated establishment survival 0–1 after climate/site adjustments */
  survivalRate: number;
  survivalPct: number;
  survivalDrivers: string[];
  landCoverFit: 'excellent' | 'good' | 'marginal' | 'unsuitable';
  landCoverNotes: string[];
  maxTreesOnPlantable: number;
  recommendedTreesAtCoverage: number;
  spacingM: number;
  rateTcPerHaYr: number;
  rateLow: number;
  rateHigh: number;
  annualTco2eAtRecommended: number;
  droughtTolerance: number;
  floodTolerance: number;
  notes: string;
  recommended: boolean;
  warnings: string[];
}

export interface SpeciesAnalysisBundle {
  siteClimate: ClimateZone;
  plantableHa: number;
  coveragePct: number;
  landClassFractions: Record<string, number>;
  /** Top candidates (usually 3–5), ranked */
  candidates: SpeciesFitAnalysis[];
  /** Best pick for this site */
  primarySuggestion: SpeciesFitAnalysis | null;
  /** Alternate pick for comparison */
  alternateSuggestion: SpeciesFitAnalysis | null;
  narrative: string;
}

const C_TO_CO2E = 44 / 12;

/**
 * Score catalog species against climate + land mix; estimate survival & capacity.
 */
export function analyzeSpeciesForSite(input: {
  climateZone: ClimateZone | string;
  plantableHa: number;
  coveragePct?: number;
  landClassFractions: Record<string, number>;
  /** Optional user preference to always include */
  preferredSlug?: string;
}): SpeciesAnalysisBundle {
  const siteClimate = input.climateZone as ClimateZone;
  const plantableHa = Math.max(0, input.plantableHa);
  const coveragePct = input.coveragePct ?? 70;
  const fr = input.landClassFractions || {};
  const wetFrac = (fr.wetland || 0) + (fr.water_open || 0);
  const dryPlantable =
    (fr.grassland || 0) + (fr.bare || 0) + (fr.cropland || 0) * 0.75;

  const candidates = SPECIES_CATALOG.map((sp) =>
    scoreSpecies(sp, {
      siteClimate,
      plantableHa,
      coveragePct,
      fr,
      wetFrac,
      dryPlantable,
    })
  ).sort((a, b) => b.score - a.score);

  // Ensure preferred is present and highlighted if provided
  if (input.preferredSlug) {
    const pref = candidates.find((c) => c.slug === input.preferredSlug);
    if (pref) {
      pref.recommended = pref.score >= 45;
    }
  }

  // Mark top as recommended if score is decent
  for (let i = 0; i < candidates.length; i++) {
    candidates[i].recommended = i < 2 && candidates[i].score >= 50;
  }

  const viable = candidates.filter((c) => c.score >= 40 && c.climateFit !== 'unsuitable');
  const primary = viable[0] || candidates[0] || null;
  const alternate =
    viable.find((c) => c.slug !== primary?.slug) ||
    candidates.find((c) => c.slug !== primary?.slug) ||
    null;

  const narrative = buildNarrative(siteClimate, plantableHa, wetFrac, primary, alternate);

  return {
    siteClimate,
    plantableHa,
    coveragePct,
    landClassFractions: fr,
    candidates: candidates.slice(0, 6),
    primarySuggestion: primary,
    alternateSuggestion: alternate,
    narrative,
  };
}

function scoreSpecies(
  sp: TreeSpecies,
  ctx: {
    siteClimate: ClimateZone;
    plantableHa: number;
    coveragePct: number;
    fr: Record<string, number>;
    wetFrac: number;
    dryPlantable: number;
  }
): SpeciesFitAnalysis {
  const warnings: string[] = [];
  const landCoverNotes: string[] = [];
  const survivalDrivers: string[] = [];

  // Climate fit
  let climateFit: SpeciesFitAnalysis['climateFit'] = 'unsuitable';
  let climateScore = 0;
  if (sp.climateZones.includes(ctx.siteClimate)) {
    climateFit = 'excellent';
    climateScore = 40;
    survivalDrivers.push(`Listed for ${ctx.siteClimate} climate`);
  } else if (
    (ctx.siteClimate === 'subtropical' &&
      (sp.climateZones.includes('tropical') || sp.climateZones.includes('temperate'))) ||
    (ctx.siteClimate === 'coastal' &&
      (sp.climateZones.includes('tropical') || sp.climateZones.includes('subtropical')))
  ) {
    climateFit = 'good';
    climateScore = 28;
    survivalDrivers.push(`Acceptable near-edge climate (${ctx.siteClimate})`);
  } else if (
    Math.abs(zoneRank(ctx.siteClimate) - Math.min(...sp.climateZones.map(zoneRank))) <= 1
  ) {
    climateFit = 'marginal';
    climateScore = 12;
    warnings.push(`${sp.name} is marginal for ${ctx.siteClimate} — survival risk elevated`);
    survivalDrivers.push('Climate zone mismatch (marginal)');
  } else {
    climateFit = 'unsuitable';
    climateScore = 0;
    warnings.push(`${sp.name} is unsuitable for ${ctx.siteClimate} climate`);
    survivalDrivers.push('Climate zone mismatch (unsuitable)');
  }

  // Land cover fit
  let landScore = 0;
  let landCoverFit: SpeciesFitAnalysis['landCoverFit'] = 'good';
  const isMangrove = sp.slug === 'mangrove';

  if (isMangrove) {
    if (ctx.wetFrac >= 0.2) {
      landScore = 35;
      landCoverFit = 'excellent';
      landCoverNotes.push(
        `Wetland/open-water signal ~${pct(ctx.wetFrac)} supports mangrove restoration`
      );
    } else if (ctx.wetFrac >= 0.08) {
      landScore = 18;
      landCoverFit = 'marginal';
      landCoverNotes.push('Limited wet signal — verify intertidal hydrology before mangrove');
      warnings.push('Mangrove needs confirmed tidal/saline hydrology');
    } else {
      landScore = 0;
      landCoverFit = 'unsuitable';
      landCoverNotes.push('Little wetland/water cover — mangrove not appropriate inland');
      warnings.push('Do not plant mangrove on dry inland plantable land');
    }
  } else {
    // Dryland species: penalize high wetland
    if (ctx.wetFrac > 0.35) {
      landScore = 5;
      landCoverFit = 'unsuitable';
      landCoverNotes.push(
        'Dominant wetland/water — dryland plantation inappropriate; consider mangrove/restoration'
      );
      warnings.push(`${sp.name} should not be planted on wetland/flooded areas`);
    } else if (ctx.wetFrac > 0.15) {
      landScore = 15;
      landCoverFit = 'marginal';
      landCoverNotes.push(
        'Partial wetland — plant only on dry plantable fraction; exclude flooded zones'
      );
      warnings.push('Exclude wetland patches from dryland planting footprint');
    } else if (ctx.dryPlantable > 0.25 || ctx.plantableHa > 0.1) {
      landScore = 30;
      landCoverFit = 'excellent';
      landCoverNotes.push('Grassland/bare/cropland plantable share supports dryland trees');
    } else {
      landScore = 12;
      landCoverFit = 'marginal';
      landCoverNotes.push('Limited convertible dry cover');
    }

    // Built penalty
    if ((ctx.fr.built || 0) > 0.25) {
      landScore = Math.max(0, landScore - 8);
      landCoverNotes.push('High built cover reduces continuous planting blocks');
    }
  }

  // Survival estimate
  let survival = sp.baseSurvivalRate;
  if (climateFit === 'excellent') {
    survival *= 1.0;
  } else if (climateFit === 'good') {
    survival *= 0.92;
    survivalDrivers.push('−8% survival for near-edge climate');
  } else if (climateFit === 'marginal') {
    survival *= 0.75;
    survivalDrivers.push('−25% survival for climate mismatch');
  } else {
    survival *= 0.45;
    survivalDrivers.push('−55% survival — climate unsuitable');
  }

  if (!isMangrove && ctx.wetFrac > 0.2) {
    const floodPenalty = Math.max(0.55, 1 - (5 - sp.floodTolerance) * 0.08);
    survival *= floodPenalty;
    survivalDrivers.push(
      `Flood/wet exposure adjusts survival ×${floodPenalty.toFixed(2)} (flood tol ${sp.floodTolerance}/5)`
    );
  }
  if (isMangrove && ctx.wetFrac < 0.15) {
    survival *= 0.5;
    survivalDrivers.push('Dry site halves expected mangrove survival');
  }

  // Drought proxy: subtropical/tropical dry plantable with bare>0.2
  if ((ctx.fr.bare || 0) > 0.25 && sp.droughtTolerance <= 2) {
    survival *= 0.85;
    survivalDrivers.push('Bare/dry surface + low drought tolerance (−15%)');
    warnings.push(`${sp.name} may need irrigation on bare/dry patches`);
  }

  survival = clamp01(survival);
  survivalDrivers.push(`Base survival ${(sp.baseSurvivalRate * 100).toFixed(0)}% → adjusted ${(survival * 100).toFixed(0)}%`);

  // Capacity
  const plantedHa = ctx.plantableHa * (ctx.coveragePct / 100);
  // For mangrove, plantable may include wetland share — caller already sets plantableHa
  const maxTreesOnPlantable = Math.floor(ctx.plantableHa * sp.maxTreesPerHa);
  const recommendedTreesAtCoverage = Math.floor(plantedHa * sp.recommendedTreesPerHa);
  const annualTco2eAtRecommended = plantedHa * sp.rateTcPerHaYr * C_TO_CO2E;

  // Bonus for survival & rate
  const survivalScore = survival * 15;
  const productivityScore = Math.min(10, sp.rateTcPerHaYr * 2);
  const score = Math.round(
    Math.min(100, climateScore + landScore + survivalScore + productivityScore)
  );

  return {
    slug: sp.slug,
    name: sp.name,
    scientificHint: sp.scientificHint,
    score,
    climateFit,
    climateZones: sp.climateZones,
    siteClimate: ctx.siteClimate,
    survivalRate: round4(survival),
    survivalPct: Math.round(survival * 1000) / 10,
    survivalDrivers,
    landCoverFit,
    landCoverNotes,
    maxTreesOnPlantable,
    recommendedTreesAtCoverage,
    spacingM: sp.spacingM,
    rateTcPerHaYr: sp.rateTcPerHaYr,
    rateLow: sp.rateLow,
    rateHigh: sp.rateHigh,
    annualTco2eAtRecommended: round4(annualTco2eAtRecommended),
    droughtTolerance: sp.droughtTolerance,
    floodTolerance: sp.floodTolerance,
    notes: sp.notes,
    recommended: false,
    warnings,
  };
}

function buildNarrative(
  climate: ClimateZone,
  plantableHa: number,
  wetFrac: number,
  primary: SpeciesFitAnalysis | null,
  alternate: SpeciesFitAnalysis | null
): string {
  const parts: string[] = [];
  parts.push(
    `Site climate prior is ${climate}. Plantable area for stocking is ~${plantableHa.toFixed(2)} ha after excluding non-convertible covers.`
  );
  if (wetFrac > 0.25) {
    parts.push(
      `Wetland/water fractions are substantial (~${pct(wetFrac)}) — dryland plantations are constrained; mangrove or wetland restoration may be preferable.`
    );
  } else {
    parts.push(
      'Planting footprint is limited to grassland, bare, and eligible cropland shares; built, open water, and wetland (except mangrove programs) are excluded.'
    );
  }
  if (primary) {
    parts.push(
      `Primary suggestion: ${primary.name} (score ${primary.score}/100, climate ${primary.climateFit}, expected survival ~${primary.survivalPct}%, up to ~${primary.maxTreesOnPlantable.toLocaleString()} trees at max density).`
    );
  }
  if (alternate) {
    parts.push(
      `Comparison alternative: ${alternate.name} (score ${alternate.score}/100, survival ~${alternate.survivalPct}%, ~${alternate.recommendedTreesAtCoverage.toLocaleString()} trees at target coverage).`
    );
  }
  return parts.join(' ');
}

/** Build mix weights from primary (+ optional alternate) */
export function mixFromSuggestions(
  primary: SpeciesFitAnalysis | null,
  alternate: SpeciesFitAnalysis | null,
  preferredSlug?: string
): Array<{ slug: string; weightPct: number }> {
  if (preferredSlug && getSpecies(preferredSlug)) {
    if (alternate && alternate.slug !== preferredSlug && alternate.score >= 45) {
      return [
        { slug: preferredSlug, weightPct: 70 },
        { slug: alternate.slug, weightPct: 30 },
      ];
    }
    return [{ slug: preferredSlug, weightPct: 100 }];
  }
  if (primary && alternate && alternate.score >= 50) {
    return [
      { slug: primary.slug, weightPct: 65 },
      { slug: alternate.slug, weightPct: 35 },
    ];
  }
  if (primary) return [{ slug: primary.slug, weightPct: 100 }];
  return [{ slug: 'mixed_native_tropical', weightPct: 100 }];
}

function zoneRank(z: ClimateZone | string): number {
  const order: Record<string, number> = {
    tropical: 0,
    coastal: 0,
    subtropical: 1,
    temperate: 2,
    boreal: 3,
  };
  return order[z] ?? 2;
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
