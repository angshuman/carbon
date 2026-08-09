import type { IReforestationProject } from '../../models/ReforestationProject';
import type { IOrganization } from '../../models/Organization';
import type { ReforestationRequirements } from './requirementsAgent';
import type { PlantingActionPlan } from './actionAgent';
import PDFDocument from 'pdfkit';
import { AgentTrace, type ReasoningRun, type TraceListener } from '../agentTrace';
import { fetchAoiImagery } from '../reportImagery';
import { geometryBbox, polygonCentroid } from '../../utils/geo';
import { C_TO_CO2E } from '../../models/Calculation';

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
      slices: Array<{ label: string; value: number; color: string }>;
    };
    plantableBars: {
      type: 'bar';
      title: string;
      bars: Array<{ label: string; value: number; color: string }>;
    };
    speciesScores: {
      type: 'bar';
      title: string;
      bars: Array<{ label: string; value: number; color: string }>;
    };
    /** Yearly sequestration (t CO₂e/yr) from growth × survival model */
    annualProjection: {
      type: 'line';
      title: string;
      unit?: string;
      series: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
    };
    /** Cumulative t CO₂e over horizon */
    cumulativeProjection: {
      type: 'line';
      title: string;
      unit?: string;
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
      });
    });

    const title = `Reforestation Plan Report — ${project.name}`;
    const summary = plan.summary;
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
}): ReforestationReportPackage {
  const { org, project, req, plan, imagery } = input;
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
        title: 'AOI land-cover mix (ha)',
        slices: classes.map((c) => ({
          label: c.label,
          value: c.areaHa,
          color: c.color,
        })),
      },
      plantableBars: {
        type: 'bar',
        title: 'Plantable ha by land class',
        bars: classes.map((c) => ({
          label: c.label,
          value: c.plantableHa,
          color: c.plantable ? c.color : '#cbd5e1',
        })),
      },
      speciesScores: {
        type: 'bar',
        title: 'Species climate/site fit scores',
        bars: (sa?.candidates || []).slice(0, 5).map((c, i) => ({
          label: c.name,
          value: c.score,
          color: ['#059669', '#2563eb', '#d97706', '#7c3aed', '#64748b'][i % 5],
        })),
      },
      annualProjection: {
        type: 'line',
        title: `Annual carbon capture (t CO₂e/yr) — growth × survival, ${years} yr`,
        unit: 't CO₂e/yr',
        series: annualSeries,
      },
      cumulativeProjection: {
        type: 'line',
        title: `Cumulative carbon capture (t CO₂e) — growth × survival, ${years} yr`,
        unit: 't CO₂e',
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

export function buildReforestationPdf(
  title: string,
  summary: string,
  bodyMarkdown: string,
  orgName: string,
  pkg?: ReforestationReportPackage
): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    margin: 48,
    size: 'A4',
    info: {
      Title: title,
      Author: orgName,
      Subject: 'Reforestation planting screening report',
      Creator: 'Carbon Capture Estimator',
    },
  });
  const margin = 48;
  const contentW = doc.page.width - margin * 2;
  const pageBottom = () => doc.page.height - 48;

  // —— Cover (fixed header band; body starts below) ——
  const headerH = 100;
  doc.rect(0, 0, doc.page.width, headerH).fill('#065f46');
  doc
    .fillColor('#ffffff')
    .fontSize(16)
    .text(title, margin, 28, { width: contentW, height: 40, ellipsis: true });
  doc
    .fontSize(10)
    .fillColor('#a7f3d0')
    .text(orgName, margin, 72, { width: contentW });
  if (pkg) {
    doc
      .fontSize(8)
      .text(pkg.documentControl.reportType, margin, 86, {
        width: contentW,
        height: 12,
        ellipsis: true,
      });
  }
  // Explicit cursor below green band — prevents overlap with header
  doc.y = headerH + 24;
  doc
    .fillColor('#0f172a')
    .fontSize(11)
    .text('Executive summary', margin, doc.y, { width: contentW, underline: true });
  doc.moveDown(0.35);
  doc
    .fillColor('#334155')
    .fontSize(9)
    .text(summary, margin, doc.y, { width: contentW, align: 'left' });
  doc.moveDown(0.7);
  screeningBox(doc, margin, contentW);

  if (!pkg) {
    doc.addPage();
    doc.y = 48;
    doc
      .fillColor('#0f172a')
      .fontSize(9)
      .text(bodyMarkdown.replace(/^#{1,6}\s+/gm, '').slice(0, 14000), {
        width: contentW,
      });
    return doc;
  }

  // —— Site ——
  doc.addPage();
  doc.y = 48;
  section(doc, '1. Site identity & plantable capacity');
  kv(doc, margin, contentW, [
    ['Site', pkg.site.name],
    ['Climate zone', pkg.site.climateZone],
    ['Primary cover', pkg.site.primaryCover],
    ['AOI area (ha)', pkg.site.areaHa.toFixed(4)],
    [
      'Centroid',
      pkg.site.centroid
        ? `${pkg.site.centroid.lat.toFixed(6)}, ${pkg.site.centroid.lng.toFixed(6)}`
        : 'n/a',
    ],
    ['Plantable ha', pkg.plantableLand.plantableHa.toFixed(2)],
    ['Non-plantable ha', pkg.plantableLand.nonPlantableHa.toFixed(2)],
    [
      'Plantable %',
      `${(pkg.plantableLand.plantableFraction * 100).toFixed(1)}%`,
    ],
    ['Max trees', String(pkg.planting.maxTrees)],
    ['Planned trees', String(pkg.planting.totalTrees)],
    [
      'Expected surviving',
      `${pkg.planting.expectedSurvivingTrees} (${pkg.planting.weightedSurvivalPct}%)`,
    ],
  ]);

  // —— Land classes ——
  doc.addPage();
  doc.y = 48;
  section(doc, '2. Land classes — plantable vs excluded');
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(
      'Trees cannot be planted on the entire AOI. Built and open water are excluded. Wetland is excluded for dryland species.',
      margin,
      doc.y,
      { width: contentW }
    );
  doc.moveDown(0.5);
  drawClassTable(doc, pkg.plantableLand.classes, margin, contentW);
  doc.moveDown(0.5);
  ensure(doc, 40);
  doc
    .fontSize(10)
    .fillColor('#0f172a')
    .text('Exclusion rules', margin, doc.y, { width: contentW, underline: true });
  doc.moveDown(0.3);
  doc.fontSize(8).fillColor('#334155');
  for (const r of pkg.plantableLand.exclusionRules) {
    ensure(doc, 16);
    doc.text(`• ${r}`, margin, doc.y, { width: contentW });
  }

  // —— Imagery ——
  if (pkg.imagery.classifiedMapBase64) {
    doc.addPage();
    doc.y = 48;
    section(doc, '3. Classified land-cover map');
    try {
      const b64 = pkg.imagery.classifiedMapBase64.replace(
        /^data:image\/\w+;base64,/,
        ''
      );
      const buf = Buffer.from(b64, 'base64');
      const maxH = 280;
      const yImg = doc.y;
      doc.image(buf, margin, yImg, { fit: [contentW, maxH] });
      doc.y = yImg + maxH + 12;
    } catch {
      doc.fontSize(9).fillColor('#64748b').text('Map embed failed.', margin, doc.y);
      doc.moveDown();
    }
  }

  // —— Species ——
  doc.addPage();
  doc.y = 48;
  section(doc, '4. Climate validation & species suggestions');
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(pkg.speciesAnalysis.narrative, margin, doc.y, { width: contentW });
  doc.moveDown(0.5);
  if (pkg.speciesAnalysis.primary) {
    const p = pkg.speciesAnalysis.primary;
    ensure(doc, 28);
    doc
      .fontSize(10)
      .fillColor('#065f46')
      .text(
        `Primary: ${p.name} — score ${p.score}/100, climate ${p.climateFit}, survival ~${p.survivalPct}%`,
        margin,
        doc.y,
        { width: contentW }
      );
  }
  if (pkg.speciesAnalysis.alternate) {
    const a = pkg.speciesAnalysis.alternate;
    ensure(doc, 28);
    doc
      .fontSize(10)
      .fillColor('#1e40af')
      .text(
        `Alternative: ${a.name} — score ${a.score}/100, climate ${a.climateFit}, survival ~${a.survivalPct}%`,
        margin,
        doc.y,
        { width: contentW }
      );
  }
  doc.moveDown(0.5);
  drawSpeciesTable(doc, pkg.speciesAnalysis.candidates, margin, contentW);

  // —— Planting ——
  doc.addPage();
  doc.y = 48;
  section(doc, '5. Planting plan');
  kv(doc, margin, contentW, [
    ['Trees to plant', String(pkg.planting.totalTrees)],
    ['Max capacity', String(pkg.planting.maxTrees)],
    ['Planted ha', pkg.planting.plantedHa.toFixed(2)],
    ['Coverage % of plantable', String(pkg.planting.coveragePct)],
    [
      'Establishment survival',
      `${pkg.planting.expectedSurvivingTrees} trees (~${pkg.planting.weightedSurvivalPct}%)`,
    ],
  ]);
  doc.moveDown(0.4);
  ensure(doc, 24);
  doc
    .fontSize(10)
    .fillColor('#0f172a')
    .text('By species', margin, doc.y, { width: contentW, underline: true });
  doc.moveDown(0.3);
  for (const s of pkg.planting.bySpecies) {
    ensure(doc, 22);
    const y = doc.y;
    doc
      .fontSize(9)
      .fillColor('#0f172a')
      .text(
        `${s.name}: ${s.trees.toLocaleString()} trees (~${s.expectedSurviving?.toLocaleString?.() ?? '—'} surviving @ ${s.survivalPct ?? '—'}%), ${s.areaHa.toFixed(2)} ha, spacing ${s.spacingM} m`,
        margin,
        y,
        { width: contentW }
      );
  }

  // —— Carbon over time (dedicated page — key chart) ——
  doc.addPage();
  doc.y = 48;
  section(doc, '6. Carbon capture over time (growth × survival)');
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(
      'Yearly sequestration ramps with species growth (establishment years) and is scaled by climate-adjusted survival. Cumulative is the sum of yearly capture — not mature-rate × years.',
      margin,
      doc.y,
      { width: contentW }
    );
  doc.moveDown(0.5);
  kv(doc, margin, contentW, [
    [
      'Mature-rate annual (reference)',
      `${pkg.carbon.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr`,
    ],
    [
      'Mean annual (growth model)',
      `${(pkg.carbon.meanAnnualTco2e ?? 0).toFixed(2)} t CO₂e/yr`,
    ],
    [
      `${pkg.carbon.horizonYears}-yr cumulative`,
      `${pkg.carbon.cumulativeTco2e.toFixed(0)} t CO₂e (${pkg.carbon.cumulativeTco2eLow?.toFixed(0) ?? '—'}–${pkg.carbon.cumulativeTco2eHigh?.toFixed(0) ?? '—'})`,
    ],
  ]);
  doc.moveDown(0.6);

  // Cumulative chart (primary)
  ensure(doc, 200);
  drawLineChart(
    doc,
    pkg.charts.cumulativeProjection,
    margin,
    doc.y,
    contentW,
    160,
    '#059669'
  );
  doc.moveDown(0.8);

  // Annual chart
  ensure(doc, 200);
  drawLineChart(
    doc,
    pkg.charts.annualProjection,
    margin,
    doc.y,
    contentW,
    150,
    '#2563eb'
  );

  // Milestone table
  doc.moveDown(0.6);
  ensure(doc, 80);
  doc
    .fontSize(10)
    .fillColor('#0f172a')
    .text('Milestones', margin, doc.y, { width: contentW, underline: true });
  doc.moveDown(0.3);
  const milestones = (pkg.carbon.yearly || []).filter(
    (y) =>
      y.year === 1 ||
      y.year === 5 ||
      y.year === 10 ||
      y.year === pkg.carbon.horizonYears ||
      (y.year > 0 && y.year % 5 === 0 && y.year < pkg.carbon.horizonYears)
  );
  const seen = new Set<number>();
  for (const y of milestones) {
    if (seen.has(y.year)) continue;
    seen.add(y.year);
    ensure(doc, 14);
    const rowY = doc.y;
    doc.fontSize(8).fillColor('#334155');
    doc.text(`Year ${y.year}`, margin, rowY, { width: 50 });
    doc.text(`ann ${y.annualTco2e.toFixed(1)}`, margin + 55, rowY, { width: 70 });
    doc.text(`cum ${y.cumulativeTco2e.toFixed(0)}`, margin + 130, rowY, {
      width: 80,
    });
    doc.text(
      `living ${(y.livingFraction * 100).toFixed(0)}%  growth ${y.growthFactor.toFixed(2)}`,
      margin + 220,
      rowY,
      { width: contentW - 220 }
    );
    doc.y = rowY + 13;
  }

  // —— Computation ——
  doc.addPage();
  doc.y = 48;
  section(doc, '7. Detailed computation');
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(pkg.computation.overview, margin, doc.y, { width: contentW });
  doc.moveDown(0.5);
  for (const s of pkg.computation.steps) {
    ensure(doc, 70);
    doc
      .fontSize(10)
      .fillColor('#065f46')
      .text(`Step ${s.step}: ${s.title}`, margin, doc.y, { width: contentW });
    doc
      .fontSize(8)
      .fillColor('#64748b')
      .text(s.formula, margin, doc.y, { width: contentW });
    doc
      .fontSize(9)
      .fillColor('#0f172a')
      .text(`Result: ${s.result}`, margin, doc.y, { width: contentW });
    if (s.notes) {
      doc
        .fontSize(8)
        .fillColor('#64748b')
        .text(s.notes, margin, doc.y, { width: contentW });
    }
    doc.moveDown(0.45);
  }

  // —— Workplan + checklist ——
  doc.addPage();
  doc.y = 48;
  section(doc, '8. Workplan, risks & checklist');
  for (const w of pkg.workplan) {
    ensure(doc, 48);
    doc
      .fontSize(10)
      .fillColor('#0f172a')
      .text(`Phase ${w.phase}: ${w.title} (${w.timing})`, margin, doc.y, {
        width: contentW,
      });
    doc.fontSize(8).fillColor('#334155');
    for (const a of w.actions) {
      ensure(doc, 14);
      doc.text(`  • ${a}`, margin, doc.y, { width: contentW });
    }
    doc.moveDown(0.35);
  }
  doc.moveDown(0.4);
  ensure(doc, 30);
  doc
    .fontSize(10)
    .fillColor('#0f172a')
    .text('Client checklist', margin, doc.y, { width: contentW, underline: true });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor('#334155');
  for (const c of pkg.clientChecklist) {
    ensure(doc, 16);
    doc.text(`☐ ${c}`, margin, doc.y, { width: contentW });
  }

  void pageBottom;
  return doc;
}

