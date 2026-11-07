import type { IReforestationProject } from '../../models/ReforestationProject';
import type { IOrganization } from '../../models/Organization';
import type { ReforestationRequirements } from './requirementsAgent';
import type { PlantingActionPlan } from './actionAgent';
import { AgentTrace, type ReasoningRun, type TraceListener } from '../agentTrace';
import { fetchAoiImagery } from '../reportImagery';
import {
  composeReportSummary,
  composeReportTitle,
  resolveAreaIdentity,
  type AreaIdentity,
} from '../areaIdentity';
import { geometryBbox, polygonCentroid } from '../../utils/geo';
import { C_TO_CO2E } from '../../models/Calculation';

export { buildReforestationPdf } from './reforestationPdf';

export interface ReforestationReportPackage {
  generatedAt: string;
  documentControl: {
    reportType: string;
    screeningLevel: boolean;
    intendedUse: string;
    notFor: string[];
  };
  organization: { name: string; licenseTier?: string };
  site: {
    name: string;
    description?: string;
    areaHa: number;
    climateZone: string;
    primaryCover: string;
    centroid: { lat: number; lng: number } | null;
    bbox: { west: number; south: number; east: number; north: number } | null;
    vertices: Array<{ order: number; lat: number; lng: number }>;
    locationLabel?: string;
    locationSubtitle?: string;
    locationConfidence?: 'high' | 'medium' | 'low';
    locationSource?: string;
  };
  imagery: {
    overviewMapUrl?: string;
    satelliteThumbUrl?: string;
    satelliteThumbBase64?: string;
    classifiedMapBase64?: string;
    classifiedMapUrl?: string;
    landCoverLegend: Array<{
      value: number;
      key: string;
      label: string;
      color: string;
      carbonClass: string;
    }>;
    notes: string[];
  };
  plantableLand: {
    plantableHa: number;
    plantableFraction: number;
    nonPlantableHa: number;
    exclusionRules: string[];
    constraints: string[];
    classes: Array<{
      key: string;
      label: string;
      areaHa: number;
      fractionOfAoi: number;
      plantableHa: number;
      plantableShare: number;
      plantable: boolean;
      notes: string;
      color: string;
    }>;
  };
  speciesAnalysis: {
    narrative: string;
    siteClimate: string;
    candidates: Array<Record<string, unknown>>;
    primary: Record<string, unknown> | null;
    alternate: Record<string, unknown> | null;
  };
  planting: PlantingActionPlan['planting'];
  carbon: PlantingActionPlan['carbon'] & {
    conversionFactorCtoCo2e: number;
    bySpecies: Array<{
      name: string;
      areaHa: number;
      annualTc: number;
      annualTco2e: number;
      survivalPct: number;
    }>;
  };
  computation: {
    overview: string;
    steps: Array<{
      step: number;
      title: string;
      formula: string;
      inputs: Record<string, string | number>;
      result: string;
      notes?: string;
    }>;
  };
  charts: {
    landClassPie: {
      type: 'pie';
      title: string;
      unit?: string;
      slices: Array<{ label: string; value: number; color: string }>;
    };
    plantableBars: {
      type: 'bar';
      title: string;
      unit?: string;
      xAxis?: { label: string; unit?: string; min?: number; max?: number };
      yAxis?: { label: string; unit?: string; min?: number; max?: number };
      bars: Array<{ label: string; value: number; color: string }>;
    };
    speciesScores: {
      type: 'bar';
      title: string;
      unit?: string;
      xAxis?: { label: string; unit?: string; min?: number; max?: number };
      yAxis?: { label: string; unit?: string; min?: number; max?: number };
      bars: Array<{ label: string; value: number; color: string }>;
    };
    /** Yearly sequestration (t CO₂e/yr) from growth × survival model */
    annualProjection: {
      type: 'line';
      title: string;
      unit?: string;
      xAxis?: { label: string; unit?: string; min?: number; max?: number };
      yAxis?: { label: string; unit?: string; min?: number; max?: number };
      series: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
    };
    /** Cumulative t CO₂e over horizon */
    cumulativeProjection: {
      type: 'line';
      title: string;
      unit?: string;
      xAxis?: { label: string; unit?: string; min?: number; max?: number };
      yAxis?: { label: string; unit?: string; min?: number; max?: number };
      series: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
    };
  };
  workplan: PlantingActionPlan['workplan'];
  risks: string[];
  nextSteps: string[];
  caveats: string[];
  clientChecklist: string[];
}

