import { C_TO_CO2E } from '../../models/Calculation';
import { AgentTrace, type ReasoningRun, type TraceListener } from '../agentTrace';
import { getSpecies } from './speciesCatalog';
import {
  projectCarbonGrowth,
  type GrowthProjectionResult,
  type YearProjection,
} from './growthProjection';
import type { ReforestationRequirements } from './requirementsAgent';

export interface PlantingActionPlan {
  summary: string;
  planting: {
    plantableHa: number;
    coveragePct: number;
    plantedHa: number;
    totalTrees: number;
    maxTrees: number;
    utilizationOfMaxPct: number;
    /** Trees expected after establishment survival */
    expectedSurvivingTrees: number;
    weightedSurvivalPct: number;
    bySpecies: Array<{
      slug: string;
      name: string;
      weightPct: number;
      trees: number;
      expectedSurviving: number;
      survivalPct: number;
      climateFit?: string;
      areaHa: number;
      spacingM: number;
      maxTreesOnShare: number;
    }>;
  };
  carbon: {
    /** Mature-rate annual (reference, no growth curve) */
    annualSequestrationTc: number;
    annualSequestrationTco2e: number;
    annualLowTco2e: number;
    annualHighTco2e: number;
    horizonYears: number;
    /** End-of-horizon cumulative from growth×survival model */
    cumulativeTco2e: number;
    cumulativeTco2eLow?: number;
    cumulativeTco2eHigh?: number;
    /** Mean annual over horizon (growth model) */
    meanAnnualTco2e?: number;
    /** Survival-adjusted mature annual (legacy scalar) */
    survivalAdjustedAnnualTco2e?: number;
    offsetGoalTco2ePerYear?: number;
    yearsToMeetOffsetGoal?: number | null;
    goalMet: boolean | null;
    /** Full year-by-year projection */
    timeline?: GrowthProjectionResult;
    yearly?: YearProjection[];
  };
  workplan: Array<{
    phase: number;
    title: string;
    timing: string;
    actions: string[];
  }>;
  risks: string[];
  nextSteps: string[];
  method: string;
}

export interface ActionAgentResult {
  plan: PlantingActionPlan;
  reasoningRun: ReasoningRun;
}

/**
 * Agent 2 — Converts validated requirements into an actionable planting plan.
 */