function screeningBox(
  doc: PDFKit.PDFDocument,
  margin: number,
  contentW: number
) {
  const y = doc.y;
  const h = 52;
  doc.rect(margin, y, contentW, h).fillAndStroke('#fffbeb', '#fcd34d');
  doc
    .fillColor('#78350f')
    .fontSize(8)
    .text(
      'SCREENING-LEVEL DOCUMENT — For prioritization and planting design only. Not carbon credit issuance. Field validation of land cover, hydrology, and survival is required.',
      margin + 8,
      y + 10,
      { width: contentW - 16, height: h - 16 }
    );
  doc.y = y + h + 10;
}

function section(doc: PDFKit.PDFDocument, title: string) {
  ensure(doc, 28);
  const margin = 48;
  doc
    .fontSize(13)
    .fillColor('#065f46')
    .text(title, margin, doc.y, {
      width: doc.page.width - 96,
      underline: true,
    });
  doc.moveDown(0.45);
}

/** Two-column key/value without PDFKit continued-text cursor bugs */
function kv(
  doc: PDFKit.PDFDocument,
  margin: number,
  contentW: number,
  rows: Array<[string, string]>
) {
  const labelW = contentW * 0.38;
  const valueW = contentW * 0.62;
  for (const [k, v] of rows) {
    ensure(doc, 18);
    const y = doc.y;
    doc.fontSize(9).fillColor('#64748b').text(k, margin, y, {
      width: labelW,
      lineBreak: false,
    });
    // Measure value height for multi-line values
    doc.fontSize(9).fillColor('#0f172a');
    const h = doc.heightOfString(String(v), { width: valueW });
    doc.text(String(v), margin + labelW, y, { width: valueW });
    doc.y = y + Math.max(14, h + 2);
  }
}

