/**
 * Screening catalog of planting species for reforestation offset projects.
 * Densities are practical stocking rates (trees/ha), not silvicultural optima.
 * Sequestration rates are order-of-magnitude aboveground+root C accumulation (t C/ha/yr)
 * averaged over early–mid rotation — for screening only.
 */

export type ClimateZone =
  | 'tropical'
  | 'subtropical'
  | 'temperate'
  | 'boreal'
  | 'coastal';

export interface TreeSpecies {
  slug: string;
  name: string;
  scientificHint?: string;
  climateZones: ClimateZone[];
  /** Recommended spacing (m) — used for max trees */
  spacingM: number;
  /** Max trees/ha from spacing (≈ 10_000 / spacing²) */
  maxTreesPerHa: number;
  /** Practical planting density (often below max for survival) */
  recommendedTreesPerHa: number;
  /** Mean annual C accumulation t C/ha/yr (screening mid) */
  rateTcPerHaYr: number;
  rateLow: number;
  rateHigh: number;
  /** Years to meaningful canopy / early maturity proxy */
  establishmentYears: number;
  /** Expected year-1–3 survival under suitable climate (0–1) */
  baseSurvivalRate: number;
  /** Drought tolerance 1–5 (5 = very tolerant) */
  droughtTolerance: number;
  /** Flood / waterlogging tolerance 1–5 */
  floodTolerance: number;
  notes: string;
  /** Prefer planting on these RS carbon classes */
  preferredCover: string[];
  /** Hard-incompatible covers (should not plant here) */
  incompatibleCover?: string[];
}

export const SPECIES_CATALOG: TreeSpecies[] = [
  {
    slug: 'mixed_native_tropical',
    name: 'Mixed native (tropical)',
    climateZones: ['tropical', 'subtropical'],
    spacingM: 3,
    maxTreesPerHa: 1111,
    recommendedTreesPerHa: 800,
    rateTcPerHaYr: 2.2,
    rateLow: 0.8,
    rateHigh: 5.0,
    establishmentYears: 8,
    baseSurvivalRate: 0.78,
    droughtTolerance: 3,
    floodTolerance: 2,
    notes: 'Biodiversity-friendly; slower early biomass than monoculture eucalyptus',
    preferredCover: ['grassland', 'bare', 'cropland'],
    incompatibleCover: ['built', 'water_open'],
  },
  {
    slug: 'eucalyptus',
    name: 'Eucalyptus (fast-growing)',
    climateZones: ['tropical', 'subtropical', 'temperate'],
    spacingM: 2.5,
    maxTreesPerHa: 1600,
    recommendedTreesPerHa: 1100,
    rateTcPerHaYr: 3.5,
    rateLow: 1.5,
    rateHigh: 8.0,
    establishmentYears: 5,
    baseSurvivalRate: 0.82,
    droughtTolerance: 4,
    floodTolerance: 1,
    notes: 'High productivity; water demand and monoculture risk',
    preferredCover: ['grassland', 'bare'],
    incompatibleCover: ['built', 'water_open', 'wetland'],
  },
  {
    slug: 'teak',
    name: 'Teak',
    scientificHint: 'Tectona grandis',
    climateZones: ['tropical', 'subtropical'],
    spacingM: 3,
    maxTreesPerHa: 1111,
    recommendedTreesPerHa: 700,
    rateTcPerHaYr: 2.0,
    rateLow: 0.7,
    rateHigh: 4.5,
    establishmentYears: 12,
    baseSurvivalRate: 0.75,
    droughtTolerance: 3,
    floodTolerance: 2,
    notes: 'Long rotation timber co-benefit',
    preferredCover: ['grassland', 'bare', 'cropland'],
    incompatibleCover: ['built', 'water_open', 'wetland'],
  },
  {
    slug: 'pine',
    name: 'Pine (temperate/plantation)',
    climateZones: ['temperate', 'subtropical', 'boreal'],
    spacingM: 2.5,
    maxTreesPerHa: 1600,
    recommendedTreesPerHa: 1200,
    rateTcPerHaYr: 1.6,
    rateLow: 0.5,
    rateHigh: 3.5,
    establishmentYears: 10,
    baseSurvivalRate: 0.8,
    droughtTolerance: 3,
    floodTolerance: 1,
    notes: 'Common offset plantation species in temperate zones',
    preferredCover: ['grassland', 'bare'],
    incompatibleCover: ['built', 'water_open', 'wetland'],
  },
  {
    slug: 'oak_mixed_temperate',
    name: 'Oak / mixed temperate hardwood',
    climateZones: ['temperate'],
    spacingM: 4,
    maxTreesPerHa: 625,
    recommendedTreesPerHa: 450,
    rateTcPerHaYr: 1.2,
    rateLow: 0.4,
    rateHigh: 2.5,
    establishmentYears: 15,
    baseSurvivalRate: 0.72,
    droughtTolerance: 3,
    floodTolerance: 2,
    notes: 'Slower; high permanence narrative if protected',
    preferredCover: ['grassland', 'bare'],
    incompatibleCover: ['built', 'water_open', 'wetland'],
  },
  {
    slug: 'mangrove',
    name: 'Mangrove (coastal blue carbon)',
    climateZones: ['tropical', 'subtropical', 'coastal'],
    spacingM: 2,
    maxTreesPerHa: 2500,
    recommendedTreesPerHa: 1600,
    rateTcPerHaYr: 2.3,
    rateLow: 1.0,
    rateHigh: 6.0,
    establishmentYears: 7,
    baseSurvivalRate: 0.7,
    droughtTolerance: 1,
    floodTolerance: 5,
    notes: 'Requires intertidal / saline conditions; not for dry inland sites',
    preferredCover: ['wetland', 'water_open', 'bare', 'grassland'],
    incompatibleCover: ['built'],
  },
  {
    slug: 'bamboo',
    name: 'Bamboo',
    climateZones: ['tropical', 'subtropical'],
    spacingM: 3,
    maxTreesPerHa: 1111,
    recommendedTreesPerHa: 500,
    rateTcPerHaYr: 4.0,
    rateLow: 1.5,
    rateHigh: 10.0,
    establishmentYears: 4,
    baseSurvivalRate: 0.85,
    droughtTolerance: 3,
    floodTolerance: 3,
    notes: 'Very fast biomass; different permanence profile than timber',
    preferredCover: ['grassland', 'bare', 'cropland'],
    incompatibleCover: ['built', 'water_open'],
  },
];

export function getSpecies(slug: string): TreeSpecies | undefined {
  return SPECIES_CATALOG.find((s) => s.slug === slug);
}

export function listSpecies(zone?: string): TreeSpecies[] {
  if (!zone) return SPECIES_CATALOG;
  return SPECIES_CATALOG.filter((s) =>
    s.climateZones.includes(zone as ClimateZone)
  );
}

export function maxTreesForArea(species: TreeSpecies, plantableHa: number): number {
  return Math.floor(Math.max(0, plantableHa) * species.maxTreesPerHa);
}

export function treesFromCoverage(
  species: TreeSpecies,
  plantableHa: number,
  coveragePct: number
): number {
  const frac = Math.min(100, Math.max(0, coveragePct)) / 100;
  return Math.floor(plantableHa * frac * species.recommendedTreesPerHa);
}

export function climateZoneFromLat(lat: number, wetCoastalHint?: boolean): ClimateZone {
  if (wetCoastalHint) return 'coastal';
  const a = Math.abs(lat);
  if (a < 23.5) return 'tropical';
  if (a < 35) return 'subtropical';
  if (a < 55) return 'temperate';
  return 'boreal';
}
