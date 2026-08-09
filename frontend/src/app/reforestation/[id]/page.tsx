'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { LiveAgentLog } from '@/components/LiveAgentLog';
import { useAuth } from '@/lib/auth';
import {
  api,
  ReforestationProject,
  ReasoningLogEntry,
  ReasoningRun,
} from '@/lib/api';
import { postSse } from '@/lib/sse';

/** Structured package from reforestation report (mirrors carbon report depth) */
interface ReforestPkg {
  generatedAt?: string;
  documentControl?: {
    reportType: string;
    screeningLevel: boolean;
    intendedUse: string;
    notFor: string[];
  };
  site?: {
    name: string;
    areaHa: number;
    climateZone: string;
    primaryCover: string;
    centroid: { lat: number; lng: number } | null;
    bbox: {
      west: number;
      south: number;
      east: number;
      north: number;
    } | null;
    vertices: Array<{ order: number; lat: number; lng: number }>;
  };
  imagery?: {
    overviewMapUrl?: string;
    satelliteThumbBase64?: string;
    satelliteThumbUrl?: string;
    classifiedMapBase64?: string;
    classifiedMapUrl?: string;
    landCoverLegend?: Array<{
      key: string;
      label: string;
      color: string;
      carbonClass: string;
    }>;
    notes?: string[];
  };
  plantableLand?: {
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
  speciesAnalysis?: {
    narrative: string;
    siteClimate: string;
    candidates: Array<{
      name: string;
      slug: string;
      score: number;
      climateFit: string;
      survivalPct: number;
      maxTreesOnPlantable: number;
      recommendedTreesAtCoverage: number;
      landCoverFit: string;
      landCoverNotes?: string[];
      warnings?: string[];
      notes?: string;
      droughtTolerance?: number;
      floodTolerance?: number;
    }>;
    primary: {
      name: string;
      score: number;
      climateFit: string;
      survivalPct: number;
      maxTreesOnPlantable: number;
      notes?: string;
    } | null;
    alternate: {
      name: string;
      score: number;
      climateFit: string;
      survivalPct: number;
      recommendedTreesAtCoverage: number;
      notes?: string;
    } | null;
  };
  planting?: {
    plantableHa: number;
    coveragePct: number;
    plantedHa: number;
    totalTrees: number;
    maxTrees: number;
    utilizationOfMaxPct: number;
    expectedSurvivingTrees: number;
    weightedSurvivalPct: number;
    bySpecies: Array<{
      name: string;
      trees: number;
      expectedSurviving: number;
      survivalPct: number;
      areaHa: number;
      spacingM: number;
      climateFit?: string;
    }>;
  };
  carbon?: {
    annualSequestrationTco2e: number;
    annualLowTco2e: number;
    annualHighTco2e: number;
    cumulativeTco2e: number;
    cumulativeTco2eLow?: number;
    cumulativeTco2eHigh?: number;
    meanAnnualTco2e?: number;
    horizonYears: number;
    survivalAdjustedAnnualTco2e?: number;
    yearly?: Array<{
      year: number;
      annualTco2e: number;
      cumulativeTco2e: number;
      livingFraction: number;
      growthFactor: number;
    }>;
    bySpecies?: Array<{
      name: string;
      areaHa: number;
      annualTco2e: number;
      survivalPct: number;
    }>;
  };
  computation?: {
    overview: string;
    steps: Array<{
      step: number;
      title: string;
      formula: string;
      result: string;
      notes?: string;
      inputs: Record<string, string | number>;
    }>;
  };
  charts?: {
    landClassPie?: {
      title: string;
      slices?: Array<{ label: string; value: number; color: string }>;
    };
    plantableBars?: {
      title: string;
      bars?: Array<{ label: string; value: number; color: string }>;
    };
    speciesScores?: {
      title: string;
      bars?: Array<{ label: string; value: number; color: string }>;
    };
    annualProjection?: {
      title: string;
      series?: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
    };
    cumulativeProjection?: {
      title: string;
      series?: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
    };
  };
  workplan?: Array<{
    phase: number;
    title: string;
    timing: string;
    actions: string[];
  }>;
  risks?: string[];
  nextSteps?: string[];
  caveats?: string[];
  clientChecklist?: string[];
}

export default function ReforestationDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const { organization } = useAuth();
  const canPdf =
    organization?.freeUsage || organization?.features?.exportPdf !== false;
  const [project, setProject] = useState<ReforestationProject | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [liveStatus, setLiveStatus] = useState('');
  const [liveLogs, setLiveLogs] = useState<ReasoningLogEntry[]>([]);
  const [treeOverride, setTreeOverride] = useState('');
  const [coverageOverride, setCoverageOverride] = useState('');
  const [showAudit, setShowAudit] = useState(true);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  async function load() {
    const d = await api.getReforestationProject(id);
    setProject(d.project);
    const runs = d.project.reasoningRuns || [];
    if (runs.length && !selectedRunId) {
      setSelectedRunId(runs[runs.length - 1].runId);
    }
  }