function drawClassTable(
  doc: PDFKit.PDFDocument,
  classes: ReforestationReportPackage['plantableLand']['classes'],
  margin: number,
  contentW: number
) {
  const y0 = doc.y;
  doc.fontSize(8).fillColor('#64748b');
  doc.text('Class', margin, y0, { width: 90 });
  doc.text('AOI ha', margin + 100, y0, { width: 50 });
  doc.text('Plantable', margin + 155, y0, { width: 55 });
  doc.text('OK?', margin + 215, y0, { width: 30 });
  doc.text('Notes', margin + 250, y0, { width: contentW - 250 });
  doc.y = y0 + 12;
  doc
    .moveTo(margin, doc.y)
    .lineTo(margin + contentW, doc.y)
    .stroke('#e2e8f0');
  doc.y += 4;
  for (const c of classes) {
    ensure(doc, 24);
    const y = doc.y;
    doc.rect(margin, y + 1, 8, 8).fill(c.color);
    doc.fillColor('#0f172a').fontSize(8);
    doc.text(c.label, margin + 12, y, { width: 85, lineBreak: false });
    doc.text(c.areaHa.toFixed(2), margin + 100, y, { width: 50 });
    doc.text(c.plantableHa.toFixed(2), margin + 155, y, { width: 55 });
    doc.text(c.plantable ? 'Yes' : 'No', margin + 215, y, { width: 30 });
    doc
      .fillColor('#64748b')
      .text(c.notes.slice(0, 55), margin + 250, y, {
        width: contentW - 250,
        lineBreak: false,
      });
    doc.y = y + 16;
  }
}