export interface ReforestationReportContent {
  title: string;
  summary: string;
  bodyMarkdown: string;
  package: ReforestationReportPackage;
  reasoningRun: ReasoningRun;
}

/**
 * Build a client-grade reforestation report (mirrors ground carbon report depth).
 */
export async function generateReforestationReport(input: {
  org: IOrganization;
  project: IReforestationProject;
  onEntry?: TraceListener;
}): Promise<ReforestationReportContent> {
  const { org, project, onEntry } = input;
  const trace = new AgentTrace({
    agent: 'reforestation-report',
    goal: `Generate detailed reforestation report for "${project.name}"`,
    organizationId: org._id.toString(),
    reportId: project._id.toString(),
    onEntry,
  });

  try {
    const req = project.requirements as unknown as ReforestationRequirements | undefined;
    const plan = project.actionPlan as unknown as PlantingActionPlan | undefined;
    if (!req || !plan) {
      throw new Error('Project must have site analysis and planting plan before reporting');
    }

    await trace.step('assemble_inputs', 'Load site analysis, species fit, and planting plan', async () => {
      trace.observe('Inputs', {
        plantableHa: req.siteSuitability.plantableHa,
        climate: req.climateZone,
        maxTrees: req.capacity.maxTreesTotal,
        totalTrees: plan.planting.totalTrees,
        speciesCandidates: req.speciesAnalysis?.candidates?.length ?? 0,
        annualTco2e: plan.carbon.annualSequestrationTco2e,
      });
    });

    const centroid =
      req.aoi.centroid ||
      (() => {
        const c = polygonCentroid(project.geometry);
        return c ? { lng: c[0], lat: c[1] } : null;
      })();
    const bbox = req.aoi.bbox || geometryBbox(project.geometry);
    const vertices = req.aoi.vertices?.length
      ? req.aoi.vertices
      : [];

    const imagery = await trace.step(
      'imagery',
      'Fetch classified land-cover map and satellite context',
      async () => {
        try {
          return await fetchAoiImagery({
            geometry: project.geometry as import('../../models/Region').IRegionGeometry,
            centroid,
            bbox,
            regionName: project.name,
          });
        } catch (err) {
          trace.warn('Imagery fetch partial failure', {
            error: err instanceof Error ? err.message : String(err),
          });
          return {
            notes: ['Imagery unavailable for this run'],
            landCoverLegend: [],
          };
        }
      }
    );

    const areaIdentity = await trace.step(
      'area_identity',
      'Resolve approximate place name for report subtitle',
      async () => {
        const id = await resolveAreaIdentity({
          name: project.name,
          lat: centroid?.lat,
          lng: centroid?.lng,
          areaHa: req.aoi.areaHa,
          landType: req.siteSuitability.primaryCover,
          coverHint: req.siteSuitability.primaryCover,
          climateZone: String(req.climateZone),
        });
        trace.observe('Area identity', {
          shortLabel: id.shortLabel,
          source: id.source,
          confidence: id.confidence,
        });
        return id;
      }
    );

    const pkg = await trace.step('package', 'Build structured client report package', async () => {
      return buildPackage({
        org,
        project,
        req,
        plan,
        imagery,
        centroid,
        bbox,
        vertices,
        areaIdentity,
      });
    });

    const title = composeReportTitle('reforestation', project.name, areaIdentity);
    const summary = composeReportSummary(areaIdentity, plan.summary || '');
    const bodyMarkdown = buildMarkdown(org.name, project, req, plan, pkg);

    await trace.step('verify', 'Verify package completeness', async () => {
      trace.decide('Report package ready', {
        landClasses: pkg.plantableLand.classes.length,
        speciesCandidates: pkg.speciesAnalysis.candidates.length,
        computationSteps: pkg.computation.steps.length,
        hasClassifiedMap: Boolean(pkg.imagery.classifiedMapBase64),
        bodyChars: bodyMarkdown.length,
      });
    });

    const reasoningRun = trace.complete(`Report ready: ${summary.slice(0, 140)}`);
    return { title, summary, bodyMarkdown, package: pkg, reasoningRun };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.fail(msg);
    const e = err instanceof Error ? err : new Error(msg);
    (e as Error & { reasoningRun?: ReasoningRun }).reasoningRun = trace.snapshot();
    throw e;
  }
}