export async function runActionAgent(input: {
  organizationId: string;
  requirements: ReforestationRequirements;
  projectId?: string;
  /** Optional override after requirements (analyst) */
  coveragePctOverride?: number;
  treeCountOverride?: number;
  onEntry?: TraceListener;
}): Promise<ActionAgentResult> {
  const { organizationId, requirements, projectId, onEntry } = input;
  const trace = new AgentTrace({
    agent: 'reforestation-planting-plan',
    goal: `Build planting plan & carbon projection for "${requirements.projectName}"`,
    organizationId,
    reportId: projectId,
    onEntry,
  });

  try {
    await trace.step('read_requirements', 'Ingest requirements package', async () => {
      trace.observe('Requirements snapshot', {
        readiness: requirements.readiness,
        plantableHa: requirements.siteSuitability.plantableHa,
        maxTrees: requirements.capacity.maxTreesTotal,
        species: requirements.species.map((s) => s.slug),
        openQuestions: requirements.openQuestions.length,
      });
      if (requirements.readiness === 'needs_clarification') {
        trace.warn('Requirements marked needs_clarification — plan will still be produced with caveats');
      }
    });

    const coveragePct = clamp(
      input.coveragePctOverride ?? requirements.targets.coveragePct,
      1,
      100
    );
    const plantableHa = requirements.siteSuitability.plantableHa;
    const plantedHa = plantableHa * (coveragePct / 100);
    const maxTrees = requirements.capacity.maxTreesTotal;

    const planting = await trace.step(
      'stocking',
      'Allocate trees by species mix within max density',
      async () => {
        let totalTrees: number;
        if (input.treeCountOverride != null) {
          totalTrees = Math.min(maxTrees, Math.max(0, Math.floor(input.treeCountOverride)));
          if (input.treeCountOverride > maxTrees) {
            trace.warn('Tree override capped at max capacity', {
              requested: input.treeCountOverride,
              maxTrees,
            });
          }
        } else if (requirements.targets.requestedTrees != null) {
          totalTrees = Math.min(
            maxTrees,
            Math.max(0, Math.floor(requirements.targets.requestedTrees))
          );
          if (requirements.targets.requestedTrees > maxTrees) {
            trace.decide('Requested trees > max — using max plantable stocking', {
              requested: requirements.targets.requestedTrees,
              maxTrees,
            });
          }
        } else {
          totalTrees = Math.min(
            maxTrees,
            requirements.capacity.recommendedTreesAtCoverage
          );
          // Recompute recommended at possibly overridden coverage
          const weightedRec = requirements.species.reduce(
            (s, sp) => s + (sp.weightPct / 100) * sp.recommendedTreesPerHa,
            0
          );
          totalTrees = Math.min(maxTrees, Math.floor(plantedHa * weightedRec));
          trace.decide('Derived tree count from coverage × recommended density', {
            coveragePct,
            plantedHa,
            totalTrees,
          });
        }

        const bySpecies = requirements.species.map((sp) => {
          const trees = Math.floor(totalTrees * (sp.weightPct / 100));
          const areaHa = plantedHa * (sp.weightPct / 100);
          const maxTreesOnShare = Math.floor(areaHa * sp.maxTreesPerHa);
          const survivalPct = sp.survivalPct ?? 75;
          const capped = Math.min(trees, maxTreesOnShare || trees);
          return {
            slug: sp.slug,
            name: sp.name,
            weightPct: sp.weightPct,
            trees: capped,
            expectedSurviving: Math.floor(capped * (survivalPct / 100)),
            survivalPct,
            climateFit: sp.climateFit,
            areaHa: round4(areaHa),
            spacingM: sp.spacingM,
            maxTreesOnShare,
          };
        });

        // Fix rounding residue on largest share
        const sumTrees = bySpecies.reduce((s, x) => s + x.trees, 0);
        if (sumTrees < totalTrees && bySpecies.length) {
          const add = totalTrees - sumTrees;
          bySpecies[0].trees += add;
          bySpecies[0].expectedSurviving = Math.floor(
            bySpecies[0].trees * (bySpecies[0].survivalPct / 100)
          );
        }

        const finalTotal = bySpecies.reduce((s, x) => s + x.trees, 0);
        const expectedSurvivingTrees = bySpecies.reduce(
          (s, x) => s + x.expectedSurviving,
          0
        );
        const weightedSurvivalPct =
          finalTotal > 0
            ? round4((expectedSurvivingTrees / finalTotal) * 100)
            : 0;
        const utilizationOfMaxPct =
          maxTrees > 0 ? round4((finalTotal / maxTrees) * 100) : 0;

        trace.observe('Stocking plan', {
          totalTrees: finalTotal,
          maxTrees,
          expectedSurvivingTrees,
          weightedSurvivalPct,
          utilizationOfMaxPct,
          bySpecies: bySpecies.map((b) => ({
            slug: b.slug,
            trees: b.trees,
            surviving: b.expectedSurviving,
            climateFit: b.climateFit,
          })),
        });

        return {
          plantableHa: round4(plantableHa),
          coveragePct,
          plantedHa: round4(plantedHa),
          totalTrees: finalTotal,
          maxTrees,
          utilizationOfMaxPct,
          expectedSurvivingTrees,
          weightedSurvivalPct,
          bySpecies,
        };
      }
    );

    const carbon = await trace.step(
      'carbon_projection',
      'Project yearly carbon from species growth curves × survival × area rates',
      async () => {
        let annualTc = 0;
        let annualLow = 0;
        let annualHigh = 0;
        for (const row of planting.bySpecies) {
          const cat = getSpecies(row.slug);
          const rate = cat?.rateTcPerHaYr ?? 1;
          const low = cat?.rateLow ?? rate * 0.4;
          const high = cat?.rateHigh ?? rate * 2;
          annualTc += row.areaHa * rate;
          annualLow += row.areaHa * low;
          annualHigh += row.areaHa * high;
        }
        const horizonYears = requirements.targets.horizonYears;
        const annualTco2e = annualTc * C_TO_CO2E;
        const survivalFactor = planting.weightedSurvivalPct / 100;
        const survivalAdjustedAnnualTco2e = annualTco2e * survivalFactor;

        const timeline = projectCarbonGrowth({
          horizonYears,
          species: planting.bySpecies.map((row) => ({
            slug: row.slug,
            name: row.name,
            areaHa: row.areaHa,
            treesPlanted: row.trees,
            survivalPct: row.survivalPct,
          })),
        });

        // Sample years for agent log
        const y5 = timeline.series.find((s) => s.year === Math.min(5, horizonYears));
        const yEnd = timeline.series[timeline.series.length - 1];
        trace.thought(
          `Growth model ramps sequestration over species establishment years; early mortality applies climate-adjusted survival (~${planting.weightedSurvivalPct}%). Not a linear flat rate.`
        );
        trace.observe('Timeline checkpoints', {
          year5AnnualTco2e: y5?.annualTco2e,
          year5CumulativeTco2e: y5?.cumulativeTco2e,
          endYear: yEnd?.year,
          endCumulativeTco2e: yEnd?.cumulativeTco2e,
          meanAnnualTco2e: timeline.meanAnnualTco2e,
          matureAnnualTco2e: timeline.matureAnnualTco2e,
        });

        const goal = requirements.targets.offsetGoalTco2ePerYear;
        let yearsToMeetOffsetGoal: number | null = null;
        let goalMet: boolean | null = null;
        if (goal != null && goal > 0) {
          // First year where annual capture meets goal (mature-ish), else cumulative mean
          const hit = timeline.series.find((s) => s.year > 0 && s.annualTco2e >= goal);
          yearsToMeetOffsetGoal = hit?.year ?? null;
          goalMet = timeline.meanAnnualTco2e >= goal;
          if (!goalMet) {
            trace.warn('Mean annual sequestration below offset goal', {
              meanAnnualTco2e: timeline.meanAnnualTco2e,
              goal,
              yearsToMeetOffsetGoal,
            });
          } else {
            trace.observe('Offset goal met on mean-annual basis', {
              meanAnnualTco2e: timeline.meanAnnualTco2e,
              goal,
            });
          }
        }

        return {
          annualSequestrationTc: round4(annualTc),
          annualSequestrationTco2e: round4(annualTco2e),
          annualLowTco2e: round4(annualLow * C_TO_CO2E),
          annualHighTco2e: round4(annualHigh * C_TO_CO2E),
          horizonYears,
          cumulativeTco2e: timeline.totalCumulativeTco2e,
          cumulativeTco2eLow: timeline.totalCumulativeTco2eLow,
          cumulativeTco2eHigh: timeline.totalCumulativeTco2eHigh,
          meanAnnualTco2e: timeline.meanAnnualTco2e,
          survivalAdjustedAnnualTco2e: round4(survivalAdjustedAnnualTco2e),
          offsetGoalTco2ePerYear: goal,
          yearsToMeetOffsetGoal,
          goalMet,
          timeline,
          yearly: timeline.series,
        };
      }
    );

    const workplan = await trace.step(
      'workplan',
      'Build phased actionable workplan',
      async () => {
        const phases = [
          {
            phase: 1,
            title: 'Legal & site readiness',
            timing: 'Month 0–2',
            actions: [
              'Confirm land title, access rights, and planting permits',
              'Stake plantable boundary excluding built/water setbacks',
              ...requirements.siteSuitability.constraints.map((c) => `Address constraint: ${c}`),
            ],
          },
          {
            phase: 2,
            title: 'Procurement & nursery',
            timing: 'Month 1–3',
            actions: planting.bySpecies.map(
              (s) =>
                `Source ~${s.trees.toLocaleString()} seedlings of ${s.name} (spacing ~${s.spacingM} m)`
            ),
          },
          {
            phase: 3,
            title: 'Site preparation & planting',
            timing: 'Month 3–6 (season-dependent)',
            actions: [
              `Prepare ${planting.plantedHa.toFixed(2)} ha (${planting.coveragePct}% of plantable)`,
              'Plant to layout; GPS-tag sample plots for MRV',
              'Install basic protection (browsing, firebreaks) as needed',
            ],
          },
          {
            phase: 4,
            title: 'Establishment care',
            timing: 'Years 1–3',
            actions: [
              'Survival counts at 6/12/24 months; beat-up mortality',
              'Weed control and watering protocol if dry season risk',
              'Update stocking vs plan; re-forecast carbon if survival <80%',
            ],
          },
          {
            phase: 5,
            title: 'MRV & permanence',
            timing: `Years 1–${carbon.horizonYears}`,
            actions: [
              'Annual remote-sensing canopy check + ground plots',
              'Document additionality, leakage, and permanence risks for credit pathways',
              'Report realized vs planned t CO₂e with uncertainty',
            ],
          },
        ];
        trace.observe('Workplan phases', { count: phases.length });
        return phases;
      }
    );

    const risks = [
      'Drought, fire, pests, or grazing can erase early gains',
      'Max tree counts ignore legal buffers, roads, and rocky microsites',
      'Linear multi-year carbon projection overstates smooth growth',
      'Monocultures (e.g. eucalyptus) carry ecological and market concentration risk',
      ...requirements.assumptions,
    ];

    const nextSteps = [
      'Approve species mix and final tree counts with landowner',
      'Commission soil / drainage check if mangrove or waterlogged areas',
      'Lock planting season window with nursery lead times',
      'If pursuing credits, align early with Verra/Gold Standard methodologies',
    ];
    if (requirements.openQuestions.length) {
      nextSteps.unshift(
        ...requirements.openQuestions.map((q) => `Resolve: ${q}`)
      );
    }

    const plan: PlantingActionPlan = {
      summary: `Plant ~${planting.totalTrees.toLocaleString()} trees on ${planting.plantedHa.toFixed(2)} ha (${planting.coveragePct}% of ${planting.plantableHa.toFixed(2)} ha plantable; max ${planting.maxTrees.toLocaleString()}). Expected establishment survival ~${planting.expectedSurvivingTrees.toLocaleString()} (${planting.weightedSurvivalPct}%). Growth-model mean ~${carbon.meanAnnualTco2e?.toFixed(1) ?? '—'} t CO₂e/yr; ${carbon.horizonYears}-yr cumulative ~${carbon.cumulativeTco2e.toFixed(0)} t CO₂e (range ${carbon.cumulativeTco2eLow?.toFixed(0) ?? '—'}–${carbon.cumulativeTco2eHigh?.toFixed(0) ?? '—'}). Climate: ${requirements.climateZone}.`,
      planting,
      carbon,
      workplan,
      risks,
      nextSteps,
      method: 'reforestation_action_v3_growth_survival_timeline',
    };

    const reasoningRun = trace.complete(plan.summary);
    return { plan, reasoningRun };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.fail(msg);
    const e = err instanceof Error ? err : new Error(msg);
    (e as Error & { reasoningRun?: ReasoningRun }).reasoningRun = trace.snapshot();
    throw e;
  }
}

function clamp(n: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, n));
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
