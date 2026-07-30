import OpenAI from 'openai';
import { env } from '../config/env';
import type { ICalculation } from '../models/Calculation';
import type { IRegion } from '../models/Region';
import type { IOrganization } from '../models/Organization';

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

export function isOpenAiConfigured(): boolean {
  return Boolean(env.openaiApiKey);
}

export interface GeneratedReportContent {
  title: string;
  summary: string;
  bodyMarkdown: string;
  aiInsights: string;
  generatedBy: 'openai' | 'template';
}

export async function generateReportNarrative(input: {
  org: IOrganization;
  region: IRegion;
  calculation: ICalculation;
}): Promise<GeneratedReportContent> {
  const { org, region, calculation } = input;
  const result = calculation.result;
  if (!result) {
    throw new Error('Calculation has no result');
  }

  const dataBlock = {
    organization: org.name,
    region: {
      name: region.name,
      landType: region.landType,
      areaHa: result.totalAreaHa,
      source: region.source,
    },
    annual: {
      tC: result.annualSequestrationTc,
      tC_low: result.annualSequestrationTcLow,
      tC_high: result.annualSequestrationTcHigh,
      tCO2e: result.annualSequestrationTco2e,
      tCO2e_low: result.annualSequestrationTco2eLow,
      tCO2e_high: result.annualSequestrationTco2eHigh,
    },
    projectionYears: result.projectionYears,
    projectedTotalTco2e: result.projectedTotalTco2e,
    breakdown: result.breakdown,
    method: result.method,
    caveats: result.caveats,
    remoteSensing: result.remoteSensingSummary,
  };

  const openai = getClient();
  if (!openai) {
    return templateReport(dataBlock, region.name);
  }

  try {
    const completion = await openai.chat.completions.create({
      model: env.openaiModel,
      temperature: 0.4,
      messages: [
        {
          role: 'system',
          content: `You are an environmental scientist writing screening-level carbon sequestration reports for wetland and other nature-based land types.
Write clear, professional Markdown. Always:
- Present ranges and uncertainty
- Note that estimates are screening-level, not field-validated carbon credits
- Mention methane/net GHG caveats when relevant
- Use metric tonnes (t) for C and CO2e
Return JSON with keys: title, summary, bodyMarkdown, aiInsights`,
        },
        {
          role: 'user',
          content: `Generate a full carbon sequestration report from this data:\n${JSON.stringify(dataBlock, null, 2)}`,
        },
      ],
      response_format: { type: 'json_object' },
    });

    const raw = completion.choices[0]?.message?.content ?? '{}';
    const parsed = JSON.parse(raw) as Partial<GeneratedReportContent>;
    return {
      title: parsed.title || `Carbon Report — ${region.name}`,
      summary: parsed.summary || '',
      bodyMarkdown: parsed.bodyMarkdown || '',
      aiInsights: parsed.aiInsights || '',
      generatedBy: 'openai',
    };
  } catch (err) {
    console.warn('OpenAI report generation failed, using template:', err);
    return templateReport(dataBlock, region.name);
  }
}

function templateReport(
  data: Record<string, unknown>,
  regionName: string
): GeneratedReportContent {
  const annual = data.annual as {
    tC: number;
    tC_low: number;
    tC_high: number;
    tCO2e: number;
    tCO2e_low: number;
    tCO2e_high: number;
  };
  const region = data.region as { name: string; landType: string; areaHa: number };
  const breakdown = data.breakdown as Array<{
    label: string;
    areaHa: number;
    annualSequestrationTc: number;
    rateTcPerHaYr: number;
  }>;
  const caveats = (data.caveats as string[]) || [];
  const years = data.projectionYears as number;
  const projected = data.projectedTotalTco2e as number;

  const tableRows = breakdown
    .map(
      (b) =>
        `| ${b.label} | ${b.areaHa.toFixed(2)} | ${b.rateTcPerHaYr.toFixed(2)} | ${b.annualSequestrationTc.toFixed(2)} |`
    )
    .join('\n');

  const bodyMarkdown = `# Carbon Sequestration Screening Report

## ${regionName}

**Land type:** ${region.landType}  
**Area:** ${region.areaHa.toFixed(2)} ha  
**Method:** ${data.method}

## Executive summary

Estimated annual soil carbon sequestration is **${annual.tC.toFixed(2)} t C/yr**  
(range **${annual.tC_low.toFixed(2)} – ${annual.tC_high.toFixed(2)}** t C/yr),  
or **${annual.tCO2e.toFixed(2)} t CO₂e/yr** (range **${annual.tCO2e_low.toFixed(2)} – ${annual.tCO2e_high.toFixed(2)}**).

Over a **${years}-year** horizon (linear screening projection), cumulative sequestration is approximately **${projected.toFixed(2)} t CO₂e**.

## Breakdown by subtype

| Subtype | Area (ha) | Rate (t C/ha/yr) | Annual (t C/yr) |
|---------|-----------|------------------|-----------------|
${tableRows}

## Caveats & limitations

${caveats.map((c) => `- ${c}`).join('\n')}

## Notes

This report was generated without a live OpenAI key (template mode).  
Configure \`OPENAI_API_KEY\` for richer AI narrative insights.

Conversion factor: 1 t C ≈ 3.67 t CO₂e.
`;

  return {
    title: `Carbon Report — ${regionName}`,
    summary: `Screening estimate: ${annual.tCO2e.toFixed(1)} t CO₂e/yr (${annual.tCO2e_low.toFixed(1)}–${annual.tCO2e_high.toFixed(1)}) for ${region.areaHa.toFixed(1)} ha of ${region.landType}.`,
    bodyMarkdown,
    aiInsights:
      'Template report. Add OPENAI_API_KEY for AI-written executive insights, scenario discussion, and restoration recommendations.',
    generatedBy: 'template',
  };
}