function drawSpeciesTable(
  doc: PDFKit.PDFDocument,
  candidates: Array<Record<string, unknown>>,
  margin: number,
  contentW: number
) {
  ensure(doc, 20);
  const y0 = doc.y;
  doc.fontSize(8).fillColor('#64748b');
  doc.text('Species', margin, y0, { width: 120 });
  doc.text('Score', margin + 125, y0, { width: 40 });
  doc.text('Climate', margin + 170, y0, { width: 55 });
  doc.text('Surv%', margin + 230, y0, { width: 40 });
  doc.text('Max trees', margin + 275, y0, { width: 60 });
  doc.text('Land fit', margin + 340, y0, { width: contentW - 340 });
  doc.y = y0 + 12;
  for (const c of candidates.slice(0, 6)) {
    ensure(doc, 14);
    const y = doc.y;
    doc.fontSize(8).fillColor('#0f172a');
    doc.text(String(c.name).slice(0, 22), margin, y, {
      width: 120,
      lineBreak: false,
    });
    doc.text(String(c.score), margin + 125, y, { width: 40 });
    doc.text(String(c.climateFit), margin + 170, y, { width: 55 });
    doc.text(`${c.survivalPct}%`, margin + 230, y, { width: 40 });
    doc.text(
      Number(c.maxTreesOnPlantable || 0).toLocaleString(),
      margin + 275,
      y,
      { width: 60 }
    );
    doc.text(String(c.landCoverFit), margin + 340, y, {
      width: contentW - 340,
      lineBreak: false,
    });
    doc.y = y + 13;
  }
}

