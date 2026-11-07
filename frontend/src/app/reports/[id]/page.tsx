'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { BarChart, LineChart, PieChart } from '@/components/charts';
import { LiveAgentLog } from '@/components/LiveAgentLog';
import { useAuth } from '@/lib/auth';
import { api, Report, ReasoningLogEntry, ReasoningRun } from '@/lib/api';
import { postSse } from '@/lib/sse';

/** Structured package returned with client-grade reports */
interface ReportPackage {
  generatedAt: string;
  documentControl?: {
    reportType: string;
    screeningLevel: boolean;
    intendedUse: string;
    notFor: string[];
  };
  site: {
    name: string;
    landType: string;
    source: string;
    areaHaDeclared: number;
    areaHaFromGeometry: number;
    centroid: { lat: number; lng: number } | null;
    bbox: { west: number; south: number; east: number; north: number } | null;
    vertices: Array<{ order: number; lat: number; lng: number }>;
    geoJson?: unknown;
    locationLabel?: string;
    locationSubtitle?: string;
    locationConfidence?: string;
    locationSource?: string;
  };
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
    landTypePanels: Array<{
      subtype: string;
      label: string;
      color: string;
      areaHa: number;
      sharePct: number;
      visualNote: string;
    }>;
    notes: string[];
  };
  remoteSensing?: {
    mode: string;
    wetlandFraction?: number;
    features?: Record<string, unknown>;
    notes?: string[];
  };
  areaBreakdown: Array<{
    subtype: string;
    label: string;
    color: string;
    areaHa: number;
    shareOfEffectiveWetlandPct: number;
    rateTcPerHaYr: number;
    rateLow: number;
    rateHigh: number;
  }>;
  carbon: {
    annualSequestrationTc: number;
    annualSequestrationTcLow: number;
    annualSequestrationTcHigh: number;
    annualSequestrationTco2e: number;
    annualSequestrationTco2eLow: number;
    annualSequestrationTco2eHigh: number;
    projectionYears: number;
    projectedTotalTco2e: number;
    conversionFactorCtoCo2e: number;
    method: string;
    bySubtype: Array<{
      label: string;
      color: string;
      annualTc: number;
      annualTcLow: number;
      annualTcHigh: number;
      annualTco2e: number;
      notes?: string;
    }>;
  };
  computation: {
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
  charts: {
    areaPie: {
      slices?: Array<{ label: string; value: number; color: string }>;
      title: string;
      unit?: string;
    };
    carbonBars: {
      bars?: Array<{ label: string; value: number; color: string; low?: number; high?: number }>;
      title: string;
      unit?: string;
      xAxis?: { label: string; unit?: string; min?: number; max?: number };
      yAxis?: { label: string; unit?: string; min?: number; max?: number };
    };
    cumulativeProjection: {
      series?: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
      title: string;
      unit?: string;
      xAxis?: { label: string; unit?: string; min?: number; max?: number };
      yAxis?: { label: string; unit?: string; min?: number; max?: number };
    };
  };
  caveats: string[];
  clientChecklist: string[];
}

type ReportWithPackage = Report & { package?: ReportPackage };