function buildPackage(input: {
  org: IOrganization;
  project: IReforestationProject;
  req: ReforestationRequirements;
  plan: PlantingActionPlan;
  imagery: {
    overviewMapUrl?: string;
    satelliteThumbUrl?: string;
    satelliteThumbBase64?: string;
    classifiedMapBase64?: string;
    classifiedMapUrl?: string;
    landCoverLegend?: Array<{
      value: number;
      key: string;
      label: string;
      color: string;
      carbonClass: string;
    }>;
    notes?: string[];
  };
  centroid: { lat: number; lng: number } | null;
  bbox: { west: number; south: number; east: number; north: number } | null;
  vertices: Array<{ order: number; lat: number; lng: number }>;
  areaIdentity?: AreaIdentity;
}): ReforestationReportPackage {
  const { org, project, req, plan, imagery, areaIdentity } = input;
  const classes = req.siteSuitability.landClassBreakdown || [];
  const sa = req.speciesAnalysis;

  const carbonBySpecies = plan.planting.bySpecies.map((row) => {
    const rate =
      req.species.find((s) => s.slug === row.slug)?.rateTcPerHaYr ?? 1.5;
    const annualTc = row.areaHa * rate;
    return {
      name: row.name,
      areaHa: row.areaHa,
      annualTc: round4(annualTc),
      annualTco2e: round4(annualTc * C_TO_CO2E),
      survivalPct: row.survivalPct ?? 75,
    };
  });

  const years = plan.carbon.horizonYears;
  const timeline = plan.carbon.timeline;
  const cumulativeSeries =
    timeline?.cumulativeChart ||
    Array.from({ length: years + 1 }, (_, y) => ({
      x: y,
      y: round4((plan.carbon.meanAnnualTco2e ?? plan.carbon.annualSequestrationTco2e) * y),
      yLow: round4(plan.carbon.annualLowTco2e * y * 0.5),
      yHigh: round4(plan.carbon.annualHighTco2e * y * 0.5),
    }));
  const annualSeries =
    timeline?.annualChart ||
    Array.from({ length: years + 1 }, (_, y) => ({
      x: y,
      y: y === 0 ? 0 : round4(plan.carbon.meanAnnualTco2e ?? plan.carbon.annualSequestrationTco2e),
      yLow: y === 0 ? 0 : round4(plan.carbon.annualLowTco2e * 0.5),
      yHigh: y === 0 ? 0 : round4(plan.carbon.annualHighTco2e * 0.5),
    }));

  const steps: ReforestationReportPackage['computation']['steps'] = [
    {
      step: 1,
      title: 'AOI area from geometry',
      formula: 'A_aoi = spherical polygon area (ha)',
      inputs: { areaHa: req.aoi.areaHa },
      result: `${req.aoi.areaHa.toFixed(4)} ha`,
      notes: 'WGS84 spherical approximation',
    },
    {
      step: 2,
      title: 'Land-class areas',
      formula: 'A_class = A_aoi × fraction_class (Dynamic World probabilities)',
      inputs: Object.fromEntries(
        Object.entries(req.siteSuitability.landClassFractions || {}).map(([k, v]) => [
          k,
          typeof v === 'number' ? v : String(v),
        ])
      ) as Record<string, string | number>,
      result: classes
        .map((c) => `${c.label}: ${c.areaHa.toFixed(2)} ha`)
        .join('; '),
      notes: 'Primary cover: ' + req.siteSuitability.primaryCover,
    },
    {
      step: 3,
      title: 'Plantable area (exclusions applied)',
      formula:
        'A_plantable = Σ (A_class × convertibility_share); wetland/built/water excluded for dryland',
      inputs: {
        plantableHa: req.siteSuitability.plantableHa,
        nonPlantableHa: req.siteSuitability.nonPlantableHa,
        plantableFraction: req.siteSuitability.plantableFraction,
      },
      result: `${req.siteSuitability.plantableHa.toFixed(2)} ha plantable (${(req.siteSuitability.plantableFraction * 100).toFixed(1)}%)`,
      notes: (req.siteSuitability.exclusionRules || []).slice(0, 3).join(' · '),
    },
    {
      step: 4,
      title: 'Climate zone & species survival',
      formula: 'zone = f(latitude, wet signal); survival = base × climate × site factors',
      inputs: {
        climateZone: String(req.climateZone),
        primarySpecies: String(
          sa?.primarySuggestion?.name || req.species[0]?.name || '—'
        ),
        survivalPct: Number(
          sa?.primarySuggestion?.survivalPct ?? req.species[0]?.survivalPct ?? 0
        ),
      },
      result: `Climate ${req.climateZone}; mix survival ~${plan.planting.weightedSurvivalPct}%`,
      notes: sa?.narrative?.slice(0, 280),
    },
    {
      step: 5,
      title: 'Max and planned tree counts',
      formula:
        'N_max = A_plantable × Σ(w_i × d_max,i); N_plan = min(N_max, A_planted × Σ(w_i × d_rec,i))',
      inputs: {
        maxTrees: plan.planting.maxTrees,
        plannedTrees: plan.planting.totalTrees,
        plantedHa: plan.planting.plantedHa,
        coveragePct: plan.planting.coveragePct,
      },
      result: `Plan ${plan.planting.totalTrees.toLocaleString()} trees (max ${plan.planting.maxTrees.toLocaleString()}); expected surviving ~${plan.planting.expectedSurvivingTrees.toLocaleString()}`,
    },
    {
      step: 6,
      title: 'Yearly carbon (growth × survival)',
      formula:
        'annual_t(y) = Σ A_i × rate_i × living_i(y) × growth_i(y) × 44/12; cumulative = Σ annual_t',
      inputs: {
        matureAnnualTco2e: plan.carbon.annualSequestrationTco2e,
        meanAnnualTco2e: plan.carbon.meanAnnualTco2e ?? 0,
        horizonYears: plan.carbon.horizonYears,
        cumulativeTco2e: plan.carbon.cumulativeTco2e,
        establishmentSurvivalPct: plan.planting.weightedSurvivalPct,
        C_TO_CO2E,
      },
      result: `Mean ~${(plan.carbon.meanAnnualTco2e ?? 0).toFixed(2)} t CO₂e/yr; ${plan.carbon.horizonYears}-yr cumulative **${plan.carbon.cumulativeTco2e.toFixed(0)}** t CO₂e (range ${plan.carbon.cumulativeTco2eLow?.toFixed(0) ?? '—'}–${plan.carbon.cumulativeTco2eHigh?.toFixed(0) ?? '—'})`,
      notes:
        'Growth ramps over species establishment years; establishment mortality in years 1–3 then light annual mortality. Not linear flat-rate.',
    },
  ];

  return {
    generatedAt: new Date().toISOString(),
    documentControl: {
      reportType: 'Reforestation planting & carbon screening report',
      screeningLevel: true,
      intendedUse:
        'Prioritization, planting design, and internal carbon planning — field validation required before implementation or credit pathways.',
      notFor: [
        'Carbon credit issuance without methodology alignment and third-party verification',
        'Legal land-use / permitting decisions without cadastral and hydrology survey',
        'Guaranteed survival or sequestration performance contracts',
      ],
    },
    organization: {
      name: org.name,
      licenseTier: org.licenseTier,
    },
    site: {
      name: project.name,
      description: project.description,
      areaHa: req.aoi.areaHa,
      climateZone: String(req.climateZone),
      primaryCover: req.siteSuitability.primaryCover,
      centroid: input.centroid,
      bbox: input.bbox,
      vertices: input.vertices,
      locationLabel: areaIdentity?.shortLabel,
      locationSubtitle: areaIdentity?.subtitle,
      locationConfidence: areaIdentity?.confidence,
      locationSource: areaIdentity?.source,
    },
    imagery: {
      overviewMapUrl: imagery.overviewMapUrl,
      satelliteThumbUrl: imagery.satelliteThumbUrl,
      satelliteThumbBase64: imagery.satelliteThumbBase64,
      classifiedMapBase64: imagery.classifiedMapBase64,
      classifiedMapUrl: imagery.classifiedMapUrl,
      landCoverLegend: imagery.landCoverLegend || [],
      notes: imagery.notes || [],
    },
    plantableLand: {
      plantableHa: req.siteSuitability.plantableHa,
      plantableFraction: req.siteSuitability.plantableFraction,
      nonPlantableHa: req.siteSuitability.nonPlantableHa,
      exclusionRules: req.siteSuitability.exclusionRules || [],
      constraints: req.siteSuitability.constraints || [],
      classes,
    },
    speciesAnalysis: {
      narrative: sa?.narrative || '',
      siteClimate: String(sa?.siteClimate || req.climateZone),
      candidates: (sa?.candidates || []) as unknown as Array<Record<string, unknown>>,
      primary: (sa?.primarySuggestion || null) as unknown as Record<string, unknown> | null,
      alternate: (sa?.alternateSuggestion || null) as unknown as Record<
        string,
        unknown
      > | null,
    },
    planting: plan.planting,
    carbon: {
      ...plan.carbon,
      conversionFactorCtoCo2e: C_TO_CO2E,
      bySpecies: carbonBySpecies,
    },
    computation: {
      overview:
        'Stocking is limited to plantable land after excluding built, open water, and (for dryland species) wetland. Species are scored for climate and land-cover fit. Carbon is projected year-by-year with a species growth curve and establishment survival — not a flat annual rate times years.',
      steps,
    },
    charts: {
      landClassPie: {
        type: 'pie',
        title: 'AOI land-cover mix',
        unit: 'ha',
        slices: classes.map((c) => ({
          label: c.label,
          value: c.areaHa,
          color: c.color,
        })),
      },
      plantableBars: {
        type: 'bar',
        title: 'Plantable area by land class',
        unit: 'ha',
        xAxis: { label: 'Plantable area', unit: 'ha', min: 0 },
        yAxis: { label: 'Land class' },
        bars: classes.map((c) => ({
          label: c.label,
          value: c.plantableHa,
          color: c.plantable ? c.color : '#cbd5e1',
        })),
      },
      speciesScores: {
        type: 'bar',
        title: 'Species climate/site fit scores',
        unit: 'score (0–100)',
        xAxis: { label: 'Fit score', unit: 'score', min: 0, max: 100 },
        yAxis: { label: 'Species' },
        bars: (sa?.candidates || []).slice(0, 5).map((c, i) => ({
          label: c.name,
          value: c.score,
          color: ['#059669', '#2563eb', '#d97706', '#7c3aed', '#64748b'][i % 5],
        })),
      },
      annualProjection: {
        type: 'line',
        title: `Annual carbon capture — ${years} yr`,
        unit: 't CO₂e/yr',
        xAxis: { label: 'Year', unit: 'yr', min: 0, max: years },
        yAxis: {
          label: 'Annual sequestration',
          unit: 't CO₂e/yr',
          min: 0,
        },
        series: annualSeries,
      },
      cumulativeProjection: {
        type: 'line',
        title: `Cumulative carbon capture — ${years} yr`,
        unit: 't CO₂e',
        xAxis: { label: 'Year', unit: 'yr', min: 0, max: years },
        yAxis: {
          label: 'Cumulative sequestration',
          unit: 't CO₂e',
          min: 0,
        },
        series: cumulativeSeries,
      },
    },
    workplan: plan.workplan,
    risks: plan.risks,
    nextSteps: plan.nextSteps,
    caveats: [
      ...req.assumptions,
      'Wetland and open water are not stocked with dryland plantation species.',
      'Survival rates are climate-adjusted screening defaults — actual mortality requires field plots.',
      'Yearly carbon uses a growth ramp over establishment years and survival decay — not linear flat-rate × years.',
      ...plan.risks.slice(0, 3),
    ],
    clientChecklist: [
      'Confirm land tenure and planting permits on plantable parcels only',
      'Walk-exclude wetland, built, and open-water polygons from layout',
      'Validate climate-fit species shortlist with local forester / nursery',
      'Agree final tree counts ≤ max density on plantable ha',
      'Plan beat-up and survival census at 6/12/24 months',
      'If pursuing credits, map to an approved reforestation methodology early',
    ],
  };
}