/**
 * Line chart with optional uncertainty band. Sets doc.y past the chart.
 */
function drawLineChart(
  doc: PDFKit.PDFDocument,
  chart: {
    title: string;
    unit?: string;
    series: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
  },
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
) {
  const series = chart.series || [];
  if (series.length < 2) {
    doc
      .fontSize(9)
      .fillColor('#64748b')
      .text(`${chart.title}: insufficient series data`, x, y, { width: w });
    doc.y = y + 20;
    return;
  }

  ensure(doc, h + 36);
  const startY = doc.y > y ? doc.y : y;
  doc.fontSize(10).fillColor('#0f172a').text(chart.title, x, startY, {
    width: w,
  });
  const plotTop = startY + 18;
  const plotH = h - 36;
  const plotLeft = x + 42;
  const plotW = w - 50;
  const maxX = Math.max(...series.map((s) => s.x), 1);
  const maxY =
    Math.max(...series.map((s) => s.yHigh ?? s.y), 1) * 1.08 || 1;

  const toPx = (pt: { x: number; y: number }) => ({
    px: plotLeft + (pt.x / maxX) * plotW,
    py: plotTop + plotH - (pt.y / maxY) * plotH,
  });

  // Axes
  doc
    .moveTo(plotLeft, plotTop)
    .lineTo(plotLeft, plotTop + plotH)
    .lineTo(plotLeft + plotW, plotTop + plotH)
    .stroke('#cbd5e1');

  // Y labels
  doc.fontSize(7).fillColor('#64748b');
  for (let i = 0; i <= 4; i++) {
    const val = (maxY * i) / 4;
    const py = plotTop + plotH - (i / 4) * plotH;
    doc.text(formatAxis(val), x, py - 4, { width: 38, align: 'right' });
  }
  // X labels
  const xTicks = [0, Math.round(maxX / 2), maxX];
  for (const t of xTicks) {
    const px = plotLeft + (t / maxX) * plotW;
    doc.text(String(t), px - 10, plotTop + plotH + 4, { width: 24, align: 'center' });
  }
  doc.text('Year', plotLeft + plotW / 2 - 12, plotTop + plotH + 14, {
    width: 40,
  });

  // Uncertainty band
  if (series.some((s) => s.yLow != null)) {
    doc.save();
    const top = series.map((s) => toPx({ x: s.x, y: s.yHigh ?? s.y }));
    const bot = [...series]
      .reverse()
      .map((s) => toPx({ x: s.x, y: s.yLow ?? s.y }));
    const path =
      top.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.px},${p.py}`).join(' ') +
      ' ' +
      bot.map((p) => `L${p.px},${p.py}`).join(' ') +
      ' Z';
    doc.path(path).fillOpacity(0.18).fill(color);
    doc.restore();
  }

  // Main line
  doc.save();
  series.forEach((s, i) => {
    const p = toPx(s);
    if (i === 0) doc.moveTo(p.px, p.py);
    else doc.lineTo(p.px, p.py);
  });
  doc.strokeColor(color).lineWidth(1.5).stroke();
  doc.restore();

  // End point label
  const last = series[series.length - 1];
  const lp = toPx(last);
  doc
    .fontSize(7)
    .fillColor(color)
    .text(`${formatAxis(last.y)}${chart.unit ? '' : ''}`, lp.px - 20, lp.py - 12, {
      width: 50,
    });

  doc.y = plotTop + plotH + 28;
}

function formatAxis(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 100) return n.toFixed(0);
  if (n >= 10) return n.toFixed(1);
  return n.toFixed(2);
}

function ensure(doc: PDFKit.PDFDocument, h: number) {
  if (doc.y + h > doc.page.height - 48) {
    doc.addPage();
    doc.y = 48;
  }
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
