import type { IRegionGeometry } from '../../models/Region';
import {
  geometryBbox,
  geometryVertices,
  polygonAreaHa,
  polygonCentroid,
} from '../../utils/geo';
import { analyzeAoiLandCover } from '../gee';
import { computeReforestationPotential } from '../plantable';
import { AgentTrace, type ReasoningRun, type TraceListener } from '../agentTrace';
import {
  SPECIES_CATALOG,
  climateZoneFromLat,
  getSpecies,
  listSpecies,
  type ClimateZone,
} from './speciesCatalog';
import {
  analyzeSpeciesForSite,
  mixFromSuggestions,
  type SpeciesAnalysisBundle,
} from './speciesAnalysis';

export interface ReforestationUserIntent {
  name: string;
  description?: string;
  /** Target canopy/planting coverage of plantable area (0–100) */
  targetCoveragePct?: number;
  /** Explicit tree count request (optional; conflict-resolved vs coverage) */
  targetTreeCount?: number;
  /** Species slugs + mix weights (normalized later) */
  speciesMix?: Array<{ slug: string; weightPct: number }>;
  /** Preferred single species if mix omitted */
  primarySpeciesSlug?: string;
  /** Planning horizon years for carbon projection */
  horizonYears?: number;
  /** Annual emissions to offset (t CO2e/yr) — optional goal */
  offsetGoalTco2ePerYear?: number;
  climateHint?: ClimateZone;
}

export interface LandClassPlantability {
  key: string;
  label: string;
  fractionOfAoi: number;
  areaHa: number;
  plantableShare: number;
  plantableHa: number;
  plantable: boolean;
  notes: string;
  color: string;
}

export interface ReforestationRequirements {
  projectName: string;
  description?: string;
  aoi: {
    areaHa: number;
    centroid: { lat: number; lng: number } | null;
    bbox: { west: number; south: number; east: number; north: number } | null;
    vertices: Array<{ order: number; lat: number; lng: number }>;
  };
  siteSuitability: {
    plantableFraction: number;
    plantableHa: number;
    nonPlantableHa: number;
    constraints: string[];
    landClassFractions: Record<string, number>;
    landClassBreakdown: LandClassPlantability[];
    primaryCover: string;
    /** Why certain classes cannot host trees */
    exclusionRules: string[];
  };
  climateZone: ClimateZone | string;
  /** Ranked climate + land-cover species analysis */
  speciesAnalysis: SpeciesAnalysisBundle;
  species: Array<{
    slug: string;
    name: string;
    weightPct: number;
    maxTreesPerHa: number;
    recommendedTreesPerHa: number;
    spacingM: number;
    rateTcPerHaYr: number;
    survivalPct?: number;
    climateFit?: string;
  }>;
  targets: {
    coveragePct: number;
    requestedTrees?: number;
    horizonYears: number;
    offsetGoalTco2ePerYear?: number;
  };
  capacity: {
    maxTreesTotal: number;
    recommendedTreesAtCoverage: number;
    /** After expected survival (screening) */
    survivingTreesAtRecommended?: number;
  };
  openQuestions: string[];
  assumptions: string[];
  readiness: 'ready' | 'needs_clarification';
}

export interface RequirementsAgentResult {
  requirements: ReforestationRequirements;
  reasoningRun: ReasoningRun;
}

const CLASS_COLORS: Record<string, string> = {
  grassland: '#88B053',
  bare: '#A59B8F',
  cropland: '#E49635',
  forest: '#397D49',
  wetland: '#7A87C6',
  built: '#C4281B',
  water_open: '#419BDF',
  other: '#94a3b8',
};

/**
 * Agent 1 — Requirements gatherer.
 * Live land-cover → plantable vs excluded classes → climate zone →
 * species fit / survival → max realistic tree capacity.
 */