export default function ReportDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const { organization } = useAuth();
  const canPdf = organization?.freeUsage || organization?.features?.exportPdf !== false;
  const [report, setReport] = useState<ReportWithPackage | null>(null);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showReasoning, setShowReasoning] = useState(true);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [liveLogs, setLiveLogs] = useState<ReasoningLogEntry[]>([]);
  const [liveStatus, setLiveStatus] = useState('');
  const [regenerating, setRegenerating] = useState(false);

  useEffect(() => {
    api.getReport(id).then((d) => {
      const r = d.report as ReportWithPackage;
      setReport(r);
      setTitle(r.title);
      setSummary(r.summary);
      setBody(r.bodyMarkdown);
      const runs = r.reasoningRuns || [];
      if (runs.length) setSelectedRunId(runs[runs.length - 1].runId);
    });
  }, [id]);

  const activeRun: ReasoningRun | null = useMemo(() => {
    const runs = report?.reasoningRuns || [];
    if (!runs.length) return null;
    if (selectedRunId) {
      return runs.find((r) => r.runId === selectedRunId) || runs[runs.length - 1];
    }
    return runs[runs.length - 1];
  }, [report, selectedRunId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { report: updated } = await api.updateReport(id, {
        title,
        summary,
        bodyMarkdown: body,
      });
      setReport(updated as ReportWithPackage);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setBusy(false);
    }
  }

  async function regenerate() {
    setBusy(true);
    setRegenerating(true);
    setError('');
    setLiveLogs([]);
    setLiveStatus('Regenerating report…');
    setShowReasoning(true);
    try {
      await postSse(`/reports/${id}/regenerate-stream`, {}, {
        onStatus: (d) => setLiveStatus(d.message || 'Agent working…'),
        onLog: (entry) => {
          setLiveLogs((prev) => [...prev, entry]);
          setLiveStatus(`${entry.phase} · ${entry.level}`);
        },
        onComplete: async () => {
          setLiveStatus('Report ready');
          const d = await api.getReport(id);
          const r = d.report as ReportWithPackage;
          setReport(r);
          setTitle(r.title);
          setSummary(r.summary);
          setBody(r.bodyMarkdown);
          const runs = r.reasoningRuns || [];
          if (runs.length) setSelectedRunId(runs[runs.length - 1].runId);
        },
        onError: (d) => setError(d.error || 'Regenerate failed'),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Regenerate failed');
      setLiveStatus('Failed');
    } finally {
      setBusy(false);
      setRegenerating(false);
    }
  }

  async function downloadPdf() {
    try {
      const blob = await api.downloadReportPdf(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `carbon-report-${id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF failed');
    }
  }

  const pkg = report?.package;

  if (!report) {
    return (
      <AppShell>
        <p className="text-slate-500">Loading…</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Link href="/reports" className="text-sm text-brand-700">
        ← Reports
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3 mt-1 mb-6">
        <div>
          <h1 className="text-2xl font-bold">{report.title}</h1>
          {(pkg?.site?.locationSubtitle || pkg?.site?.locationLabel) && (
            <p className="text-sm text-brand-800 font-medium mt-0.5">
              {pkg.site.locationSubtitle || pkg.site.locationLabel}
            </p>
          )}
          <p className="text-sm text-slate-500">
            Version {report.currentVersion} · {report.status}
            {pkg?.documentControl?.screeningLevel ? ' · Screening-level' : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setEditing(!editing)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
          >
            {editing ? 'Cancel edit' : 'Edit narrative'}
          </button>
          <button
            onClick={regenerate}
            disabled={busy}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
          >
            {regenerating ? 'Regenerating…' : 'Regenerate full package'}
          </button>
          {canPdf ? (
            <button
              onClick={downloadPdf}
              className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm"
            >
              Download PDF
            </button>
          ) : (
            <span
              className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-500 text-sm"
              title="Upgrade to download PDF"
            >
              PDF (upgrade)
            </span>
          )}
        </div>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
      )}

      {(regenerating || liveLogs.length > 0) && (
        <div className="mb-6">
          <LiveAgentLog
            entries={liveLogs}
            live={regenerating}
            status={liveStatus}
            title="carbon-report-agent · regenerate"
          />
        </div>
      )}

      {editing ? (
        <form onSubmit={save} className="space-y-4 max-w-3xl">
          <label className="block text-sm">
            Title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm">
            Summary
            <textarea
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm">
            Body (Markdown)
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={18}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium"
          >
            {busy ? 'Saving…' : 'Save new version'}
          </button>
        </form>
      ) : (
        <div className="space-y-8 max-w-5xl">
          {/* Summary + KPIs */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <strong>Screening-level document.</strong>{' '}
            {pkg?.documentControl?.intendedUse ||
              'For prioritization and planning only — not carbon credit issuance.'}
            {pkg?.documentControl?.notFor?.length ? (
              <ul className="mt-2 list-disc pl-5 text-xs">
                {pkg.documentControl.notFor.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-2">
              Executive summary
            </h2>
            <p className="text-slate-800">{report.summary}</p>
          </div>

          {/* Agent reasoning log */}
          <section className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-lg text-indigo-950">
                  Agent reasoning log
                </h2>
                <p className="text-xs text-indigo-800/80">
                  Durable audit trail — stored with this report and on the project
                  (region). Survives regenerations as an append-only history.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowReasoning(!showReasoning)}
                className="text-sm px-3 py-1 rounded-lg border border-indigo-200 bg-white"
              >
                {showReasoning ? 'Collapse' : 'Expand'}
              </button>
            </div>

            {(report.reasoningRuns?.length || 0) === 0 ? (
              <p className="text-sm text-indigo-900/70">
                No agent runs yet. Click <strong>Regenerate full package</strong> to
                produce a traced run.
              </p>
            ) : (
              showReasoning && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {[...(report.reasoningRuns || [])].reverse().map((run) => (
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
                        {run.status} · {new Date(run.startedAt).toLocaleString()}
                        {run.metrics
                          ? ` · ${run.metrics.entryCount} steps`
                          : ''}
                      </button>
                    ))}
                  </div>
                  {activeRun && <ReasoningRunView run={activeRun} />}
                </>
              )
            )}
          </section>

          {pkg?.carbon && (
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  label: 't CO₂e / yr',
                  value: pkg.carbon.annualSequestrationTco2e.toFixed(1),
                  sub: `${pkg.carbon.annualSequestrationTco2eLow.toFixed(1)}–${pkg.carbon.annualSequestrationTco2eHigh.toFixed(1)}`,
                },
                {
                  label: 't C / yr',
                  value: pkg.carbon.annualSequestrationTc.toFixed(1),
                  sub: `${pkg.carbon.annualSequestrationTcLow.toFixed(1)}–${pkg.carbon.annualSequestrationTcHigh.toFixed(1)}`,
                },
                {
                  label: `${pkg.carbon.projectionYears}-yr total`,
                  value: pkg.carbon.projectedTotalTco2e.toFixed(0),
                  sub: 't CO₂e (linear)',
                },
                {
                  label: 'AOI area',
                  value: pkg.site.areaHaDeclared.toFixed(1),
                  sub: 'ha',
                },
              ].map((k) => (
                <div
                  key={k.label}
                  className="rounded-xl border border-slate-200 bg-white p-4"
                >
                  <div className="text-xs text-slate-500">{k.label}</div>
                  <div className="text-2xl font-semibold text-slate-900 mt-1">{k.value}</div>
                  <div className="text-xs text-slate-500">{k.sub}</div>
                </div>
              ))}
            </div>
          )}

          {/* Site coordinates */}
          {pkg?.site && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">1. Site identity & coordinates</h2>
              <div className="grid sm:grid-cols-2 gap-2 text-sm">
                <KV k="Name" v={pkg.site.name} />
                {pkg.site.locationLabel && (
                  <KV k="Approximate area" v={pkg.site.locationLabel} />
                )}
                {pkg.site.locationSubtitle &&
                  pkg.site.locationSubtitle !== pkg.site.locationLabel && (
                    <KV k="Location detail" v={pkg.site.locationSubtitle} />
                  )}
                <KV k="Land type" v={pkg.site.landType} />
                <KV k="Source" v={pkg.site.source} />
                <KV
                  k="Centroid"
                  v={
                    pkg.site.centroid
                      ? `${pkg.site.centroid.lat.toFixed(6)}, ${pkg.site.centroid.lng.toFixed(6)}`
                      : '—'
                  }
                />
                <KV
                  k="BBox W/S/E/N"
                  v={
                    pkg.site.bbox
                      ? `${pkg.site.bbox.west.toFixed(5)} / ${pkg.site.bbox.south.toFixed(5)} / ${pkg.site.bbox.east.toFixed(5)} / ${pkg.site.bbox.north.toFixed(5)}`
                      : '—'
                  }
                />
                <KV k="Geometry area" v={`${pkg.site.areaHaFromGeometry.toFixed(4)} ha`} />
              </div>
              <div className="overflow-auto max-h-48 border border-slate-100 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 sticky top-0">
                    <tr>
                      <th className="text-left p-2">#</th>
                      <th className="text-left p-2">Latitude</th>
                      <th className="text-left p-2">Longitude</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pkg.site.vertices.map((v) => (
                      <tr key={v.order} className="border-t border-slate-50">
                        <td className="p-2">{v.order}</td>
                        <td className="p-2 font-mono">{v.lat.toFixed(6)}</td>
                        <td className="p-2 font-mono">{v.lng.toFixed(6)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <AoiSketch vertices={pkg.site.vertices} centroid={pkg.site.centroid} />
            </section>
          )}

          {/* Classified map + legend */}
          {pkg?.imagery && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">
                2. Classified land-cover map
              </h2>
              <p className="text-sm text-slate-600">
                Pixel colors show which parts of the AOI were identified as water,
                trees, flooded vegetation (wetland), crops, built area, etc. (Dynamic
                World mode class, 2023–2025).
              </p>
              {(pkg.imagery.classifiedMapBase64 || pkg.imagery.classifiedMapUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={
                    pkg.imagery.classifiedMapBase64 || pkg.imagery.classifiedMapUrl
                  }
                  alt="Classified land cover map"
                  className="w-full max-w-2xl rounded-lg border border-slate-200 bg-slate-100 mx-auto"
                />
              ) : (
                <p className="text-sm text-slate-400">
                  Classified map not available — regenerate the report after GEE is live.
                </p>
              )}
              {pkg.imagery.landCoverLegend && pkg.imagery.landCoverLegend.length > 0 && (
                <div>
                  <div className="text-sm font-medium mb-2">Legend</div>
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
                </div>
              )}
            </section>
          )}

          {/* True-color + allocation panels */}
          {pkg?.imagery && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">
                3. Satellite true-color & carbon panels
              </h2>
              <div className="grid lg:grid-cols-2 gap-4">
                {pkg.imagery.overviewMapUrl && (
                  <div>
                    <div className="text-sm font-medium mb-1">Basemap (centroid)</div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pkg.imagery.overviewMapUrl}
                      alt="AOI basemap"
                      className="w-full rounded-lg border border-slate-200 bg-slate-100"
                    />
                  </div>
                )}
                {(pkg.imagery.satelliteThumbBase64 || pkg.imagery.satelliteThumbUrl) && (
                  <div>
                    <div className="text-sm font-medium mb-1">
                      Sentinel-2 true-color (GEE)
                    </div>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        pkg.imagery.satelliteThumbBase64 || pkg.imagery.satelliteThumbUrl
                      }
                      alt="Satellite thumbnail"
                      className="w-full rounded-lg border border-slate-200 bg-slate-100"
                    />
                  </div>
                )}
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {pkg.imagery.landTypePanels.map((p) => (
                  <div
                    key={p.subtype}
                    className="rounded-lg border border-slate-100 p-3 flex gap-3"
                  >
                    <div
                      className="w-12 h-12 rounded-md shrink-0"
                      style={{ background: p.color }}
                      title={p.label}
                    />
                    <div className="text-sm">
                      <div className="font-medium">{p.label}</div>
                      <div className="text-slate-600">
                        {p.areaHa.toFixed(2)} ha · {p.sharePct}%
                      </div>
                      <div className="text-xs text-slate-500 mt-1">{p.visualNote}</div>
                    </div>
                  </div>
                ))}
              </div>
              <ul className="text-xs text-slate-500 list-disc pl-5">
                {pkg.imagery.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </section>
          )}

          {/* Area + pie */}
          {pkg?.areaBreakdown && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">3. Area breakdown</h2>
              <div className="grid lg:grid-cols-2 gap-6 items-start">
                <div className="overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-left text-slate-500">
                      <tr>
                        <th className="p-2">Subtype</th>
                        <th className="p-2">ha</th>
                        <th className="p-2">%</th>
                        <th className="p-2">Rate</th>
                        <th className="p-2">Range</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pkg.areaBreakdown.map((b) => (
                        <tr key={b.subtype} className="border-t border-slate-100">
                          <td className="p-2">
                            <span
                              className="inline-block w-2.5 h-2.5 rounded-sm mr-2"
                              style={{ background: b.color }}
                            />
                            {b.label}
                          </td>
                          <td className="p-2">{b.areaHa.toFixed(2)}</td>
                          <td className="p-2">{b.shareOfEffectiveWetlandPct}%</td>
                          <td className="p-2">{b.rateTcPerHaYr}</td>
                          <td className="p-2 text-slate-500">
                            {b.rateLow}–{b.rateHigh}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PieChart
                  title={pkg.charts.areaPie.title}
                  slices={pkg.charts.areaPie.slices || []}
                  unit={pkg.charts.areaPie.unit || 'ha'}
                />
              </div>
            </section>
          )}

          {/* Carbon + charts */}
          {pkg?.carbon && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">4. Carbon capture details</h2>
              <p className="text-sm text-slate-500">Method: {pkg.carbon.method}</p>
              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-slate-500">
                    <tr>
                      <th className="p-2">Subtype</th>
                      <th className="p-2">t C/yr</th>
                      <th className="p-2">Range t C/yr</th>
                      <th className="p-2">t CO₂e/yr</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pkg.carbon.bySubtype.map((b) => (
                      <tr key={b.label} className="border-t border-slate-100">
                        <td className="p-2">
                          <span
                            className="inline-block w-2.5 h-2.5 rounded-sm mr-2"
                            style={{ background: b.color }}
                          />
                          {b.label}
                        </td>
                        <td className="p-2">{b.annualTc.toFixed(3)}</td>
                        <td className="p-2 text-slate-500">
                          {b.annualTcLow.toFixed(3)}–{b.annualTcHigh.toFixed(3)}
                        </td>
                        <td className="p-2 font-medium">{b.annualTco2e.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <BarChart
                title={pkg.charts.carbonBars.title}
                bars={pkg.charts.carbonBars.bars || []}
                unit={pkg.charts.carbonBars.unit || 't CO₂e/yr'}
                xAxis={
                  pkg.charts.carbonBars.xAxis || { label: 'Land subtype' }
                }
                yAxis={
                  pkg.charts.carbonBars.yAxis || {
                    label: 'Annual sequestration',
                    unit: 't CO₂e/yr',
                    min: 0,
                  }
                }
              />
              <LineChart
                title={pkg.charts.cumulativeProjection.title}
                series={pkg.charts.cumulativeProjection.series || []}
                unit={pkg.charts.cumulativeProjection.unit || 't CO₂e'}
                xAxis={
                  pkg.charts.cumulativeProjection.xAxis || {
                    label: 'Year',
                    unit: 'yr',
                    min: 0,
                  }
                }
                yAxis={
                  pkg.charts.cumulativeProjection.yAxis || {
                    label: 'Cumulative sequestration',
                    unit: 't CO₂e',
                    min: 0,
                  }
                }
              />
            </section>
          )}

          {/* Computation */}
          {pkg?.computation && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <h2 className="font-semibold text-lg">5. Detailed computation</h2>
              <p className="text-sm text-slate-600">{pkg.computation.overview}</p>
              <ol className="space-y-4">
                {pkg.computation.steps.map((s) => (
                  <li key={s.step} className="border border-slate-100 rounded-lg p-4">
                    <div className="font-medium text-brand-900">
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
                    <details className="mt-2 text-xs text-slate-500">
                      <summary className="cursor-pointer">Inputs</summary>
                      <pre className="mt-1 bg-slate-50 p-2 rounded overflow-x-auto">
                        {JSON.stringify(s.inputs, null, 2)}
                      </pre>
                    </details>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {pkg?.remoteSensing && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-2 text-sm">
              <h2 className="font-semibold text-lg">6. Remote sensing provenance</h2>
              <KV k="Mode" v={pkg.remoteSensing.mode} />
              <KV
                k="Wetland fraction"
                v={String(pkg.remoteSensing.wetlandFraction ?? '—')}
              />
              <pre className="text-xs bg-slate-50 p-3 rounded overflow-x-auto">
                {JSON.stringify(pkg.remoteSensing.features ?? {}, null, 2)}
              </pre>
            </section>
          )}

          {pkg && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h2 className="font-semibold text-lg">7. Caveats & client checklist</h2>
              <ul className="text-sm list-disc pl-5 space-y-1">
                {pkg.caveats.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <ul className="text-sm space-y-1">
                {pkg.clientChecklist.map((c) => (
                  <li key={c} className="flex gap-2">
                    <span>☐</span>
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {report.aiInsights && (
            <div className="rounded-xl border border-brand-100 bg-brand-50 p-5">
              <h2 className="text-sm font-semibold text-brand-800 uppercase tracking-wide mb-2">
                AI insights
              </h2>
              <pre className="text-sm text-slate-800 whitespace-pre-wrap font-sans">
                {report.aiInsights}
              </pre>
            </div>
          )}

          <details className="rounded-xl border border-slate-200 bg-white p-5">
            <summary className="font-medium cursor-pointer">Full markdown body</summary>
            <pre className="mt-3 whitespace-pre-wrap font-sans text-sm text-slate-800">
              {report.bodyMarkdown}
            </pre>
          </details>

          {report.versions && report.versions.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="font-semibold mb-2">Version history</h2>
              <ul className="text-sm space-y-1 text-slate-600">
                {[...report.versions].reverse().map((v) => (
                  <li key={v.version}>
                    v{v.version} · {v.generatedBy} ·{' '}
                    {new Date(v.createdAt).toLocaleString()}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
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

function ReasoningRunView({ run }: { run: ReasoningRun }) {
  const levelColor: Record<string, string> = {
    thought: 'bg-violet-100 text-violet-800',
    action: 'bg-sky-100 text-sky-800',
    observation: 'bg-emerald-100 text-emerald-800',
    decision: 'bg-amber-100 text-amber-900',
    warning: 'bg-orange-100 text-orange-900',
    error: 'bg-red-100 text-red-800',
    result: 'bg-brand-100 text-brand-900',
  };

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
        <div className="bg-white rounded-lg border border-indigo-100 p-2">
          <div className="text-slate-500">Agent</div>
          <div className="font-medium">{run.agent}</div>
        </div>
        <div className="bg-white rounded-lg border border-indigo-100 p-2">
          <div className="text-slate-500">Status</div>
          <div className="font-medium capitalize">{run.status}</div>
        </div>
        <div className="bg-white rounded-lg border border-indigo-100 p-2">
          <div className="text-slate-500">Duration</div>
          <div className="font-medium">
            {run.metrics
              ? `${(run.metrics.totalDurationMs / 1000).toFixed(1)}s`
              : '—'}
          </div>
        </div>
        <div className="bg-white rounded-lg border border-indigo-100 p-2">
          <div className="text-slate-500">Warnings / errors</div>
          <div className="font-medium">
            {run.metrics
              ? `${run.metrics.warningCount} / ${run.metrics.errorCount}`
              : '—'}
          </div>
        </div>
      </div>
      <p className="text-sm text-indigo-950">
        <strong>Goal:</strong> {run.goal}
      </p>
      {run.summary && (
        <p className="text-sm text-slate-700">
          <strong>Summary:</strong> {run.summary}
        </p>
      )}
      <ol className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
        {run.entries.map((e, i) => (
          <li
            key={e.id}
            className="bg-white border border-indigo-100 rounded-lg p-3 text-sm"
          >
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span className="text-xs text-slate-400 font-mono">#{i + 1}</span>
              <span
                className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded ${
                  levelColor[e.level] || 'bg-slate-100 text-slate-700'
                }`}
              >
                {e.level}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                {e.phase}
              </span>
              <span className="text-[10px] text-slate-400 ml-auto">
                {new Date(e.ts).toLocaleTimeString()}
                {e.durationMs != null ? ` · ${e.durationMs}ms` : ''}
              </span>
            </div>
            <div className="text-slate-800">{e.message}</div>
            {e.data && Object.keys(e.data).length > 0 && (
              <details className="mt-1">
                <summary className="text-xs text-slate-500 cursor-pointer">
                  Data
                </summary>
                <pre className="text-[10px] bg-slate-50 p-2 rounded mt-1 overflow-x-auto">
                  {JSON.stringify(e.data, null, 2)}
                </pre>
              </details>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function AoiSketch({
  vertices,
  centroid,
}: {
  vertices: Array<{ lat: number; lng: number }>;
  centroid: { lat: number; lng: number } | null;
}) {
  const path = useMemo(() => {
    if (vertices.length < 3) return '';
    const lats = vertices.map((v) => v.lat);
    const lngs = vertices.map((v) => v.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const dLat = Math.max(maxLat - minLat, 1e-9);
    const dLng = Math.max(maxLng - minLng, 1e-9);
    const w = 400;
    const h = 240;
    const pad = 0.08;
    const pts = vertices.map((v) => {
      const x = ((v.lng - minLng) / dLng) * (1 - 2 * pad) * w + pad * w;
      const y = h - (((v.lat - minLat) / dLat) * (1 - 2 * pad) * h + pad * h);
      return `${x},${y}`;
    });
    let c = '';
    if (centroid) {
      const cx = ((centroid.lng - minLng) / dLng) * (1 - 2 * pad) * w + pad * w;
      const cy = h - (((centroid.lat - minLat) / dLat) * (1 - 2 * pad) * h + pad * h);
      c = `<circle cx="${cx}" cy="${cy}" r="4" fill="#dc2626" />`;
    }
    return { d: pts.join(' '), c, w, h };
  }, [vertices, centroid]);

  if (!path || typeof path === 'string') {
    return <p className="text-sm text-slate-400">No polygon sketch</p>;
  }

  return (
    <svg
      viewBox={`0 0 ${path.w} ${path.h}`}
      className="w-full max-w-lg border border-slate-200 rounded-lg bg-slate-50"
    >
      <polygon
        points={path.d}
        fill="#bbf7d0"
        stroke="#047857"
        strokeWidth="2"
      />
      <g dangerouslySetInnerHTML={{ __html: path.c }} />
    </svg>
  );
}


