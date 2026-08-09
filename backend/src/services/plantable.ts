import { C_TO_CO2E } from '../models/Calculation';
import type { LandCoverDecision } from './landCover';
import { getSpecies, SPECIES_CATALOG } from './reforestation/speciesCatalog';

/**
 * Convertible land covers → forest / plantation opportunity.
 * Current carbon stays separate; this is additional potential if converted.
 */

export interface ConvertibleClass {
  key: string;
  label: string;
  fractionOfAoi: number;
  areaHa: number;
  /** Share of this class treated as plantable for reforestation */
  convertibleShare: number;
  plantableHa: number;
  notes: string;
}

export interface ReforestationPotential {
  plantableHa: number;
  plantableFraction: number;
  nonPlantableHa: number;
  convertibleClasses: ConvertibleClass[];
  constraints: string[];
  /** Default screening scenario if plantable land is reforested */
  conversionScenario: {
    description: string;
    speciesSlug: string;
    speciesName: string;
    coveragePct: number;
    plantedHa: number;
    trees: number;
    maxTrees: number;
    spacingM: number;
    annualSequestrationTc: number;
    annualSequestrationTco2e: number;
    annualLowTco2e: number;
    annualHighTco2e: number;
    horizonYears: number;
    cumulativeTco2e: number;
    method: string;
  } | null;
  notes: string[];
}

/** How much of each RS class can be converted to forest planting */
const CONVERTIBILITY: Record<
  string,
  { share: number; label: string; notes: string }
> = {
  grassland: {
    share: 1,
    label: 'Grassland',
    notes: 'Primary reforestation opportunity',
  },
  bare: {
    share: 0.95,
    label: 'Bare / sparse',
    notes: 'Highly convertible if soil/access allow',
  },
  cropland: {
    share: 0.75,
    label: 'Cropland',
    notes: 'Conversion assumes land-use change / set-aside; not automatic',
  },
  forest: {
    share: 0.1,
    label: 'Existing forest (enrichment only)',
    notes: 'Only understocked gaps counted for new planting',
  },
  wetland: {
    share: 0.35,
    label: 'Wetland / flooded vegetation',
    notes: 'Partial — mangrove or wetland restoration, not dryland plantation',
  },
  built: {
    share: 0,
    label: 'Built',
    notes: 'Not plantable',
  },
  water_open: {
    share: 0,
    label: 'Open water',
    notes: 'Not plantable',
  },
  other: {
    share: 0.25,
    label: 'Other',
    notes: 'Conservative plantable share',
  },
};

export function computeReforestationPotential(input: {
  areaHa: number;
  decision: LandCoverDecision;
  lat?: number;
  horizonYears?: number;
  coveragePct?: number;
}): ReforestationPotential {
  const { areaHa, decision } = input;
  const fr = decision.landClassFractions;
  const coveragePct = input.coveragePct ?? 80;
  const horizonYears = input.horizonYears ?? 20;
  const notes: string[] = [
    'Section B estimates additional carbon if plantable covers are converted to forest — separate from current land-cover sequestration (Section A).',
    'Convertible shares are screening defaults, not legal land-use permissions.',
  ];
  const constraints: string[] = [];

  const classKeys = [
    'grassland',
    'bare',
    'cropland',
    'forest',
    'wetland',
    'built',
    'water_open',
    'other',
  ] as const;

  const convertibleClasses: ConvertibleClass[] = [];
  let plantableHa = 0;

  for (const key of classKeys) {
    const fractionOfAoi = fr[key] ?? 0;
    if (fractionOfAoi < 0.01) continue;
    const conf = CONVERTIBILITY[key] || CONVERTIBILITY.other;
    const areaClass = areaHa * fractionOfAoi;
    const plantable = areaClass * conf.share;
    plantableHa += plantable;
    convertibleClasses.push({
      key,
      label: conf.label,
      fractionOfAoi: round4(fractionOfAoi),
      areaHa: round4(areaClass),
      convertibleShare: conf.share,
      plantableHa: round4(plantable),
      notes: conf.notes,
    });
    if (conf.share === 0 && fractionOfAoi > 0.1) {
      constraints.push(`${conf.label} (~${pct(fractionOfAoi)}) excluded from planting`);
    }
  }

  plantableHa = Math.min(areaHa, plantableHa);
  const plantableFraction = areaHa > 0 ? plantableHa / areaHa : 0;
  const nonPlantableHa = Math.max(0, areaHa - plantableHa);

  if (plantableFraction < 0.15) {
    constraints.push('Low plantable fraction — limited reforestation upside on this AOI');
  }
  if ((fr.built || 0) > 0.2) {
    constraints.push('High built cover — buffer zones and permits will reduce plantable area further');
  }

  // Default species by site
  const lat = Math.abs(input.lat ?? 0);
  let speciesSlug = 'mixed_native_tropical';
  if ((fr.wetland || 0) + (fr.water_open || 0) > 0.25) {
    speciesSlug = 'mangrove';
    notes.push('Wet site signal → default conversion scenario uses mangrove stocking');
  } else if (lat >= 35 && lat < 55) {
    speciesSlug = 'oak_mixed_temperate';
  } else if (lat >= 55) {
    speciesSlug = 'pine';
  } else if (lat >= 23.5) {
    speciesSlug = 'teak';
  }

  const species = getSpecies(speciesSlug) || SPECIES_CATALOG[0];
  const plantedHa = plantableHa * (coveragePct / 100);
  const maxTrees = Math.floor(plantableHa * species.maxTreesPerHa);
  const trees = Math.min(
    maxTrees,
    Math.floor(plantedHa * species.recommendedTreesPerHa)
  );

  let conversionScenario: ReforestationPotential['conversionScenario'] = null;
  if (plantableHa >= 0.05) {
    const annualTc = plantedHa * species.rateTcPerHaYr;
    const annualLow = plantedHa * species.rateLow;
    const annualHigh = plantedHa * species.rateHigh;
    conversionScenario = {
      description: `Convert ${coveragePct}% of plantable area (${plantedHa.toFixed(2)} ha) to ${species.name}`,
      speciesSlug: species.slug,
      speciesName: species.name,
      coveragePct,
      plantedHa: round4(plantedHa),
      trees,
      maxTrees,
      spacingM: species.spacingM,
      annualSequestrationTc: round4(annualTc),
      annualSequestrationTco2e: round4(annualTc * C_TO_CO2E),
      annualLowTco2e: round4(annualLow * C_TO_CO2E),
      annualHighTco2e: round4(annualHigh * C_TO_CO2E),
      horizonYears,
      cumulativeTco2e: round4(annualTc * C_TO_CO2E * horizonYears),
      method: 'conversion_scenario_plantable_x_species_rate',
    };
  } else {
    notes.push('Plantable area too small for a conversion scenario');
  }

  return {
    plantableHa: round4(plantableHa),
    plantableFraction: round4(plantableFraction),
    nonPlantableHa: round4(nonPlantableHa),
    convertibleClasses,
    constraints,
    conversionScenario,
    notes,
  };
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