export async function runRequirementsAgent(input: {
  organizationId: string;
  geometry: IRegionGeometry;
  intent: ReforestationUserIntent;
  projectId?: string;
  onEntry?: TraceListener;
}): Promise<RequirementsAgentResult> {
  const { organizationId, geometry, intent, projectId, onEntry } = input;
  const trace = new AgentTrace({
    agent: 'reforestation-site-analysis',
    goal: `Analyze plantable land, climate fit, and planting capacity for "${intent.name}"`,
    organizationId,
    reportId: projectId,
    onEntry,
  });

  try {
    const areaHa = polygonAreaHa(geometry);
    const c = polygonCentroid(geometry);
    const centroid = c ? { lng: c[0], lat: c[1] } : null;
    const bbox = geometryBbox(geometry);
    const vertices = geometryVertices(geometry).map((v, i) => ({
      order: i + 1,
      lat: v.lat,
      lng: v.lng,
    }));

    await trace.step('intake', 'Capture buyer intent and AOI basics', async () => {
      trace.thought(
        'Buyers need: which land can actually host trees (not wetland/built/water), climate-appropriate species with survival odds, and a hard max tree count.'
      );
      trace.observe('Intent received', {
        name: intent.name,
        targetCoveragePct: intent.targetCoveragePct,
        targetTreeCount: intent.targetTreeCount,
        primarySpeciesSlug: intent.primarySpeciesSlug,
        areaHa: round4(areaHa),
        centroid,
      });
      if (areaHa <= 0) throw new Error('AOI area is zero — draw or import a valid polygon');
      if (areaHa < 0.1) {
        trace.warn('Very small parcel (<0.1 ha) — stocking math will be noisy');
      }
    });

    const analysis = await trace.step(
      'site_scan',
      'Identify land cover classes (GEE Dynamic World) inside AOI',
      async () => {
        const a = await analyzeAoiLandCover(geometry, areaHa);
        for (const line of a.decision.reasoning.slice(0, 8)) {
          trace.thought(`[RS] ${line}`);
        }
        return a;
      }
    );

    const fr = analysis.decision.landClassFractions as unknown as Record<string, number>;
    const lat = analysis.features.centroidLat ?? centroid?.lat ?? 0;
    const wetHint =
      (fr.wetland || 0) + (fr.water_open || 0) > 0.25 && Math.abs(lat) < 35;
    const climateZone: ClimateZone =
      intent.climateHint || climateZoneFromLat(lat, wetHint);

    const potential = await trace.step(
      'plantable_land',
      'Compute plantable ha by land class — exclude built, open water; wetland only for mangrove',
      async () => {
        const p = computeReforestationPotential({
          areaHa,
          decision: analysis.decision,
          lat,
          horizonYears: intent.horizonYears ?? 20,
          coveragePct: intent.targetCoveragePct ?? 70,
        });
        for (const c of p.convertibleClasses) {
          trace.observe(`${c.label}: ${c.areaHa.toFixed(2)} ha → plantable ${c.plantableHa.toFixed(2)} ha (${c.notes})`);
        }
        for (const cons of p.constraints) {
          trace.warn(cons);
        }
        return p;
      }
    );

    const exclusionRules = [
      'Built / impervious: 0% plantable — roads, structures, yards not stocked',
      'Open water: 0% plantable for dryland trees',
      'Wetland / flooded vegetation: excluded from dryland plantation; only mangrove programs may use a partial share',
      'Existing dense forest: only ~10% counted as enrichment gaps',
      'Cropland: up to ~75% treated as convertible (land-use change assumption)',
      'Grassland & bare: primary plantable opportunity (near 100% / 95%)',
    ];

    const landClassBreakdown: LandClassPlantability[] = potential.convertibleClasses.map(
      (c) => ({
        key: c.key,
        label: c.label,
        fractionOfAoi: c.fractionOfAoi,
        areaHa: c.areaHa,
        plantableShare: c.convertibleShare,
        plantableHa: c.plantableHa,
        plantable: c.plantableHa > 0.001 && c.convertibleShare > 0,
        notes: c.notes,
        color: CLASS_COLORS[c.key] || CLASS_COLORS.other,
      })
    );

    // If user wants dryland species, strip wetland plantable share for capacity
    // (mangrove path keeps wetland share via potential as-is when wet)
    let plantableHa = potential.plantableHa;
    let plantableFraction = potential.plantableFraction;
    const constraints = [...potential.constraints];

    const wantsMangrove =
      intent.primarySpeciesSlug === 'mangrove' ||
      intent.speciesMix?.some((m) => m.slug === 'mangrove');

    if (!wantsMangrove && (fr.wetland || 0) > 0.05) {
      // Recompute dry plantable only (no wetland share)
      const dryOnly = landClassBreakdown
        .filter((c) => c.key !== 'wetland')
        .reduce((s, c) => s + c.plantableHa, 0);
      // plantable.ts already includes 0.35 of wetland — remove it for dryland default
      const wetClass = landClassBreakdown.find((c) => c.key === 'wetland');
      if (wetClass && wetClass.plantableHa > 0) {
        plantableHa = Math.max(0, plantableHa - wetClass.plantableHa);
        plantableFraction = areaHa > 0 ? plantableHa / areaHa : 0;
        wetClass.plantableHa = 0;
        wetClass.plantableShare = 0;
        wetClass.plantable = false;
        wetClass.notes =
          'Wetland excluded from dryland reforestation stocking (cannot plant plantation trees on wetland)';
        constraints.push(
          `Wetland ~${pct(fr.wetland || 0)} excluded from plantable stocking for dryland species`
        );
        trace.decide('Excluded wetland from dryland plantable capacity', {
          plantableHa,
          wetlandFrac: fr.wetland,
        });
      }
    }

    const nonPlantableHa = Math.max(0, areaHa - plantableHa);

    trace.decide(`Climate zone: ${climateZone}`, { lat, wetHint });
    trace.observe('Plantable capacity after land-class rules', {
      plantableHa,
      plantableFraction,
      nonPlantableHa,
      constraints,
    });

    const coveragePct = intent.targetCoveragePct ?? 70;

    const speciesAnalysis = await trace.step(
      'species_climate_fit',
      'Validate plant types & survival against climate and land cover; rank suggestions',
      async () => {
        const bundle = analyzeSpeciesForSite({
          climateZone,
          plantableHa,
          coveragePct,
          landClassFractions: fr,
          preferredSlug: intent.primarySpeciesSlug,
        });
        for (const cand of bundle.candidates.slice(0, 4)) {
          trace.observe(
            `${cand.name}: score ${cand.score}, climate ${cand.climateFit}, survival ~${cand.survivalPct}%, max trees ${cand.maxTreesOnPlantable}`,
            {
              warnings: cand.warnings,
              landCoverFit: cand.landCoverFit,
            }
          );
        }
        if (bundle.primarySuggestion) {
          trace.decide(
            `Primary species suggestion: ${bundle.primarySuggestion.name} (${bundle.primarySuggestion.score}/100)`,
            { survivalPct: bundle.primarySuggestion.survivalPct }
          );
        }
        if (bundle.alternateSuggestion) {
          trace.thought(
            `Comparison: ${bundle.alternateSuggestion.name} — survival ~${bundle.alternateSuggestion.survivalPct}%, score ${bundle.alternateSuggestion.score}`
          );
        }
        trace.thought(bundle.narrative);
        return bundle;
      }
    );

    const speciesResolved = await trace.step(
      'species_mix',
      'Resolve planting mix (user choice or climate-ranked suggestions)',
      async () => {
        const openQuestions: string[] = [];
        let mix = intent.speciesMix?.length
          ? intent.speciesMix
          : intent.primarySpeciesSlug
            ? mixFromSuggestions(
                speciesAnalysis.candidates.find(
                  (c) => c.slug === intent.primarySpeciesSlug
                ) || null,
                speciesAnalysis.alternateSuggestion,
                intent.primarySpeciesSlug
              )
            : mixFromSuggestions(
                speciesAnalysis.primarySuggestion,
                speciesAnalysis.alternateSuggestion
              );

        // Validate each mix member
        const resolved: ReforestationRequirements['species'] = [];
        let weightSum = 0;
        for (const m of mix) {
          const sp = getSpecies(m.slug);
          if (!sp) {
            openQuestions.push(`Unknown species slug: ${m.slug}`);
            continue;
          }
          const fit = speciesAnalysis.candidates.find((c) => c.slug === m.slug);
          if (fit?.climateFit === 'unsuitable') {
            trace.warn(`${sp.name} unsuitable for ${climateZone}`);
            openQuestions.push(
              `${sp.name} is unsuitable for ${climateZone} — replace with a climate-fit species`
            );
          } else if (fit?.climateFit === 'marginal') {
            openQuestions.push(
              `Confirm ${sp.name} is acceptable despite marginal climate fit (survival ~${fit.survivalPct}%)`
            );
          }
          if (sp.slug === 'mangrove' && (fr.wetland || 0) + (fr.water_open || 0) < 0.15) {
            openQuestions.push('Mangrove requires coastal/wet conditions — verify hydrology');
          }
          if (
            sp.slug !== 'mangrove' &&
            (fr.wetland || 0) > 0.3 &&
            !intent.speciesMix?.length
          ) {
            openQuestions.push(
              'Site is very wet — consider mangrove mix instead of dryland plantation'
            );
          }
          for (const w of fit?.warnings || []) {
            if (!openQuestions.includes(w)) openQuestions.push(w);
          }
          weightSum += Math.max(0, m.weightPct);
          resolved.push({
            slug: sp.slug,
            name: sp.name,
            weightPct: Math.max(0, m.weightPct),
            maxTreesPerHa: sp.maxTreesPerHa,
            recommendedTreesPerHa: sp.recommendedTreesPerHa,
            spacingM: sp.spacingM,
            rateTcPerHaYr: sp.rateTcPerHaYr,
            survivalPct: fit?.survivalPct,
            climateFit: fit?.climateFit,
          });
        }

        if (!resolved.length) {
          const fallback =
            listSpecies(climateZone)[0] ||
            SPECIES_CATALOG[0];
          const fit = speciesAnalysis.candidates.find((c) => c.slug === fallback.slug);
          resolved.push({
            slug: fallback.slug,
            name: fallback.name,
            weightPct: 100,
            maxTreesPerHa: fallback.maxTreesPerHa,
            recommendedTreesPerHa: fallback.recommendedTreesPerHa,
            spacingM: fallback.spacingM,
            rateTcPerHaYr: fallback.rateTcPerHaYr,
            survivalPct: fit?.survivalPct,
            climateFit: fit?.climateFit,
          });
          weightSum = 100;
          openQuestions.push('No valid species provided — defaulted by climate analysis');
        }

        for (const r of resolved) {
          r.weightPct =
            weightSum > 0 ? (r.weightPct / weightSum) * 100 : 100 / resolved.length;
        }
        return { resolved, openQuestions };
      }
    );

    const horizonYears = intent.horizonYears ?? 20;

    const weightedMaxPerHa = speciesResolved.resolved.reduce(
      (s, sp) => s + (sp.weightPct / 100) * sp.maxTreesPerHa,
      0
    );
    const weightedRecPerHa = speciesResolved.resolved.reduce(
      (s, sp) => s + (sp.weightPct / 100) * sp.recommendedTreesPerHa,
      0
    );
    const weightedSurvival = speciesResolved.resolved.reduce(
      (s, sp) => s + (sp.weightPct / 100) * ((sp.survivalPct ?? 75) / 100),
      0
    );

    const maxTreesTotal = Math.floor(plantableHa * weightedMaxPerHa);
    const recommendedTreesAtCoverage = Math.floor(
      plantableHa * (coveragePct / 100) * weightedRecPerHa
    );
    const survivingTreesAtRecommended = Math.floor(
      recommendedTreesAtCoverage * weightedSurvival
    );

    await trace.step('capacity', 'Reconcile tree counts with physical plantable capacity', async () => {
      if (intent.targetTreeCount != null) {
        if (intent.targetTreeCount > maxTreesTotal) {
          trace.warn('Requested trees exceed physical max on plantable land', {
            requested: intent.targetTreeCount,
            maxTreesTotal,
            plantableHa,
          });
          speciesResolved.openQuestions.push(
            `Requested ${intent.targetTreeCount.toLocaleString()} trees exceeds max ~${maxTreesTotal.toLocaleString()} at minimum spacing on ${plantableHa.toFixed(2)} ha plantable (wetland/built/water excluded)`
          );
        } else {
          trace.observe('Tree count within max capacity', {
            requested: intent.targetTreeCount,
            maxTreesTotal,
          });
        }
      }
      trace.decide('Capacity locked', {
        coveragePct,
        maxTreesTotal,
        recommendedTreesAtCoverage,
        survivingTreesAtRecommended,
        plantableHa,
      });
    });

    const assumptions = [
      'Plantable area uses Dynamic World class fractions × convertibility shares — not cadastral boundaries.',
      'Built and open water contribute 0 plantable ha; wetland is excluded for dryland species.',
      'Max trees = plantable ha × species max density (minimum spacing); legal setbacks reduce this further.',
      'Survival rates are climate/site-adjusted screening defaults, not plot measurements.',
      'Carbon rates are literature screening values, not credit-issuance growth models.',
    ];

    const readiness: 'ready' | 'needs_clarification' =
      speciesResolved.openQuestions.length > 3 || plantableFraction < 0.1
        ? 'needs_clarification'
        : 'ready';

    // Refresh species analysis plantableHa in case we adjusted
    const finalSpeciesAnalysis: SpeciesAnalysisBundle = {
      ...speciesAnalysis,
      plantableHa: round4(plantableHa),
    };

    const requirements: ReforestationRequirements = {
      projectName: intent.name,
      description: intent.description,
      aoi: {
        areaHa: round4(areaHa),
        centroid,
        bbox,
        vertices,
      },
      siteSuitability: {
        plantableFraction: round4(plantableFraction),
        plantableHa: round4(plantableHa),
        nonPlantableHa: round4(nonPlantableHa),
        constraints,
        landClassFractions: fr,
        landClassBreakdown,
        primaryCover: analysis.decision.primaryLandType,
        exclusionRules,
      },
      climateZone,
      speciesAnalysis: finalSpeciesAnalysis,
      species: speciesResolved.resolved,
      targets: {
        coveragePct,
        requestedTrees: intent.targetTreeCount,
        horizonYears,
        offsetGoalTco2ePerYear: intent.offsetGoalTco2ePerYear,
      },
      capacity: {
        maxTreesTotal,
        recommendedTreesAtCoverage,
        survivingTreesAtRecommended,
      },
      openQuestions: speciesResolved.openQuestions,
      assumptions,
      readiness,
    };

    const reasoningRun = trace.complete(
      `Requirements ${readiness}: plantable ${plantableHa.toFixed(2)} ha (excl. wetland/built/water as applicable), max ~${maxTreesTotal} trees, climate ${climateZone}, primary ${speciesAnalysis.primarySuggestion?.name || 'n/a'}`
    );

    return { requirements, reasoningRun };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.fail(msg);
    const e = err instanceof Error ? err : new Error(msg);
    (e as Error & { reasoningRun?: ReasoningRun }).reasoningRun = trace.snapshot();
    throw e;
  }
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
