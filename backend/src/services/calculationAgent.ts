import type { IRegion } from '../models/Region';
import type { ICalculationResult } from '../models/Calculation';
import { polygonAreaHa } from '../utils/geo';
import { analyzeAoiLandCover, type AoiLandCoverAnalysis } from './gee';
import { getLandTypeProvider, requireLandTypeProvider } from './landTypes/registry';
import { estimateMosaic } from './landTypes/mosaicEstimate';
import { AgentTrace, type ReasoningRun, type TraceListener } from './agentTrace';
import { C_TO_CO2E } from '../models/Calculation';
import { computeReforestationPotential } from './plantable';

export interface CalculationAgentResult {
  result: ICalculationResult;
  detectedLandType: string;
  previousLandType: string;
  landTypeUpdated: boolean;
  analysis: AoiLandCoverAnalysis;
  reasoningRun: ReasoningRun;
}

/**
 * Calculation agent: identify land cover from live RS first, then apply
 * appropriate carbon pathways. Never assumes wetland.
 */
export async function runCalculationAgent(input: {
  region: IRegion;
  organizationId: string;
  projectionYears: number;
  includeMethaneNote: boolean;
  regionalOverrides?: Record<string, number>;
  calculationId?: string;
  onEntry?: TraceListener;
}): Promise<CalculationAgentResult> {
  const { region, organizationId, projectionYears, includeMethaneNote, regionalOverrides, onEntry } =
    input;

  const trace = new AgentTrace({
    agent: 'carbon-calculation-agent',
    goal: `Identify land cover for "${region.name}" via live remote sensing and estimate sequestration without assuming wetland`,
    organizationId,
    regionId: region._id.toString(),
    calculationId: input.calculationId,
    onEntry,
  });

  try {
    const areaHa =
      region.areaHa && region.areaHa > 0
        ? region.areaHa
        : polygonAreaHa(region.geometry);

    await trace.step('context', 'Load AOI geometry and prior labels', async () => {
      trace.thought(
        'I must not trust the stored landType label as ground truth. Live classification first; label is only a prior hint.'
      );
      trace.observe('AOI context', {
        name: region.name,
        storedLandType: region.landType,
        areaHa: round4(areaHa),
        source: region.source,
        hasGeometry: Boolean(region.geometry?.type),
      });
      if (region.landType && region.landType !== 'auto' && region.landType !== 'detect') {
        trace.thought(
          `Stored label is "${region.landType}" — will compare against RS detection and prefer RS for accounting.`
        );
      }
      if (areaHa < 0.5) {
        trace.warn('Very small AOI (<0.5 ha) — 10 m RS mixed-pixel error will be large');
      }
      if (areaHa > 50000) {
        trace.warn('Very large AOI — class averages may hide internal heterogeneity');
      }
    });

    // ── Live identification ─────────────────────────────────────
    const analysis = await trace.step(
      'identify_land_cover',
      'Query Google Earth Engine Dynamic World + Sentinel-2 for AOI land cover',
      async () => {
        trace.action('Calling analyzeAoiLandCover (live GEE)');
        const a = await analyzeAoiLandCover(region.geometry, areaHa);
        if (a.mode !== 'live') {
          throw new Error('Expected live GEE land-cover result');
        }
        trace.observe('GEE land-cover raw decision', {
          primary: a.decision.primaryLandType,
          confidence: a.decision.primaryConfidence,
          isMosaic: a.decision.isMosaic,
          fractions: a.decision.landClassFractions,
          ndvi: a.features.meanNdvi,
          ndwi: a.features.meanNdwi,
        });
        for (const line of a.decision.reasoning) {
          trace.thought(line);
        }
        return a;
      }
    );

    const decision = analysis.decision;

    // ── Decide carbon pathway ───────────────────────────────────
    const pathway = await trace.step(
      'select_pathway',
      'Select carbon accounting pathway from detected cover',
      async () => {
        let path: 'single' | 'mosaic' | 'non_sequestering' = 'single';
        let slug = decision.primaryLandType;

        if (decision.primaryLandType === 'non_sequestering') {
          path = 'non_sequestering';
          trace.decide(
            'Non-sequestering surface dominates — carbon estimate will be ~0 with explicit zero classes'
          );
        } else if (
          decision.isMosaic ||
          decision.primaryLandType === 'mosaic' ||
          countSignificantClasses(decision.landClassFractions) >= 3
        ) {
          path = 'mosaic';
          slug = 'mosaic';
          trace.decide(
            'Mosaic pathway — multiple land classes each get literature rates × area share',
            { classes: decision.landClassFractions }
          );
        } else if (getLandTypeProvider(decision.primaryLandType)) {
          path = 'single';
          slug = decision.primaryLandType;
          // If primary is forest but wetland share material, force mosaic
          if (
            slug === 'forest' &&
            decision.landClassFractions.wetland >= 0.2
          ) {
            path = 'mosaic';
            slug = 'mosaic';
            trace.decide(
              'Upgrading forest→mosaic because wetland fraction ≥20% (wet woodland mix)'
            );
          } else if (
            slug === 'wetland' &&
            decision.landClassFractions.forest >= 0.25
          ) {
            path = 'mosaic';
            slug = 'mosaic';
            trace.decide(
              'Upgrading wetland→mosaic because forest fraction ≥25%'
            );
          } else {
            trace.decide(`Single-class pathway: ${slug}`, {
              confidence: decision.primaryConfidence,
            });
          }
        } else {
          path = 'mosaic';
          slug = 'mosaic';
          trace.warn(
            `Primary type "${decision.primaryLandType}" has no dedicated provider — using mosaic allocator`
          );
        }

        // Compare to stored label
        const stored = region.landType || 'auto';
        if (
          stored !== 'auto' &&
          stored !== 'detect' &&
          stored !== slug &&
          !(path === 'mosaic' && stored === decision.primaryLandType)
        ) {
          trace.warn('Stored landType disagrees with RS detection — RS wins for this calculation', {
            stored,
            detected: slug,
            primary: decision.primaryLandType,
          });
        }

        return { path, slug };
      }
    );

    // ── Estimate ────────────────────────────────────────────────
    const result = await trace.step(
      'estimate_carbon',
      'Apply literature rates to RS-derived extents',
      async () => {
        const rsSummary: Record<string, unknown> = {
          mode: analysis.mode,
          wetlandFraction: analysis.wetlandFraction,
          features: analysis.features,
          notes: analysis.notes,
          landCoverDecision: {
            primaryLandType: decision.primaryLandType,
            primaryConfidence: decision.primaryConfidence,
            isMosaic: decision.isMosaic,
            landClassFractions: decision.landClassFractions,
            secondary: decision.secondary,
            reasoning: decision.reasoning,
          },
          centroidLat: analysis.features.centroidLat,
          pathway: pathway.path,
          pathwaySlug: pathway.slug,
        };

        let est: ICalculationResult;

        if (pathway.path === 'non_sequestering') {
          est = zeroResult(areaHa, projectionYears, rsSummary, analysis.notes);
          trace.observe('Zero sequestration result for non-sequestering cover');
        } else if (pathway.path === 'mosaic') {
          est = estimateMosaic({
            geometry: region.geometry,
            areaHa,
            projectionYears,
            includeMethaneNote,
            decision,
            wetlandSubtypeFractions: analysis.wetlandSubtypeFractions,
            forestSubtypeFractions: analysis.forestSubtypeFractions,
            grasslandSubtypeFractions: analysis.grasslandSubtypeFractions,
            croplandSubtypeFractions: analysis.croplandSubtypeFractions,
            remoteSensingSummary: rsSummary,
            regionalOverrides,
          });
          trace.observe('Mosaic estimate complete', {
            annualTco2e: est.annualSequestrationTco2e,
            breakdownRows: est.breakdown.length,
            method: est.method,
          });
        } else {
          const provider = requireLandTypeProvider(pathway.slug);
          const classFrac =
            decision.landClassFractions[
              pathway.slug as keyof typeof decision.landClassFractions
            ] ?? decision.primaryConfidence;
          // Use class fraction of AOI as effective vegetated extent for that pathway
          const effectiveArea = areaHa * Math.max(classFrac, 0.05);
          trace.thought(
            `Effective area for ${pathway.slug} = AOI × class_fraction = ${areaHa.toFixed(2)} × ${classFrac.toFixed(3)} = ${effectiveArea.toFixed(2)} ha`
          );
          est = provider.estimate({
            geometry: region.geometry,
            areaHa: effectiveArea,
            projectionYears,
            includeMethaneNote,
            subtypeFractions:
              pathway.slug === 'wetland'
                ? analysis.wetlandSubtypeFractions
                : pathway.slug === 'forest'
                  ? analysis.forestSubtypeFractions
                  : pathway.slug === 'grassland'
                    ? analysis.grasslandSubtypeFractions
                    : pathway.slug === 'cropland'
                      ? analysis.croplandSubtypeFractions
                      : undefined,
            remoteSensingSummary: rsSummary,
            regionalOverrides,
          });
          est.totalAreaHa = round4(areaHa);
          // Add residual non-class area as zero rows for transparency
          const residual = areaHa - effectiveArea;
          if (residual > areaHa * 0.05) {
            est.breakdown.push({
              subtype: 'other_residual',
              label: 'Other / non-primary cover (no rate applied)',
              areaHa: round4(residual),
              rateTcPerHaYr: 0,
              rateLow: 0,
              rateHigh: 0,
              annualSequestrationTc: 0,
              annualSequestrationTcLow: 0,
              annualSequestrationTcHigh: 0,
              annualSequestrationTco2e: 0,
              notes: 'Residual AOI outside primary class fraction',
            });
          }
          trace.observe('Single-class estimate complete', {
            provider: pathway.slug,
            annualTco2e: est.annualSequestrationTco2e,
            effectiveAreaHa: effectiveArea,
          });
        }

        // Sanity checks
        if (
          est.annualSequestrationTco2eHigh < est.annualSequestrationTco2eLow
        ) {
          trace.error('Uncertainty bounds inverted — aborting');
          throw new Error('Invalid uncertainty bounds in estimate');
        }
        const intensity = est.annualSequestrationTc / Math.max(areaHa, 1e-6);
        if (intensity > 15) {
          trace.warn('Implausibly high t C/ha/yr intensity for screening model', {
            intensity: round4(intensity),
          });
        }
        trace.thought(
          `Implied mean intensity ≈ ${intensity.toFixed(3)} t C/ha/yr over full AOI (${(intensity * C_TO_CO2E).toFixed(3)} t CO₂e/ha/yr).`
        );

        // Section A = current land carbon; Section B = conversion / plantable potential
        est.sectionALabel =
          'Section A — Current land-cover carbon sequestration (as identified)';
        est.sectionBLabel =
          'Section B — Reforestation potential (convertible land covers → forest)';

        const reforestationPotential = computeReforestationPotential({
          areaHa,
          decision,
          lat: analysis.features.centroidLat,
          horizonYears: projectionYears,
          coveragePct: 80,
        });
        est.reforestationPotential = reforestationPotential as unknown as Record<
          string,
          unknown
        >;
        est.caveats = [
          ...est.caveats,
          'Section A and Section B are separate: A = status quo cover; B = additional carbon if plantable land is converted to forest.',
        ];
        trace.observe('Section B reforestation potential', {
          plantableHa: reforestationPotential.plantableHa,
          plantableFraction: reforestationPotential.plantableFraction,
          maxTrees: reforestationPotential.conversionScenario?.maxTrees,
          scenarioTco2e:
            reforestationPotential.conversionScenario?.annualSequestrationTco2e,
        });
        for (const c of reforestationPotential.constraints) {
          trace.thought(`[plantable] ${c}`);
        }

        return est;
      }
    );

    const detectedLandType =
      pathway.slug === 'mosaic'
        ? 'mosaic'
        : pathway.slug === 'non_sequestering'
          ? 'non_sequestering'
          : decision.primaryLandType;

    const previousLandType = region.landType || 'auto';
    const landTypeUpdated =
      previousLandType !== detectedLandType &&
      previousLandType !== 'auto' &&
      previousLandType !== 'detect'
        ? true
        : previousLandType === 'auto' ||
          previousLandType === 'detect' ||
          previousLandType !== detectedLandType;

    await trace.step('finalize', 'Finalize detection label and audit summary', async () => {
      trace.result('Calculation pathway finalized', {
        detectedLandType,
        previousLandType,
        annualTco2e: result.annualSequestrationTco2e,
        method: result.method,
      });
      if (landTypeUpdated) {
        trace.decide(
          `Region landType should update ${previousLandType} → ${detectedLandType} based on RS`
        );
      }
    });

    const reasoningRun = trace.complete(
      `Detected ${detectedLandType} (primary=${decision.primaryLandType}, conf=${(decision.primaryConfidence * 100).toFixed(0)}%); ${result.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr mid`
    );

    return {
      result,
      detectedLandType,
      previousLandType,
      landTypeUpdated,
      analysis,
      reasoningRun,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.fail(`Calculation agent failed: ${msg}`);
    const e = err instanceof Error ? err : new Error(msg);
    (e as Error & { reasoningRun?: ReasoningRun }).reasoningRun = trace.snapshot();
    throw e;
  }
}

function countSignificantClasses(f: Record<string, number>): number {
  return Object.entries(f).filter(
    ([k, v]) =>
      v >= 0.12 &&
      ['wetland', 'forest', 'grassland', 'cropland'].includes(k)
  ).length;
}

function zeroResult(
  areaHa: number,
  projectionYears: number,
  rs: Record<string, unknown>,
  notes: string[]
): ICalculationResult {
  const years = Math.max(1, projectionYears || 20);
  return {
    totalAreaHa: round4(areaHa),
    annualSequestrationTc: 0,
    annualSequestrationTcLow: 0,
    annualSequestrationTcHigh: 0,
    annualSequestrationTco2e: 0,
    annualSequestrationTco2eLow: 0,
    annualSequestrationTco2eHigh: 0,
    projectionYears: years,
    projectedTotalTc: 0,
    projectedTotalTco2e: 0,
    breakdown: [
      {
        subtype: 'non_sequestering',
        label: 'Built / bare / open water dominated',
        areaHa: round4(areaHa),
        rateTcPerHaYr: 0,
        rateLow: 0,
        rateHigh: 0,
        annualSequestrationTc: 0,
        annualSequestrationTcLow: 0,
        annualSequestrationTcHigh: 0,
        annualSequestrationTco2e: 0,
        notes: 'No sequestration rate applied',
      },
    ],
    uncertaintyFraction: 0.5,
    method: 'rs_identified_non_sequestering',
    caveats: [
      'AOI classified as predominantly non-sequestering cover (built, bare, or open water).',
      ...notes,
    ],
    remoteSensingSummary: rs,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