  useEffect(() => {
    load().catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function runFullAnalysis() {
    setBusy(true);
    setError('');
    setLiveLogs([]);
    setLiveStatus('Starting…');
    setShowAudit(true);
    try {
      await postSse(
        `/reforestation/${id}/analyze-stream`,
        {
          coveragePctOverride: coverageOverride
            ? parseFloat(coverageOverride)
            : undefined,
          treeCountOverride: treeOverride
            ? parseInt(treeOverride, 10)
            : undefined,
        },
        {
          onStatus: (d) => setLiveStatus(d.message || 'Working…'),
          onLog: (entry) => {
            setLiveLogs((prev) => [...prev, entry]);
            setLiveStatus(`${entry.phase}: ${entry.level}`);
          },
          onPhase: () =>
            setLiveStatus('Site capacity done — building planting plan…'),
          onComplete: async () => {
            setLiveStatus('Analysis complete');
            await load();
          },
          onError: (d) => setError(d.error || 'Analysis failed'),
        }
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  }

  async function generateReport() {
    setBusy(true);
    setError('');
    setLiveLogs([]);
    setLiveStatus('Generating report…');
    setShowAudit(true);
    try {
      await postSse(`/reforestation/${id}/report-stream`, {}, {
        onStatus: (d) => setLiveStatus(d.message || 'Generating…'),
        onLog: (entry) => {
          setLiveLogs((prev) => [...prev, entry]);
          setLiveStatus(`${entry.phase}: ${entry.level}`);
        },
        onComplete: async () => {
          setLiveStatus('Report ready');
          await load();
        },
        onError: (d) => setError(d.error || 'Report failed'),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Report failed');
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    try {
      const blob = await api.downloadReforestationReportPdf(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `reforestation-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF failed');
    }
  }

  const req = project?.requirements as Record<string, unknown> | undefined;
  const plan = project?.actionPlan as Record<string, unknown> | undefined;
  const report = project?.report as
    | {
        title: string;
        summary: string;
        bodyMarkdown: string;
        package?: ReforestPkg;
        generatedAt?: string;
      }
    | undefined;

  const pkg: ReforestPkg | undefined = report?.package;

  // Prefer package; fall back to requirements/plan for pre-report UX
  const siteSuit = (req?.siteSuitability || {}) as {
    plantableHa?: number;
    plantableFraction?: number;
    nonPlantableHa?: number;
    constraints?: string[];
    landClassBreakdown?: ReforestPkg['plantableLand'] extends { classes: infer C }
      ? C
      : never;
    primaryCover?: string;
    exclusionRules?: string[];
  };
  const capacity = (req?.capacity || {}) as {
    maxTreesTotal?: number;
    recommendedTreesAtCoverage?: number;
    survivingTreesAtRecommended?: number;
  };
  const speciesAnalysis = (req?.speciesAnalysis ||
    pkg?.speciesAnalysis) as ReforestPkg['speciesAnalysis'] | undefined;
  const landClasses =
    pkg?.plantableLand?.classes || siteSuit.landClassBreakdown || [];
  const planting = (pkg?.planting || plan?.planting) as
    | ReforestPkg['planting']
    | undefined;
  const carbon = (pkg?.carbon || plan?.carbon) as ReforestPkg['carbon'] | undefined;
  const workplan = (pkg?.workplan || plan?.workplan || []) as NonNullable<
    ReforestPkg['workplan']
  >;

  const runs: ReasoningRun[] = project?.reasoningRuns || [];
  const activeRun = useMemo(() => {
    if (!runs.length) return null;
    return runs.find((r) => r.runId === selectedRunId) || runs[runs.length - 1];
  }, [runs, selectedRunId]);

  if (!project) {
    return (
      <AppShell>
        <p className="text-slate-500">{error || 'Loading…'}</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Link href="/reforestation" className="text-sm text-emerald-700">
        ← Projects
      </Link>
      <div className="flex flex-wrap justify-between gap-3 mt-1 mb-6">
        <div>
          <h1 className="text-2xl font-bold">
            {report?.title || project.name}
          </h1>
          <p className="text-sm text-slate-500 capitalize">
            {project.status.replace(/_/g, ' ')}
            {project.areaHa != null
              ? ` · ${project.areaHa.toFixed(2)} ha AOI`
              : ''}
            {req?.climateZone ? ` · ${String(req.climateZone)} climate` : ''}
            {pkg?.documentControl?.screeningLevel ? ' · Screening-level' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={runFullAnalysis}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-medium disabled:opacity-50"
          >
            {busy && !liveStatus.toLowerCase().includes('report')
              ? 'Analyzing…'
              : 'Run analysis'}
          </button>
          <button
            type="button"
            disabled={busy || !plan}
            onClick={generateReport}
            className="px-4 py-2 rounded-lg border border-emerald-700 text-emerald-800 text-sm font-medium disabled:opacity-40"
          >
            Generate report
          </button>
          {report && canPdf && (
            <button
              type="button"
              onClick={downloadPdf}
              className="px-4 py-2 rounded-lg bg-emerald-800 text-white text-sm font-medium"
            >
              Download PDF
            </button>
          )}
          {report && !canPdf && (
            <span className="px-4 py-2 rounded-lg bg-slate-100 text-slate-500 text-sm">
              PDF (upgrade to download)
            </span>
          )}
        </div>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {(busy || liveLogs.length > 0) && (
        <div className="mb-6">
          <LiveAgentLog
            entries={liveLogs}
            status={busy ? liveStatus : 'Finished'}
            title="Live analysis audit log"
            live={busy}
          />
        </div>
      )}

      {req && (
        <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 mb-6 flex flex-wrap gap-3 items-end">
          <label className="text-sm">
            Coverage % override
            <input
              type="number"
              min={1}
              max={100}
              value={coverageOverride}
              onChange={(e) => setCoverageOverride(e.target.value)}
              className="mt-1 block w-28 rounded border border-slate-300 px-2 py-1.5 text-sm bg-white"
            />
          </label>
          <label className="text-sm">
            Tree count override
            <input
              type="number"
              min={1}
              value={treeOverride}
              onChange={(e) => setTreeOverride(e.target.value)}
              placeholder={`max ${capacity.maxTreesTotal ?? '—'}`}
              className="mt-1 block w-36 rounded border border-slate-300 px-2 py-1.5 text-sm bg-white"
            />
          </label>
          <p className="text-xs text-slate-500 w-full">
            Optional — applied on next <strong>Run analysis</strong>. Counts are
            capped at max plantable density (wetland/built/water excluded).
          </p>
        </section>
      )}

      {!req && !busy && (
        <p className="text-sm text-slate-500 mb-6">
          Click <strong>Run analysis</strong> to scan land cover, exclude
          non-plantable classes, validate species for climate, and size the
          planting. Steps stream live above.
        </p>
      )}

      <div className="space-y-8 max-w-5xl">
        {/* Screening banner when report exists */}
        {pkg?.documentControl && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <strong>Screening-level document.</strong>{' '}
            {pkg.documentControl.intendedUse}
            {pkg.documentControl.notFor?.length ? (
              <ul className="mt-2 list-disc pl-5 text-xs">
                {pkg.documentControl.notFor.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        {(report?.summary || (plan && String(plan.summary))) && (
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">
              Executive summary
            </h2>
            <p className="text-slate-800">
              {report?.summary || String(plan?.summary || '')}
            </p>
            {speciesAnalysis?.narrative && (
              <p className="text-sm text-slate-600 mt-3">
                {speciesAnalysis.narrative}
              </p>
            )}
          </div>
        )}

        {/* KPI strip */}
        {(req || planting) && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                label: 'Plantable ha',
                value: (
                  pkg?.plantableLand?.plantableHa ??
                  siteSuit.plantableHa ??
                  0
                ).toFixed(2),
                sub: `${(
                  ((pkg?.plantableLand?.plantableFraction ??
                    siteSuit.plantableFraction ??
                    0) as number) * 100
                ).toFixed(1)}% of AOI`,
              },
              {
                label: 'Max trees',
                value: (
                  planting?.maxTrees ??
                  capacity.maxTreesTotal ??
                  0
                ).toLocaleString(),
                sub: 'at min spacing on plantable only',
              },
              {
                label: 'Plan / surviving',
                value: planting
                  ? `${planting.totalTrees.toLocaleString()} / ${planting.expectedSurvivingTrees?.toLocaleString?.() ?? '—'}`
                  : (capacity.recommendedTreesAtCoverage ?? 0).toLocaleString(),
                sub: planting
                  ? `~${planting.weightedSurvivalPct ?? '—'}% climate-adj survival`
                  : 'recommended at coverage',
              },
              {
                label: 'Mean t CO₂e / yr',
                value:
                  carbon?.meanAnnualTco2e?.toFixed(1) ??
                  carbon?.annualSequestrationTco2e?.toFixed(1) ??
                  '—',
                sub: carbon
                  ? `${carbon.horizonYears}-yr cum ${carbon.cumulativeTco2e?.toFixed(0) ?? '—'} (growth model)`
                  : 'run analysis',
              },
            ].map((k) => (
              <div
                key={k.label}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="text-xs text-slate-500">{k.label}</div>
                <div className="text-2xl font-semibold text-slate-900 mt-1 truncate">
                  {k.value}
                </div>
                <div className="text-xs text-slate-500">{k.sub}</div>
              </div>
            ))}
          </div>
        )}

        {/* 1. Site */}
        {(req || pkg?.site) && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-lg">1. Site identity & coordinates</h2>
            <div className="grid sm:grid-cols-2 gap-2 text-sm">
              <KV k="Name" v={project.name} />
              <KV
                k="Climate zone"
                v={String(
                  pkg?.site?.climateZone || req?.climateZone || '—'
                )}
              />
              <KV
                k="Primary cover"
                v={String(
                  pkg?.site?.primaryCover || siteSuit.primaryCover || '—'
                )}
              />
              <KV
                k="Centroid"
                v={
                  (pkg?.site?.centroid ||
                    (req?.aoi as { centroid?: { lat: number; lng: number } })
                      ?.centroid)
                    ? `${(
                        pkg?.site?.centroid ||
                        (req?.aoi as { centroid: { lat: number; lng: number } })
                          .centroid
                      ).lat.toFixed(5)}, ${(
                        pkg?.site?.centroid ||
                        (req?.aoi as { centroid: { lat: number; lng: number } })
                          .centroid
                      ).lng.toFixed(5)}`
                    : '—'
                }
              />
              <KV
                k="AOI area"
                v={`${(pkg?.site?.areaHa ?? project.areaHa ?? 0).toFixed(2)} ha`}
              />
              <KV
                k="Non-plantable"
                v={`${(
                  pkg?.plantableLand?.nonPlantableHa ??
                  siteSuit.nonPlantableHa ??
                  0
                ).toFixed(2)} ha`}
              />
            </div>
            {(pkg?.site?.vertices?.length ||
              (req?.aoi as { vertices?: unknown[] })?.vertices) && (
              <div className="overflow-auto max-h-40 border border-slate-100 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 sticky top-0">
                    <tr>
                      <th className="text-left p-2">#</th>
                      <th className="text-left p-2">Latitude</th>
                      <th className="text-left p-2">Longitude</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      pkg?.site?.vertices ||
                      (
                        req?.aoi as {
                          vertices: Array<{
                            order: number;
                            lat: number;
                            lng: number;
                          }>;
                        }
                      )?.vertices ||
                      []
                    ).map((v) => (
                      <tr key={v.order} className="border-t border-slate-50">
                        <td className="p-2">{v.order}</td>
                        <td className="p-2 font-mono">{v.lat.toFixed(6)}</td>
                        <td className="p-2 font-mono">{v.lng.toFixed(6)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* 2. Land classes plantable */}
        {landClasses.length > 0 && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-lg">
              2. Land classes — what can be planted
            </h2>
            <p className="text-sm text-slate-600">
              You cannot plant across the whole AOI. Built and open water are{' '}
              <strong>not plantable</strong>. Wetland is excluded for dryland
              plantation species (mangrove programs only use a partial wet share).
            </p>
            <div className="grid lg:grid-cols-2 gap-6">
              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th className="p-2">Class</th>
                      <th className="p-2">AOI ha</th>
                      <th className="p-2">Plantable ha</th>
                      <th className="p-2">OK?</th>
                    </tr>
                  </thead>
                  <tbody>
                    {landClasses.map((c) => (
                      <tr key={c.key} className="border-t border-slate-100">
                        <td className="p-2">
                          <span
                            className="inline-block w-2.5 h-2.5 rounded-sm mr-2"
                            style={{ background: c.color }}
                          />
                          {c.label}
                          <div className="text-[10px] text-slate-400 max-w-[12rem]">
                            {c.notes}
                          </div>
                        </td>
                        <td className="p-2">{c.areaHa.toFixed(2)}</td>
                        <td className="p-2 font-medium">
                          {c.plantableHa.toFixed(2)}
                        </td>
                        <td className="p-2">
                          <span
                            className={`text-xs px-1.5 py-0.5 rounded ${
                              c.plantable
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {c.plantable ? 'Yes' : 'No'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PieChart
                title="AOI land-cover mix"
                slices={landClasses.map((c) => ({
                  label: c.label,
                  value: c.areaHa,
                  color: c.color,
                }))}
              />
            </div>
            {(pkg?.plantableLand?.exclusionRules || siteSuit.exclusionRules)
              ?.length ? (
              <div>
                <div className="text-sm font-medium mb-1">Exclusion rules</div>
                <ul className="text-xs text-slate-600 list-disc pl-5 space-y-0.5">
                  {(
                    pkg?.plantableLand?.exclusionRules ||
                    siteSuit.exclusionRules ||
                    []
                  ).map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {(pkg?.plantableLand?.constraints || siteSuit.constraints)?.length ? (
              <ul className="text-sm list-disc pl-5 text-amber-900">
                {(
                  pkg?.plantableLand?.constraints ||
                  siteSuit.constraints ||
                  []
                ).map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : null}
          </section>
        )}

        {/* Imagery */}
        {pkg?.imagery &&
          (pkg.imagery.classifiedMapBase64 ||
            pkg.imagery.classifiedMapUrl ||
            pkg.imagery.satelliteThumbBase64) && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">
                3. Classified land-cover map
              </h2>
              {(pkg.imagery.classifiedMapBase64 ||
                pkg.imagery.classifiedMapUrl) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    pkg.imagery.classifiedMapBase64 ||
                    pkg.imagery.classifiedMapUrl
                  }
                  alt="Classified land cover"
                  className="w-full max-w-2xl rounded-lg border border-slate-200 bg-slate-100 mx-auto"
                />
              )}
              <div className="grid lg:grid-cols-2 gap-4">
                {pkg.imagery.overviewMapUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={pkg.imagery.overviewMapUrl}
                    alt="Basemap"
                    className="w-full rounded-lg border border-slate-200"
                  />
                )}
                {(pkg.imagery.satelliteThumbBase64 ||
                  pkg.imagery.satelliteThumbUrl) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={
                      pkg.imagery.satelliteThumbBase64 ||
                      pkg.imagery.satelliteThumbUrl
                    }
                    alt="Satellite"
                    className="w-full rounded-lg border border-slate-200"
                  />
                )}
              </div>
              {pkg.imagery.landCoverLegend &&
                pkg.imagery.landCoverLegend.length > 0 && (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {pkg.imagery.landCoverLegend.map((l) => (
                      <div
                        key={l.key}
                        className="flex items-center gap-2 text-sm border border-slate-100 rounded-lg px-2 py-1.5"
                      >
                        <span
                          className="w-4 h-4 rounded shrink-0 border border-black/10"
                          style={{ background: l.color }}
                        />
                        <span>
                          <span className="font-medium">{l.label}</span>
                          <span className="text-xs text-slate-500 block">
                            → {l.carbonClass}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
            </section>
          )}

        {/* Species analysis */}
        {speciesAnalysis && (
          <section className="rounded-xl border border-emerald-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-lg">
              4. Climate validation & suggested species
            </h2>
            <p className="text-sm text-slate-600">
              Site climate: <strong>{speciesAnalysis.siteClimate}</strong>. Species
              are scored for climate fit, land-cover fit, and expected establishment
              survival.
            </p>
            <div className="grid md:grid-cols-2 gap-3">
              {speciesAnalysis.primary && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4">
                  <div className="text-xs uppercase text-emerald-800 font-semibold">
                    Primary suggestion
                  </div>
                  <div className="text-lg font-semibold mt-1">
                    {speciesAnalysis.primary.name}
                  </div>
                  <div className="text-sm text-slate-700 mt-2 space-y-1">
                    <div>
                      Score{' '}
                      <strong>{speciesAnalysis.primary.score}/100</strong> ·
                      climate{' '}
                      <strong>{speciesAnalysis.primary.climateFit}</strong>
                    </div>
                    <div>
                      Expected survival{' '}
                      <strong>~{speciesAnalysis.primary.survivalPct}%</strong>
                    </div>
                    <div>
                      Max trees on plantable ~{' '}
                      {Number(
                        speciesAnalysis.primary.maxTreesOnPlantable
                      ).toLocaleString()}
                    </div>
                    {speciesAnalysis.primary.notes && (
                      <div className="text-xs text-slate-500">
                        {speciesAnalysis.primary.notes}
                      </div>
                    )}
                  </div>
                </div>
              )}
              {speciesAnalysis.alternate && (
                <div className="rounded-lg border border-sky-200 bg-sky-50/50 p-4">
                  <div className="text-xs uppercase text-sky-800 font-semibold">
                    Comparison alternative
                  </div>
                  <div className="text-lg font-semibold mt-1">
                    {speciesAnalysis.alternate.name}
                  </div>
                  <div className="text-sm text-slate-700 mt-2 space-y-1">
                    <div>
                      Score{' '}
                      <strong>{speciesAnalysis.alternate.score}/100</strong> ·
                      climate{' '}
                      <strong>{speciesAnalysis.alternate.climateFit}</strong>
                    </div>
                    <div>
                      Expected survival{' '}
                      <strong>~{speciesAnalysis.alternate.survivalPct}%</strong>
                    </div>
                    <div>
                      At coverage ~{' '}
                      {Number(
                        speciesAnalysis.alternate.recommendedTreesAtCoverage
                      ).toLocaleString()}{' '}
                      trees
                    </div>
                    {speciesAnalysis.alternate.notes && (
                      <div className="text-xs text-slate-500">
                        {speciesAnalysis.alternate.notes}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            {speciesAnalysis.candidates?.length > 0 && (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-slate-500">
                      <tr>
                        <th className="p-2">Species</th>
                        <th className="p-2">Score</th>
                        <th className="p-2">Climate</th>
                        <th className="p-2">Survival</th>
                        <th className="p-2">Max trees</th>
                        <th className="p-2">Land fit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {speciesAnalysis.candidates.map((c) => (
                        <tr key={c.slug} className="border-t border-slate-100">
                          <td className="p-2 font-medium">{c.name}</td>
                          <td className="p-2">{c.score}</td>
                          <td className="p-2 capitalize">{c.climateFit}</td>
                          <td className="p-2">~{c.survivalPct}%</td>
                          <td className="p-2">
                            {c.maxTreesOnPlantable.toLocaleString()}
                          </td>
                          <td className="p-2 capitalize">{c.landCoverFit}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <BarChart
                  title="Species fit scores"
                  bars={speciesAnalysis.candidates.slice(0, 5).map((c, i) => ({
                    label: c.name.split(' ')[0],
                    value: c.score,
                    color: ['#059669', '#2563eb', '#d97706', '#7c3aed', '#64748b'][
                      i % 5
                    ],
                  }))}
                />
              </>
            )}
          </section>
        )}

        {/* Planting plan */}
        {planting && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-lg">5. Planting plan & stocking</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-slate-500">
                  <tr>
                    <th className="p-2">Species</th>
                    <th className="p-2">Trees</th>
                    <th className="p-2">Surviving</th>
                    <th className="p-2">Survival</th>
                    <th className="p-2">Area ha</th>
                    <th className="p-2">Spacing</th>
                    <th className="p-2">Climate</th>
                  </tr>
                </thead>
                <tbody>
                  {planting.bySpecies?.map((s) => (
                    <tr key={s.name} className="border-t border-slate-100">
                      <td className="p-2">{s.name}</td>
                      <td className="p-2">{s.trees.toLocaleString()}</td>
                      <td className="p-2">
                        {(s.expectedSurviving ?? 0).toLocaleString()}
                      </td>
                      <td className="p-2">~{s.survivalPct ?? '—'}%</td>
                      <td className="p-2">{s.areaHa.toFixed(2)}</td>
                      <td className="p-2">{s.spacingM} m</td>
                      <td className="p-2 capitalize">{s.climateFit || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">
              Utilization of max density: {planting.utilizationOfMaxPct}% · Planted{' '}
              {planting.plantedHa.toFixed(2)} ha ({planting.coveragePct}% of
              plantable)
            </p>
          </section>
        )}

        {/* Carbon over time — growth × survival */}
        {carbon && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-lg">
              6. Carbon capture over time
            </h2>
            <p className="text-sm text-slate-600">
              Yearly sequestration follows species growth curves (slow early
              years → mature rate over establishment) and climate-adjusted
              survival. Cumulative is the sum of yearly capture — not a flat
              rate × years.
            </p>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Stat
                label="Mature-rate annual"
                value={carbon.annualSequestrationTco2e.toFixed(1)}
                sub={`${carbon.annualLowTco2e.toFixed(1)}–${carbon.annualHighTco2e.toFixed(1)} t CO₂e/yr ref`}
              />
              <Stat
                label="Mean annual (model)"
                value={
                  carbon.meanAnnualTco2e != null
                    ? carbon.meanAnnualTco2e.toFixed(1)
                    : '—'
                }
                sub="t CO₂e / yr over horizon"
              />
              <Stat
                label={`${carbon.horizonYears}-yr cumulative`}
                value={carbon.cumulativeTco2e.toFixed(0)}
                sub={
                  carbon.cumulativeTco2eLow != null
                    ? `${carbon.cumulativeTco2eLow.toFixed(0)}–${carbon.cumulativeTco2eHigh?.toFixed(0) ?? '—'} t CO₂e`
                    : 't CO₂e growth model'
                }
              />
              <Stat
                label="Establishment survival"
                value={
                  planting?.weightedSurvivalPct != null
                    ? `~${planting.weightedSurvivalPct}%`
                    : '—'
                }
                sub={
                  planting?.expectedSurvivingTrees != null
                    ? `${planting.expectedSurvivingTrees.toLocaleString()} trees`
                    : undefined
                }
              />
            </div>
            <div className="grid lg:grid-cols-2 gap-6">
              {(pkg?.charts?.cumulativeProjection?.series ||
                carbon.yearly) && (
                <LineChart
                  title={
                    pkg?.charts?.cumulativeProjection?.title ||
                    'Cumulative t CO₂e (growth × survival)'
                  }
                  series={
                    pkg?.charts?.cumulativeProjection?.series ||
                    (carbon.yearly || []).map((y) => ({
                      x: y.year,
                      y: y.cumulativeTco2e,
                    }))
                  }
                  color="#059669"
                />
              )}
              {(pkg?.charts?.annualProjection?.series || carbon.yearly) && (
                <LineChart
                  title={
                    pkg?.charts?.annualProjection?.title ||
                    'Annual t CO₂e / yr (growth × survival)'
                  }
                  series={
                    pkg?.charts?.annualProjection?.series ||
                    (carbon.yearly || []).map((y) => ({
                      x: y.year,
                      y: y.annualTco2e,
                    }))
                  }
                  color="#2563eb"
                />
              )}
            </div>
            {carbon.yearly && carbon.yearly.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th className="p-2">Year</th>
                      <th className="p-2">Annual t CO₂e</th>
                      <th className="p-2">Cumulative</th>
                      <th className="p-2">Living %</th>
                      <th className="p-2">Growth factor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {carbon.yearly
                      .filter(
                        (y) =>
                          y.year === 0 ||
                          y.year === 1 ||
                          y.year === 5 ||
                          y.year === 10 ||
                          y.year === carbon.horizonYears ||
                          (y.year > 0 && y.year % 5 === 0)
                      )
                      .filter(
                        (y, i, arr) =>
                          arr.findIndex((z) => z.year === y.year) === i
                      )
                      .map((y) => (
                        <tr key={y.year} className="border-t border-slate-100">
                          <td className="p-2 font-medium">{y.year}</td>
                          <td className="p-2">{y.annualTco2e.toFixed(1)}</td>
                          <td className="p-2 font-medium">
                            {y.cumulativeTco2e.toFixed(0)}
                          </td>
                          <td className="p-2">
                            {(y.livingFraction * 100).toFixed(0)}%
                          </td>
                          <td className="p-2">{y.growthFactor.toFixed(2)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Computation */}
        {pkg?.computation && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-lg">7. Detailed computation</h2>
            <p className="text-sm text-slate-600">{pkg.computation.overview}</p>
            <ol className="space-y-4">
              {pkg.computation.steps.map((s) => (
                <li
                  key={s.step}
                  className="border border-slate-100 rounded-lg p-4"
                >
                  <div className="font-medium text-emerald-900">
                    Step {s.step}: {s.title}
                  </div>
                  <code className="text-xs block mt-1 bg-slate-50 p-2 rounded overflow-x-auto">
                    {s.formula}
                  </code>
                  <div className="text-sm mt-2">
                    <strong>Result:</strong> {s.result}
                  </div>
                  {s.notes && (
                    <div className="text-xs text-slate-500 mt-1">{s.notes}</div>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Workplan */}
        {workplan.length > 0 && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="font-semibold text-lg">8. Workplan</h2>
            {workplan.map((w) => (
              <div
                key={w.phase}
                className="border border-slate-100 rounded-lg p-3 text-sm"
              >
                <div className="font-medium">
                  Phase {w.phase}: {w.title}{' '}
                  <span className="text-slate-400 font-normal">({w.timing})</span>
                </div>
                <ul className="list-disc pl-5 mt-1 text-slate-600">
                  {w.actions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        )}

        {/* Caveats */}
        {(pkg?.caveats || pkg?.clientChecklist) && (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="font-semibold text-lg">9. Caveats & client checklist</h2>
            {pkg.caveats && (
              <ul className="text-sm list-disc pl-5 space-y-1">
                {pkg.caveats.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
            {pkg.clientChecklist && (
              <ul className="text-sm space-y-1">
                {pkg.clientChecklist.map((c) => (
                  <li key={c} className="flex gap-2">
                    <span>☐</span>
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Audit log durable */}
        <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-lg text-indigo-950">
                Agent audit log
              </h2>
              <p className="text-xs text-indigo-800/80">
                Live steps stream while analysis runs. Completed runs are stored
                with this project.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAudit(!showAudit)}
              className="text-sm px-3 py-1 rounded-lg border border-indigo-200 bg-white"
            >
              {showAudit ? 'Collapse' : 'Expand'}
            </button>
          </div>
          {runs.length === 0 ? (
            <p className="text-sm text-indigo-900/70">
              No agent runs yet. Click <strong>Run analysis</strong>.
            </p>
          ) : (
            showAudit && (
              <>
                <div className="flex flex-wrap gap-2">
                  {[...runs].reverse().map((run) => (
                    <button
                      key={run.runId}
                      type="button"
                      onClick={() => setSelectedRunId(run.runId)}
                      className={`text-xs px-2.5 py-1 rounded-full border ${
                        activeRun?.runId === run.runId
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-white border-indigo-200 text-indigo-900'
                      }`}
                    >
                      {run.agent} · {run.status} ·{' '}
                      {new Date(run.startedAt).toLocaleString()}
                    </button>
                  ))}
                </div>
                {activeRun && (
                  <LiveAgentLog
                    entries={activeRun.entries || []}
                    status={activeRun.status}
                    title={`${activeRun.agent} · stored run`}
                    live={false}
                  />
                )}
              </>
            )
          )}
        </section>

        {report?.bodyMarkdown && (
          <details className="rounded-xl border border-slate-200 bg-white p-5">
            <summary className="font-medium cursor-pointer">
              Full markdown body
            </summary>
            <pre className="mt-3 whitespace-pre-wrap font-sans text-sm text-slate-800">
              {report.bodyMarkdown}
            </pre>
          </details>
        )}
      </div>
    </AppShell>
  );
}

function KV({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-50 py-1">
      <span className="text-slate-500">{k}</span>
      <span className="text-right font-medium text-slate-900">{v}</span>
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-lg font-semibold truncate" title={value}>
        {value}
      </div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function PieChart({
  title,
  slices,
}: {
  title: string;
  slices: Array<{ label: string; value: number; color: string }>;
}) {
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  let acc = 0;
  const grad = slices
    .map((sl) => {
      const start = (acc / total) * 360;
      acc += sl.value;
      const end = (acc / total) * 360;
      return `${sl.color} ${start}deg ${end}deg`;
    })
    .join(', ');

  return (
    <div>
      <div className="text-sm font-medium mb-2">{title}</div>
      <div className="flex items-center gap-4">
        <div
          className="w-36 h-36 rounded-full shrink-0 border border-slate-100"
          style={{ background: `conic-gradient(${grad})` }}
        />
        <ul className="text-xs space-y-1">
          {slices.map((sl) => (
            <li key={sl.label} className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-sm"
                style={{ background: sl.color }}
              />
              {sl.label}{' '}
              <span className="text-slate-400">
                {sl.value.toFixed(1)} ha (
                {((sl.value / total) * 100).toFixed(0)}%)
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function BarChart({
  title,
  bars,
}: {
  title: string;
  bars: Array<{ label: string; value: number; color: string }>;
}) {
  const max = Math.max(...bars.map((b) => b.value), 1);
  return (
    <div>
      <div className="text-sm font-medium mb-2">{title}</div>
      <div className="space-y-2">
        {bars.map((b) => (
          <div key={b.label} className="flex items-center gap-2 text-xs">
            <div className="w-20 truncate text-slate-600" title={b.label}>
              {b.label}
            </div>
            <div className="flex-1 h-4 bg-slate-100 rounded overflow-hidden">
              <div
                className="h-full rounded"
                style={{
                  width: `${(b.value / max) * 100}%`,
                  background: b.color,
                }}
              />
            </div>
            <div className="w-10 text-right font-medium">{b.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LineChart({
  title,
  series,
  color = '#059669',
}: {
  title: string;
  series: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
  color?: string;
}) {
  if (!series.length) return null;
  const maxY = Math.max(...series.map((p) => p.yHigh ?? p.y), 1);
  const maxX = Math.max(...series.map((p) => p.x), 1);
  const w = 400;
  const h = 140;
  const padL = 36;
  const padR = 12;
  const padT = 12;
  const padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const toX = (x: number) => padL + (x / maxX) * plotW;
  const toY = (y: number) => padT + plotH - (y / maxY) * plotH;

  const pts = series.map((p) => `${toX(p.x)},${toY(p.y)}`).join(' ');

  // Uncertainty band path
  let band: string | null = null;
  if (series.some((p) => p.yLow != null)) {
    const top = series.map((p) => `${toX(p.x)},${toY(p.yHigh ?? p.y)}`).join(' ');
    const bot = [...series]
      .reverse()
      .map((p) => `${toX(p.x)},${toY(p.yLow ?? p.y)}`)
      .join(' ');
    band = `${top} ${bot}`;
  }

  return (
    <div>
      <div className="text-sm font-medium mb-2">{title}</div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-40 border border-slate-100 rounded-lg bg-slate-50"
      >
        {/* axes */}
        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={padT + plotH}
          stroke="#cbd5e1"
        />
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke="#cbd5e1"
        />
        {band && (
          <polygon points={band} fill={color} opacity={0.15} />
        )}
        <polyline fill="none" stroke={color} strokeWidth="2" points={pts} />
        <text
          x={padL + plotW / 2}
          y={h - 4}
          textAnchor="middle"
          className="fill-slate-400"
          fontSize="9"
        >
          Year
        </text>
        <text
          x={4}
          y={padT + 8}
          className="fill-slate-400"
          fontSize="8"
        >
          {maxY >= 1000 ? `${(maxY / 1000).toFixed(1)}k` : maxY.toFixed(0)}
        </text>
      </svg>
      <div className="text-xs text-slate-500 mt-1">
        End (yr {series[series.length - 1]?.x}):{' '}
        {series[series.length - 1]?.y.toFixed(1)}
      </div>
    </div>
  );
}