function buildMarkdown(
  orgName: string,
  project: IReforestationProject,
  req: ReforestationRequirements,
  plan: PlantingActionPlan,
  pkg: ReforestationReportPackage
): string {
  const classRows = (req.siteSuitability.landClassBreakdown || [])
    .map(
      (c) =>
        `| ${c.label} | ${c.areaHa.toFixed(2)} | ${(c.fractionOfAoi * 100).toFixed(1)}% | ${c.plantableHa.toFixed(2)} | ${c.plantable ? 'Yes' : 'No'} | ${c.notes} |`
    )
    .join('\n');

  const candRows = (req.speciesAnalysis?.candidates || [])
    .slice(0, 5)
    .map(
      (c) =>
        `| ${c.name} | ${c.score} | ${c.climateFit} | ${c.survivalPct}% | ${c.maxTreesOnPlantable.toLocaleString()} | ${c.landCoverFit} |`
    )
    .join('\n');

  const speciesRows = plan.planting.bySpecies
    .map(
      (s) =>
        `| ${s.name} | ${s.trees.toLocaleString()} | ${s.expectedSurviving?.toLocaleString?.() ?? '—'} | ${s.survivalPct ?? '—'}% | ${s.areaHa.toFixed(2)} | ${s.spacingM} m | ${s.climateFit || '—'} |`
    )
    .join('\n');

  const phases = plan.workplan
    .map(
      (w) =>
        `### Phase ${w.phase}: ${w.title} (${w.timing})\n\n${w.actions.map((a) => `- ${a}`).join('\n')}`
    )
    .join('\n\n');

  const primary = req.speciesAnalysis?.primarySuggestion;
  const alternate = req.speciesAnalysis?.alternateSuggestion;

  return `# ${project.name}

**Organization:** ${orgName}  
**Status:** ${project.status}  
**AOI area:** ${req.aoi.areaHa.toFixed(2)} ha  
**Climate zone:** ${req.climateZone}  
**Primary cover:** ${req.siteSuitability.primaryCover}

## Executive summary

${plan.summary}

${req.speciesAnalysis?.narrative || ''}

## 1. Site identity

| Metric | Value |
|--------|-------|
| Centroid | ${req.aoi.centroid ? `${req.aoi.centroid.lat.toFixed(5)}, ${req.aoi.centroid.lng.toFixed(5)}` : '—'} |
| Plantable ha | **${req.siteSuitability.plantableHa.toFixed(2)}** (${(req.siteSuitability.plantableFraction * 100).toFixed(1)}%) |
| Non-plantable ha | ${req.siteSuitability.nonPlantableHa.toFixed(2)} |
| Max trees | **${req.capacity.maxTreesTotal.toLocaleString()}** |
| Recommended @ coverage | ${req.capacity.recommendedTreesAtCoverage.toLocaleString()} |
| Expected surviving | ${req.capacity.survivingTreesAtRecommended?.toLocaleString() ?? '—'} |

## 2. Land classes — what can be planted

Planting is **not** allowed on the full AOI. Built and open water contribute **0** plantable ha. Wetland is excluded for dryland species (mangrove programs only use a partial wet share).

| Class | AOI ha | Share | Plantable ha | Plantable? | Notes |
|-------|--------|-------|--------------|------------|-------|
${classRows}

### Exclusion rules
${(req.siteSuitability.exclusionRules || []).map((r) => `- ${r}`).join('\n')}

### Constraints
${req.siteSuitability.constraints.map((c) => `- ${c}`).join('\n') || '- None flagged'}

## 3. Climate validation & suggested species

${primary ? `**Primary suggestion:** ${primary.name} — score ${primary.score}/100, climate fit **${primary.climateFit}**, expected survival **~${primary.survivalPct}%**, max ~${primary.maxTreesOnPlantable.toLocaleString()} trees.` : ''}

${alternate ? `**Comparison alternative:** ${alternate.name} — score ${alternate.score}/100, climate **${alternate.climateFit}**, survival **~${alternate.survivalPct}%**, ~${alternate.recommendedTreesAtCoverage.toLocaleString()} trees at target coverage.` : ''}

| Species | Score | Climate fit | Survival | Max trees | Land fit |
|---------|-------|-------------|----------|-----------|----------|
${candRows}

## 4. Planting plan (stocking)

| Species | Trees planted | Expected surviving | Survival % | Area ha | Spacing | Climate fit |
|---------|---------------|--------------------|------------|---------|---------|-------------|
${speciesRows}

- **Total trees:** ${plan.planting.totalTrees.toLocaleString()}
- **Expected surviving:** ${plan.planting.expectedSurvivingTrees?.toLocaleString?.() ?? '—'} (${plan.planting.weightedSurvivalPct ?? '—'}%)
- **Planted ha:** ${plan.planting.plantedHa.toFixed(2)} (${plan.planting.coveragePct}% of plantable)
- **Utilization of max:** ${plan.planting.utilizationOfMaxPct}%

## 5. Carbon projection (growth × survival over time)

Yearly capture uses species establishment growth curves and climate-adjusted survival (not flat rate × years).

| Metric | Value |
|--------|-------|
| Mature-rate annual t CO₂e/yr (reference) | ${plan.carbon.annualSequestrationTco2e.toFixed(2)} (${plan.carbon.annualLowTco2e.toFixed(1)}–${plan.carbon.annualHighTco2e.toFixed(1)}) |
| Mean annual over horizon (growth model) | **${(plan.carbon.meanAnnualTco2e ?? 0).toFixed(2)}** |
| Horizon years | ${plan.carbon.horizonYears} |
| Cumulative t CO₂e | **${plan.carbon.cumulativeTco2e.toFixed(0)}** (${plan.carbon.cumulativeTco2eLow?.toFixed(0) ?? '—'}–${plan.carbon.cumulativeTco2eHigh?.toFixed(0) ?? '—'}) |
${
  plan.carbon.offsetGoalTco2ePerYear != null
    ? `| Offset goal t CO₂e/yr | ${plan.carbon.offsetGoalTco2ePerYear} (${plan.carbon.goalMet ? 'met on mean-annual basis' : 'not met'}) |`
    : ''
}

### Selected yearly points
${(plan.carbon.yearly || [])
  .filter((y) => y.year === 1 || y.year === 5 || y.year === 10 || y.year === plan.carbon.horizonYears || y.year % 5 === 0)
  .slice(0, 12)
  .map(
    (y) =>
      `- Year ${y.year}: annual ${y.annualTco2e.toFixed(1)} t CO₂e · cumulative **${y.cumulativeTco2e.toFixed(0)}** · living ~${(y.livingFraction * 100).toFixed(0)}% · growth factor ${y.growthFactor.toFixed(2)}`
  )
  .join('\n')}

### Computation steps
${pkg.computation.steps.map((s) => `**${s.step}. ${s.title}** — ${s.result}`).join('\n')}

## 6. Workplan

${phases}

## 7. Risks & next steps

### Risks
${plan.risks.map((r) => `- ${r}`).join('\n')}

### Next steps
${plan.nextSteps.map((r) => `- ${r}`).join('\n')}

### Client checklist
${pkg.clientChecklist.map((c) => `- [ ] ${c}`).join('\n')}

## Assumptions
${req.assumptions.map((a) => `- ${a}`).join('\n')}

_Screening-level plan — not a carbon credit issuance package. Field validation required._
`;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
