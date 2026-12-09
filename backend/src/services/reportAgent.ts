import type { ICalculation } from '../models/Calculation';
import type { IRegion } from '../models/Region';
import type { IOrganization } from '../models/Organization';
import { env } from '../config/env';
import OpenAI from 'openai';
import {
  buildReportPackage,
  packageToMarkdown,
  type ReportPackage,
} from './reportPackage';
import {
  composeReportSummary,
  composeReportTitle,
} from './areaIdentity';
import { AgentTrace, type ReasoningRun, type TraceListener } from './agentTrace';

export interface ReportAgentResult {
  title: string;
  summary: string;
  bodyMarkdown: string;
  aiInsights: string;
  generatedBy: 'openai' | 'template';
  package: ReportPackage;
  reasoningRun: ReasoningRun;
}

let client: OpenAI | null = null;

function getClient(): OpenAI | null {
  if (!env.openaiApiKey) return null;
  if (!client) {
    client = new OpenAI({
      apiKey: env.openaiApiKey,
      baseURL: env.openaiBaseUrl,
    });
  }
  return client;
}

/**
 * Agent-style report generation with durable reasoning logs.
 * Phases: context → quality gates → package → adversarial review → narrative → verify.
 */
export async function runReportAgent(input: {
  org: IOrganization;
  region: IRegion;
  calculation: ICalculation;
  reportId?: string;
  onEntry?: TraceListener;
}): Promise<ReportAgentResult> {
  const { org, region, calculation, reportId, onEntry } = input;
  const trace = new AgentTrace({
    agent: 'carbon-report-agent',
    goal: `Produce a client-grade screening report for site "${region.name}" with full audit trail`,
    organizationId: org._id.toString(),
    regionId: region._id.toString(),
    calculationId: calculation._id.toString(),
    reportId,
    onEntry,
  });

  try {
    // ── 1. Context ──────────────────────────────────────────────
    await trace.step('context', 'Load organization, region, and calculation context', async () => {
      trace.thought(
        'I need site identity, completed sequestration math, and RS provenance before writing anything a client will rely on.'
      );
      trace.fetch('Organization license & features (MongoDB)', {
        org: org.name,
        tier: org.licenseTier,
        freeUsage: Boolean(org.freeUsage),
      });
      trace.fetch('Region AOI geometry + metadata (MongoDB)', {
        regionId: region._id.toString(),
        name: region.name,
        landType: region.landType,
        source: region.source,
        areaHa: region.areaHa,
        hasAddress: Boolean(region.externalRefs?.address),
      });
      trace.fetch('Completed calculation + remote-sensing summary (MongoDB)', {
        calculationId: calculation._id.toString(),
        status: calculation.status,
        reviewStatus: calculation.reviewStatus,
        landType: calculation.landType,
      });
      const result = calculation.result;
      if (!result) {
        throw new Error('Calculation has no result — cannot generate report');
      }
      trace.analyze('Parse sequestration result for report inputs', {
        annualTco2e: result.annualSequestrationTco2e,
        annualLow: result.annualSequestrationTco2eLow,
        annualHigh: result.annualSequestrationTco2eHigh,
        aoiHa: result.totalAreaHa,
        method: result.method,
        subtypeCount: result.breakdown?.length ?? 0,
        projectionYears: result.projectionYears,
      });
      const rs = result.remoteSensingSummary as {
        mode?: string;
        landCoverDecision?: {
          primaryLandType?: string;
          primaryConfidence?: number;
          isMosaic?: boolean;
          reasoning?: string[];
        };
        pathway?: string;
      } | undefined;
      trace.observe('Context loaded', {
        organization: org.name,
        region: region.name,
        regionLandType: region.landType,
        calcLandType: calculation.landType,
        priorLandType: calculation.priorLandType,
        detectedPrimary: rs?.landCoverDecision?.primaryLandType,
        pathway: rs?.pathway,
        calcStatus: calculation.status,
        method: result.method,
        annualTco2e: result.annualSequestrationTco2e,
        aoiHa: result.totalAreaHa,
        subtypeCount: result.breakdown?.length ?? 0,
        hasRemoteSensing: Boolean(result.remoteSensingSummary),
      });
      if (calculation.status !== 'completed') {
        trace.warn('Calculation status is not completed', { status: calculation.status });
      }
      // Surface calc-agent classification reasoning into report trace
      const classReasoning = rs?.landCoverDecision?.reasoning || [];
      classReasoning.slice(0, 8).forEach((line) => {
        trace.thought(`[from calc agent] ${line}`);
      });
      return true;
    });

    const result = calculation.result!;

    // ── 2. Quality gates ────────────────────────────────────────
    await trace.step('quality_gates', 'Run adversarial quality checks on inputs', async () => {
      const issues: string[] = [];
      if (!result.totalAreaHa || result.totalAreaHa <= 0) {
        issues.push('AOI area is missing or zero');
      }
      if (!result.breakdown?.length) {
        issues.push('No subtype breakdown — land mix opaque');
      }
      if (result.annualSequestrationTco2eHigh < result.annualSequestrationTco2eLow) {
        issues.push('Uncertainty bounds inverted');
      }
      const rs = result.remoteSensingSummary as {
        mode?: string;
        wetlandFraction?: number;
        landCoverDecision?: {
          primaryLandType?: string;
          primaryConfidence?: number;
          isMosaic?: boolean;
        };
      } | undefined;
      if (!rs) {
        issues.push('No remote-sensing summary attached');
        trace.warn('Missing RS summary — report will flag weaker provenance');
      } else {
        trace.observe('Remote sensing / land-cover identification present', {
          mode: rs.mode,
          primary: rs.landCoverDecision?.primaryLandType,
          confidence: rs.landCoverDecision?.primaryConfidence,
          isMosaic: rs.landCoverDecision?.isMosaic,
          wetlandFraction: rs.wetlandFraction,
        });
        if (rs.mode && rs.mode !== 'live') {
          issues.push(`RS mode is "${rs.mode}" not live`);
          trace.warn('Non-live remote sensing mode', { mode: rs.mode });
        }
        if (
          rs.landCoverDecision?.primaryLandType === 'wetland' &&
          rs.wetlandFraction != null &&
          rs.wetlandFraction < 0.05
        ) {
          trace.warn('Labeled wetland pathway but very low wetland fraction', {
            wetlandFraction: rs.wetlandFraction,
          });
        }
        if (calculation.landType === 'wetland' && !rs.landCoverDecision) {
          issues.push('Calculation appears wetland-assumed without landCoverDecision — outdated pipeline');
          trace.warn('Legacy wetland-only calculation without multi-class decision');
        }
      }
      if (result.annualSequestrationTco2e <= 0) {
        issues.push('Non-positive annual sequestration');
      }

      const spread =
        result.annualSequestrationTco2e > 0
          ? (result.annualSequestrationTco2eHigh - result.annualSequestrationTco2eLow) /
            result.annualSequestrationTco2e
          : 0;
      if (spread > 1.5) {
        trace.warn('Wide uncertainty band relative to mid estimate', {
          relativeSpread: Number(spread.toFixed(2)),
        });
      }

      trace.decide(
        issues.length
          ? `Proceeding with ${issues.length} quality flag(s) — will surface in caveats`
          : 'Inputs pass screening quality gates',
        { issues }
      );
      return issues;
    });

    // ── 3. Build structured package (granular API / fetch / analyze logs) ──
    const reportPackage = await trace.step(
      'build_package',
      'Assemble site coords, imagery, area/carbon breakdown, charts, computation trail',
      async () => {
        trace.thought(
          'Package must be audit-ready: coordinates, visuals, math steps, charts — not just prose. Streaming each data fetch and analysis step to the client.'
        );
        const pkg = await buildReportPackage({
          org,
          region,
          calculation,
          log: {
            fetch: (label, detail) => trace.fetch(label, detail),
            analyze: (label, detail) => trace.analyze(label, detail),
            apiCall: (method, target, detail) =>
              trace.apiCall(method, target, detail),
            observe: (message, data) => trace.observe(message, data),
            thought: (message, data) => trace.thought(message, data),
          },
        });
        trace.observe('Package assembled', {
          vertexCount: pkg.site.vertices.length,
          hasCentroid: Boolean(pkg.site.centroid),
          locationLabel: pkg.site.locationLabel,
          landTypePanels: pkg.imagery.landTypePanels.length,
          hasSatellite: Boolean(pkg.imagery.satelliteThumbBase64 || pkg.imagery.satelliteThumbUrl),
          hasBasemap: Boolean(pkg.imagery.overviewMapUrl),
          hasClassifiedMap: Boolean(
            pkg.imagery.classifiedMapBase64 || pkg.imagery.classifiedMapUrl
          ),
          computationSteps: pkg.computation.steps.length,
          chartKeys: Object.keys(pkg.charts),
        });
        if (!pkg.site.vertices.length) {
          trace.warn('No polygon vertices — boundary audit weak');
        }
        if (!pkg.imagery.satelliteThumbBase64 && !pkg.imagery.satelliteThumbUrl) {
          trace.warn('No satellite thumbnail — basemap/panels only');
        }
        pkg.imagery.notes.forEach((n) => trace.observe(`Imagery note: ${n}`));
        return pkg;
      }
    );

    // ── 4. Adversarial self-review ───────────────────────────────
    await trace.step(
      'adversarial_review',
      'Self-critique package as a skeptical carbon buyer would',
      async () => {
        const gaps: string[] = [];
        if (!reportPackage.site.centroid) gaps.push('No centroid');
        if (reportPackage.site.vertices.length < 4) gaps.push('Sparse boundary');
        if (reportPackage.remoteSensing?.mode !== 'live') gaps.push('RS not live');
        if (!reportPackage.carbon.bySubtype.length) gaps.push('Empty carbon subtypes');
        // CH₄ not quantified
        gaps.push('CH₄ / net GHG not quantified (screening limitation)');
        gaps.push('No field core calibration');
        gaps.push('Linear multi-year projection ignores disturbance');

        trace.thought(
          'A sophisticated client will reject credit claims from RS + literature alone. Report must say so loudly.'
        );
        trace.decide('Document control remains screening-level', {
          gaps,
          intendedUse: reportPackage.documentControl.intendedUse,
        });
        return gaps;
      }
    );

    // ── 5. Narrative + AI insights ──────────────────────────────
    const bodyMarkdown = packageToMarkdown(reportPackage);
    const locationSubtitle =
      reportPackage.site.locationSubtitle ||
      reportPackage.site.locationLabel ||
      '';
    const baseBody = `Screening estimate for ${region.name}: ${result.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr (range ${result.annualSequestrationTco2eLow.toFixed(2)}–${result.annualSequestrationTco2eHigh.toFixed(2)}) over ${result.totalAreaHa.toFixed(2)} ha AOI.`;
    let title = composeReportTitle('ground', region.name, {
      shortLabel: reportPackage.site.locationLabel || region.name,
      subtitle: locationSubtitle || region.name,
      coordinatesLabel: reportPackage.site.centroid
        ? `${reportPackage.site.centroid.lat.toFixed(3)}°, ${reportPackage.site.centroid.lng.toFixed(3)}°`
        : 'n/a',
      source: (reportPackage.site.locationSource as 'reverse_geocode') || 'user_name',
      confidence:
        (reportPackage.site.locationConfidence as 'high' | 'medium' | 'low') ||
        'low',
    });
    let summary = composeReportSummary(
      {
        shortLabel: reportPackage.site.locationLabel || region.name,
        subtitle: locationSubtitle || region.name,
        coordinatesLabel: '',
        source: 'user_name',
        confidence: 'low',
      },
      baseBody
    );
    let aiInsights = '';
    let generatedBy: 'openai' | 'template' = 'template';

    await trace.step('narrative', 'Draft client narrative and AI insights', async () => {
      trace.observe('Area identity for report subtitle', {
        locationLabel: reportPackage.site.locationLabel,
        locationSubtitle: reportPackage.site.locationSubtitle,
        locationSource: reportPackage.site.locationSource,
        locationConfidence: reportPackage.site.locationConfidence,
      });

      const openai = getClient();
      if (!openai) {
        trace.observe('OpenAI not configured — using deterministic template insights');
        aiInsights = buildTemplateInsights(reportPackage, trace);
        generatedBy = 'template';
        return;
      }

      trace.apiCall('POST', `${env.openaiBaseUrl || 'openai'}/chat/completions`, {
        model: env.openaiModel,
        purpose: 'report title, summary, adversarial client insights',
        temperature: 0.35,
      });
      try {
        const completion = await openai.chat.completions.create({
          model: env.openaiModel,
          temperature: 0.35,
          messages: [
            {
              role: 'system',
              content: `You are a senior NBS / carbon consultant agent. Write for a skeptical institutional client.
Return JSON: { "title"?: string, "summary": string, "aiInsights": string (markdown), "reasoning": string (your internal chain-of-thought for the audit log, 5-10 short bullets) }.
Rules for title/summary:
- The approximate place identity is already known: use site.locationLabel / site.locationSubtitle.
- summary MUST begin with that location phrase so the report is identifiable by place, then the carbon headline.
- title may include the place if not already in the site name.
Be rigorous: methane, permanence, leakage, MRV, what is missing for credits.`,
            },
            {
              role: 'user',
              content: JSON.stringify(
                {
                  site: reportPackage.site,
                  locationHint: {
                    label: reportPackage.site.locationLabel,
                    subtitle: reportPackage.site.locationSubtitle,
                  },
                  carbon: reportPackage.carbon,
                  areaBreakdown: reportPackage.areaBreakdown,
                  remoteSensing: reportPackage.remoteSensing,
                  computationOverview: reportPackage.computation.overview,
                  caveats: reportPackage.caveats,
                  qualityFlags: reportPackage.documentControl,
                  defaultTitle: title,
                  defaultSummary: summary,
                },
                null,
                2
              ),
            },
          ],
          response_format: { type: 'json_object' },
        });

        const raw = completion.choices[0]?.message?.content ?? '{}';
        const parsed = JSON.parse(raw) as {
          title?: string;
          summary?: string;
          aiInsights?: string;
          reasoning?: string;
        };

        if (parsed.reasoning) {
          trace.thought('LLM agent reasoning', { reasoning: parsed.reasoning });
        }
        // Keep the reverse-geocoded place; ignore LLM titles that only echo a stale site name
        const llmTitle = parsed.title?.trim();
        if (llmTitle) {
          const loc = reportPackage.site.locationLabel || '';
          const locCore =
            loc.replace(/^near\s+/i, '').split(',')[0]?.trim() || '';
          const hasPlace =
            !locCore ||
            llmTitle.toLowerCase().includes(locCore.toLowerCase());
          if (hasPlace) title = llmTitle;
        }
        if (parsed.summary?.trim()) {
          summary = composeReportSummary(
            {
              shortLabel: reportPackage.site.locationLabel || region.name,
              subtitle: locationSubtitle || region.name,
              coordinatesLabel: '',
              source: 'user_name',
              confidence: 'low',
            },
            parsed.summary.trim()
          );
        }
        aiInsights = parsed.aiInsights || buildTemplateInsights(reportPackage, trace);
        generatedBy = 'openai';
        trace.observe('LLM narrative ready', {
          titleLen: title.length,
          summaryLen: summary.length,
          insightsLen: aiInsights.length,
        });
      } catch (err) {
        trace.warn('LLM narrative failed — falling back to template', {
          error: err instanceof Error ? err.message : String(err),
        });
        aiInsights = buildTemplateInsights(reportPackage, trace);
        generatedBy = 'template';
      }
    });

    // ── 6. Verify deliverable ───────────────────────────────────
    await trace.step('verify', 'Verify report package completeness before delivery', async () => {
      const checks = [
        { name: 'title', ok: Boolean(title) },
        { name: 'summary', ok: Boolean(summary) },
        { name: 'markdown_body', ok: bodyMarkdown.length > 500 },
        { name: 'coordinates', ok: reportPackage.site.vertices.length > 0 },
        { name: 'area_breakdown', ok: reportPackage.areaBreakdown.length > 0 },
        { name: 'computation_steps', ok: reportPackage.computation.steps.length >= 5 },
        { name: 'charts', ok: Boolean(reportPackage.charts.areaPie && reportPackage.charts.carbonBars) },
        { name: 'caveats', ok: reportPackage.caveats.length > 0 },
        { name: 'client_checklist', ok: reportPackage.clientChecklist.length > 0 },
      ];
      const failed = checks.filter((c) => !c.ok);
      failed.forEach((f) => trace.warn(`Completeness check failed: ${f.name}`));
      if (failed.length) {
        trace.decide('Delivering with completeness warnings', {
          failed: failed.map((f) => f.name),
        });
      } else {
        trace.decide('All completeness checks passed');
      }
      trace.observe('Deliverable inventory', {
        bodyChars: bodyMarkdown.length,
        packageSections: [
          'site',
          'imagery',
          'areaBreakdown',
          'carbon',
          'computation',
          'charts',
          'caveats',
        ],
        generatedBy,
      });
      return checks;
    });

    const reasoningRun = trace.complete(
      `Report ready for ${region.name}: ${result.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr mid-case; agent=${generatedBy}`
    );

    return {
      title,
      summary,
      bodyMarkdown,
      aiInsights,
      generatedBy,
      package: reportPackage,
      reasoningRun,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.fail(`Report agent failed: ${msg}`);
    // Attach partial run on throw via custom property
    const e = err instanceof Error ? err : new Error(msg);
    (e as Error & { reasoningRun?: ReasoningRun }).reasoningRun = trace.snapshot();
    throw e;
  }
}

function buildTemplateInsights(pkg: ReportPackage, trace: AgentTrace): string {
  trace.thought('Composing template insights from package metrics (no LLM)');
  const c = pkg.carbon;
  return `## Client-facing interpretation

**Headline:** ~**${c.annualSequestrationTco2e.toFixed(1)} t CO₂e/yr** mid estimate (range **${c.annualSequestrationTco2eLow.toFixed(1)}–${c.annualSequestrationTco2eHigh.toFixed(1)}**).

### What a sophisticated buyer should demand next
1. Field cores (depth, bulk density, %C) co-located with the AOI  
2. Local CH₄ / net GHG assessment — soil C burial ≠ climate benefit  
3. Permanence / risk analysis (drainage, fire, SLR, land-use change)  
4. Boundary QA against cadastral / project GIS  
5. Comparison of RS subtype mix to on-site ecology  

### What this report already gives you
- Full coordinate list + bbox + GeoJSON  
- Area and carbon breakdown by wetland subtype  
- Transparent step-by-step computation trail  
- Uncertainty ranges from literature rates  
- Agent reasoning log for audit  

_Template insights (OpenAI enrichment when configured)._`;
}
