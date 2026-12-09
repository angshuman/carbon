'use client';

/**
 * Ground carbon single-page workspace (mirrors reforestation/[id]):
 * map → analyze (live agent) → review numbers → generate report — no page hops.
 */

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { LiveAgentLog } from '@/components/LiveAgentLog';
import { useAuth } from '@/lib/auth';
import {
  api,
  Calculation,
  Region,
  ReasoningLogEntry,
} from '@/lib/api';
import type { DrawnGeometry } from '@/components/MapDraw';
import { postSse } from '@/lib/sse';

const MapDraw = dynamic(() => import('@/components/MapDraw'), { ssr: false });

type RowEdit = {
  subtype: string;
  label: string;
  areaHa: number;
  rateTcPerHaYr: number;
  rateLow: number;
  rateHigh: number;
  justification: string;
};

type ReviewMap = {
  classifiedMapBase64?: string;
  classifiedMapUrl?: string;
  satelliteThumbBase64?: string;
  landCoverLegend?: Array<{
    key: string;
    label: string;
    color: string;
    carbonClass: string;
  }>;
} | null;

export default function RegionDetailPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const id = params.id as string;
  const { organization } = useAuth();
  const canPdf =
    organization?.freeUsage || organization?.features?.exportPdf !== false;

  const [region, setRegion] = useState<Region | null>(null);
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [activeCalcId, setActiveCalcId] = useState<string | null>(
    searchParams.get('calc')
  );
  const [calc, setCalc] = useState<Calculation | null>(null);
  const [map, setMap] = useState<ReviewMap>(null);
  const [rows, setRows] = useState<RowEdit[]>([]);
  const [reviewNotes, setReviewNotes] = useState('');
  const [canEdit, setCanEdit] = useState(true);
  const [policy, setPolicy] = useState('');
  const [years, setYears] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [liveLogs, setLiveLogs] = useState<ReasoningLogEntry[]>([]);
  const [liveStatus, setLiveStatus] = useState('');
  const [mode, setMode] = useState<'idle' | 'analyzing' | 'reporting'>('idle');
  const [readyReport, setReadyReport] = useState<{
    id: string;
    title: string;
    summary: string;
  } | null>(null);
  const [aoiStale, setAoiStale] = useState(false);
  const [aoiSaving, setAoiSaving] = useState(false);

  const loadRegion = useCallback(async () => {
    const d = await api.getRegion(id);
    setRegion(d.region);
  }, [id]);

  const loadCalcs = useCallback(async () => {
    const d = await api.listCalculations(id);
    setCalcs(d.calculations);
    return d.calculations;
  }, [id]);

  const loadReview = useCallback(async (calcId: string) => {
    const data = await api.getCalculationReview(calcId);
    setCalc(data.calculation);
    setActiveCalcId(calcId);
    setMap(data.review.map);
    setCanEdit(data.review.canEdit);
    setReviewNotes(data.review.reviewNotes || '');
    setPolicy(data.review.policy?.guidance || '');
    const src = data.review.currentResult || data.calculation.result;
    setRows(
      (src?.breakdown || []).map((b) => ({
        subtype: b.subtype,
        label: b.label,
        areaHa: b.areaHa,
        rateTcPerHaYr: b.rateTcPerHaYr,
        rateLow: b.rateLow,
        rateHigh: b.rateHigh,
        justification: '',
      }))
    );
  }, []);

  useEffect(() => {
    loadRegion().catch((e) => setError(e.message));
    loadCalcs()
      .then((list) => {
        const preferred =
          searchParams.get('calc') ||
          list.find((c) => c.status === 'completed')?._id ||
          list[0]?._id;
        if (preferred) {
          return loadReview(preferred).catch((e) =>
            setError(e instanceof Error ? e.message : 'Failed to load results')
          );
        }
      })
      .catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const previewTotals = useMemo(() => {
    let tC = 0;
    let tCLow = 0;
    let tCHigh = 0;
    for (const r of rows) {
      tC += r.areaHa * r.rateTcPerHaYr;
      tCLow += r.areaHa * r.rateLow;
      tCHigh += r.areaHa * r.rateHigh;
    }
    return {
      tCO2e: tC * 3.67,
      tCO2eLow: tCLow * 3.67,
      tCO2eHigh: tCHigh * 3.67,
    };
  }, [rows]);

  function updateRow(subtype: string, patch: Partial<RowEdit>) {
    setRows((prev) =>
      prev.map((r) => (r.subtype === subtype ? { ...r, ...patch } : r))
    );
  }

  async function runCalc() {
    setBusy(true);
    setMode('analyzing');
    setError('');
    setMessage('');
    setReadyReport(null);
    setLiveLogs([]);
    setLiveStatus('Starting land-cover analysis…');
    let calculationId = '';

    try {
      await postSse(
        '/calculations',
        {
          regionId: id,
          projectionYears: years,
          includeMethaneNote: true,
          stream: true,
        },
        {
          onStatus: (d) => {
            setLiveStatus(d.message || 'Working…');
            if (d.calculationId) calculationId = String(d.calculationId);
          },
          onLog: (entry) => {
            setLiveLogs((prev) => [...prev, entry]);
            setLiveStatus(`${entry.phase}: ${entry.level}`);
          },
          onComplete: async (data) => {
            const c = data.calculation as Calculation | undefined;
            const nextId =
              (c && c._id != null ? String(c._id) : '') || calculationId;
            setLiveStatus('Analysis complete');
            setAoiStale(false);
            setMessage('Results ready — review numbers below, then generate report.');
            await loadRegion().catch(() => undefined);
            const list = await loadCalcs().catch(() => [] as Calculation[]);
            const pick = nextId || list.find((x) => x.status === 'completed')?._id;
            if (pick) {
              try {
                await loadReview(pick);
              } catch (e) {
                setError(
                  e instanceof Error ? e.message : 'Could not load analysis results'
                );
              }
            }
          },
          onError: (d) => setError(d.error || 'Calculation failed'),
        }
      );
      // Stream ended without complete — still try to load by id
      if (calculationId && !calc) {
        try {
          await loadReview(calculationId);
          await loadCalcs();
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      if (calculationId) {
        try {
          await loadReview(calculationId);
          await loadCalcs();
          setMessage('Analysis finished — results loaded.');
        } catch {
          setError(err instanceof Error ? err.message : 'Calculation failed');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Calculation failed');
      }
    } finally {
      setBusy(false);
      setMode('idle');
    }
  }

  async function applyAdjustments() {
    if (!activeCalcId || !calc?.result) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const baseline = new Map(
        (calc.result.breakdown || []).map((b) => [b.subtype, b])
      );
      const edits = rows
        .map((r) => {
          const orig = baseline.get(r.subtype);
          if (!orig) return null;
          const changed =
            Math.abs(orig.areaHa - r.areaHa) > 1e-6 ||
            Math.abs(orig.rateTcPerHaYr - r.rateTcPerHaYr) > 1e-9 ||
            Math.abs(orig.rateLow - r.rateLow) > 1e-9 ||
            Math.abs(orig.rateHigh - r.rateHigh) > 1e-9;
          if (!changed) return null;
          return {
            subtype: r.subtype,
            areaHa: r.areaHa,
            rateTcPerHaYr: r.rateTcPerHaYr,
            rateLow: r.rateLow,
            rateHigh: r.rateHigh,
            justification: r.justification || undefined,
          };
        })
        .filter(Boolean) as Array<{
        subtype: string;
        areaHa: number;
        rateTcPerHaYr: number;
        rateLow: number;
        rateHigh: number;
        justification?: string;
      }>;

      if (!edits.length) {
        setError('Change at least one area or rate before applying.');
        return;
      }
      const res = await api.applyCalculationAdjustments(activeCalcId, {
        edits,
        reviewNotes: reviewNotes || undefined,
      });
      setMessage(res.message);
      await loadReview(activeCalcId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Apply failed');
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!activeCalcId) return;
    setBusy(true);
    setError('');
    try {
      await api.resetCalculationAdjustments(activeCalcId);
      setMessage('Reset to remote-sensing baseline.');
      await loadReview(activeCalcId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!activeCalcId) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.approveCalculation(
        activeCalcId,
        reviewNotes || undefined
      );
      setMessage(res.message);
      await loadReview(activeCalcId);
      await loadCalcs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approve failed');
    } finally {
      setBusy(false);
    }
  }

  async function persistAoi(geometry: DrawnGeometry | null) {
    if (!geometry) return;
    setAoiSaving(true);
    setError('');
    try {
      const { region: updated } = await api.updateRegion(id, { geometry });
      const previousName = region?.name;
      setRegion(updated);
      setReadyReport(null);
      setAoiStale(true);
      setMessage(
        updated.name && previousName && updated.name !== previousName
          ? `AOI moved to ${updated.name}. Run analysis again for this boundary.`
          : 'AOI updated. Run analysis again for this boundary.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save AOI');
    } finally {
      setAoiSaving(false);
    }
  }

  async function generateReport() {
    if (aoiStale) {
      setError('Run analysis on the updated AOI before generating a report.');
      return;
    }
    if (!activeCalcId) {
      setError('Run an analysis first.');
      return;
    }
    if (calc?.reviewStatus !== 'approved') {
      setError('Approve the analysis before generating a report.');
      return;
    }
    setBusy(true);
    setMode('reporting');
    setError('');
    setMessage('');
    setReadyReport(null);
    setLiveLogs([]);
    setLiveStatus('Starting carbon report agent…');
    try {
      await postSse(
        '/reports/stream',
        { calculationId: activeCalcId, useAi: true },
        {
          onStatus: (d) => setLiveStatus((d.message as string) || 'Agent working…'),
          onLog: (entry) => {
            setLiveLogs((prev) => [...prev, entry]);
            const kind =
              entry.data &&
              typeof entry.data === 'object' &&
              'kind' in entry.data
                ? String((entry.data as { kind?: string }).kind)
                : '';
            setLiveStatus(
              kind
                ? `${kind}: ${entry.message.slice(0, 80)}`
                : `${entry.phase} · ${entry.level}`
            );
          },
          onComplete: (d) => {
            const report = d.report as
              | { _id?: string; title?: string; summary?: string }
              | undefined;
            const reportId = (d.reportId as string) || report?._id || '';
            setLiveStatus('Report ready');
            setMessage('Report ready on this page.');
            if (reportId) {
              setReadyReport({
                id: reportId,
                title: (d.title as string) || report?.title || 'Report',
                summary: (d.summary as string) || report?.summary || '',
              });
            }
          },
          onError: (d) => setError(d.error || 'Report failed'),
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report failed');
      setLiveStatus('Failed');
    } finally {
      setBusy(false);
      setMode('idle');
    }
  }

  async function downloadPdf() {
    if (!readyReport?.id) return;
    try {
      const blob = await api.downloadReportPdf(readyReport.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `carbon-report-${readyReport.id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF failed');
    }
  }

  if (!region && !error) {
    return (
      <AppShell>
        <p className="text-slate-500">Loading site…</p>
      </AppShell>
    );
  }

  if (!region) {
    return (
      <AppShell>
        <p className="text-red-600">{error}</p>
      </AppShell>
    );
  }

  const center: [number, number] = region.center?.coordinates
    ? [region.center.coordinates[1], region.center.coordinates[0]]
    : [20, 0];

  const reviewStatus = calc?.reviewStatus || 'pending_review';
  const approved = reviewStatus === 'approved';

  return (
    <AppShell>
      <Link href="/regions" className="text-sm text-brand-700">
        ← Sites
      </Link>
      <div className="flex flex-wrap justify-between gap-3 mt-1 mb-6">
        <div>
          <h1 className="text-2xl font-bold">
            {aoiStale ? region.name : readyReport?.title || region.name}
          </h1>
          <p className="text-sm text-slate-500">
            {region.landType}
            {region.areaHa != null ? ` · ${region.areaHa.toFixed(2)} ha` : ''}
            {calc?.landType ? ` · detected ${calc.landType}` : ''}
            {calc
              ? ` · review ${reviewStatus.replace(/_/g, ' ')}`
              : ' · no analysis yet'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={runCalc}
            className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-50"
          >
            {mode === 'analyzing' ? 'Analyzing…' : 'Run analysis'}
          </button>
          <button
            type="button"
            disabled={busy || aoiStale || !calc || !approved}
            onClick={generateReport}
            className="px-4 py-2 rounded-lg border border-brand-700 text-brand-800 text-sm font-medium disabled:opacity-40"
            title={
              aoiStale
                ? 'Run analysis on the updated AOI first'
                : !approved
                  ? 'Approve the analysis before generating a report'
                  : undefined
            }
          >
            {mode === 'reporting' ? 'Generating…' : 'Generate report'}
          </button>
          {readyReport && canPdf && (
            <button
              type="button"
              onClick={downloadPdf}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium"
            >
              Download PDF
            </button>
          )}
          {readyReport && (
            <Link
              href={`/reports/${readyReport.id}`}
              className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium"
            >
              Full report page →
            </Link>
          )}
        </div>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      {message && (
        <p className="mb-4 text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}

      {/* Live agent log — always on this page */}
      {(busy || liveLogs.length > 0) && (
        <div className="mb-6">
          <LiveAgentLog
            entries={liveLogs}
            status={busy ? liveStatus : 'Finished'}
            title={
              mode === 'reporting' || liveStatus.toLowerCase().includes('report')
                ? 'carbon-report-agent'
                : 'carbon-calculation-agent'
            }
            live={busy}
          />
        </div>
      )}

      {readyReport && (
        <section className="mb-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800 mb-1">
            Report ready
          </div>
          <div className="font-semibold text-emerald-950">{readyReport.title}</div>
          {readyReport.summary && (
            <p className="text-sm text-emerald-900/80 mt-1">{readyReport.summary}</p>
          )}
        </section>
      )}

      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold mb-2">Site map</h2>
            <p className="text-xs text-slate-500 mb-2">
              Drawing a new polygon or rectangle replaces the saved AOI
              {aoiSaving ? ' — saving…' : ''}.
            </p>
            <MapDraw
              center={center}
              zoom={10}
              existingGeometry={region.geometry as DrawnGeometry}
              onGeometryChange={(geom) => {
                void persistAoi(geom);
              }}
              height="300px"
              enableSearch
              searchPlaceholder="Search place to re-frame map…"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold mb-2">Analysis settings</h2>
            <label className="block text-sm mb-3">
              Projection years
              <input
                type="number"
                min={1}
                max={200}
                value={years}
                onChange={(e) => setYears(parseInt(e.target.value, 10))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <p className="text-xs text-slate-500">
              Live GEE identifies land cover, then carbon rates are applied. Review
              and approve on this page — no separate review screen.
            </p>
          </div>

          {calcs.length > 1 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="font-semibold mb-2">Prior runs</h2>
              <ul className="space-y-2 text-sm">
                {calcs.map((c) => (
                  <li key={c._id}>
                    <button
                      type="button"
                      onClick={() => loadReview(c._id).catch((e) => setError(e.message))}
                      className={`w-full text-left rounded-lg border px-3 py-2 ${
                        c._id === activeCalcId
                          ? 'border-brand-400 bg-brand-50'
                          : 'border-slate-100 hover:bg-slate-50'
                      }`}
                    >
                      <span className="capitalize font-medium">{c.status}</span>
                      {c.result && (
                        <span className="text-slate-600">
                          {' '}
                          · {c.result.annualSequestrationTco2e.toFixed(1)} t CO₂e/yr
                        </span>
                      )}
                      <span className="block text-[11px] text-slate-400 capitalize">
                        {c.reviewStatus?.replace(/_/g, ' ') || '—'}
                        {c.createdAt
                          ? ` · ${new Date(c.createdAt).toLocaleString()}`
                          : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="space-y-4">
          {!calc ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-slate-500 text-sm">
              Run analysis to detect land cover and estimate carbon. Results, map
              QA, and report generation all stay here.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">Results</h2>
                  <span className="text-xs capitalize px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                    {reviewStatus.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Stat
                    label="Annual sequestration"
                    value={`${calc.result?.annualSequestrationTco2e.toFixed(2) ?? '—'} t CO₂e/yr`}
                    sub={
                      calc.result
                        ? `${calc.result.annualSequestrationTco2eLow.toFixed(1)}–${calc.result.annualSequestrationTco2eHigh.toFixed(1)}`
                        : undefined
                    }
                  />
                  <Stat
                    label="Live edit preview"
                    value={`${previewTotals.tCO2e.toFixed(2)} t CO₂e/yr`}
                    sub={`${previewTotals.tCO2eLow.toFixed(1)}–${previewTotals.tCO2eHigh.toFixed(1)}`}
                  />
                  <Stat
                    label="AOI"
                    value={`${calc.result?.totalAreaHa.toFixed(2) ?? '—'} ha`}
                  />
                  <Stat
                    label="Detected cover"
                    value={calc.landType}
                    sub={
                      calc.priorLandType && calc.priorLandType !== calc.landType
                        ? `prior ${calc.priorLandType}`
                        : undefined
                    }
                  />
                </div>
                {policy && (
                  <p className="text-xs text-slate-500 border-t border-slate-100 pt-2">
                    {policy}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h2 className="font-semibold">Classified land-cover map</h2>
                {map?.classifiedMapBase64 || map?.classifiedMapUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={map.classifiedMapBase64 || map.classifiedMapUrl}
                    alt="Classified land cover"
                    className="w-full rounded-lg border border-slate-100 bg-slate-50"
                  />
                ) : (
                  <p className="text-sm text-slate-400">
                    Map not cached yet — numbers below are still valid.
                  </p>
                )}
                {map?.landCoverLegend && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {map.landCoverLegend.map((l) => (
                      <div key={l.key} className="flex items-center gap-1.5 text-xs">
                        <span
                          className="w-3.5 h-3.5 rounded border border-black/10 shrink-0"
                          style={{ background: l.color }}
                        />
                        <span>
                          {l.label}
                          <span className="text-slate-400"> → {l.carbonClass}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Editable breakdown + approve — same page */}
      {calc && (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4 mb-6 overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="font-semibold">Land carbon breakdown (editable)</h2>
                <p className="text-xs text-slate-500">
                  Adjust area or rates if field knowledge differs. Rate changes need
                  justification.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEdit && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={reset}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={applyAdjustments}
                      className="px-3 py-1.5 rounded-lg border border-brand-600 text-brand-800 text-sm font-medium"
                    >
                      Apply edits
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={approve}
                      className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm font-medium"
                    >
                      {approved ? 'Re-approve' : 'Approve for report'}
                    </button>
                  </>
                )}
              </div>
            </div>
            <table className="w-full text-sm min-w-[800px]">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  <th className="p-2">Class</th>
                  <th className="p-2">Area ha</th>
                  <th className="p-2">Rate</th>
                  <th className="p-2">Low</th>
                  <th className="p-2">High</th>
                  <th className="p-2">t CO₂e/yr</th>
                  <th className="p-2">Justification</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.subtype} className="border-t border-slate-100 align-top">
                    <td className="p-2 font-medium">{r.label}</td>
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        value={r.areaHa}
                        onChange={(e) =>
                          updateRow(r.subtype, {
                            areaHa: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        value={r.rateTcPerHaYr}
                        onChange={(e) =>
                          updateRow(r.subtype, {
                            rateTcPerHaYr: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        value={r.rateLow}
                        onChange={(e) =>
                          updateRow(r.subtype, {
                            rateLow: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.01"
                        disabled={!canEdit}
                        value={r.rateHigh}
                        onChange={(e) =>
                          updateRow(r.subtype, {
                            rateHigh: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="p-2 text-slate-600">
                      {(r.areaHa * r.rateTcPerHaYr * 3.67).toFixed(2)}
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={r.justification}
                        onChange={(e) =>
                          updateRow(r.subtype, {
                            justification: e.target.value,
                          })
                        }
                        placeholder="If you change rates"
                        className="w-full min-w-[140px] rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <label className="block text-sm mt-4">
              Review notes (optional)
              <textarea
                disabled={!canEdit}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                placeholder="Field notes, confidence, caveats…"
              />
            </label>
          </section>

          {calc.result?.reforestationPotential && (
            <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 mb-6">
              <h2 className="font-semibold text-emerald-950 mb-2">
                Section B — Reforestation potential
              </h2>
              <p className="text-xs text-emerald-900/80 mb-3">
                Additional carbon if convertible land is planted (not in Section A).
              </p>
              <ReforestPotential data={calc.result.reforestationPotential} />
            </section>
          )}
        </>
      )}
    </AppShell>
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
      <div className="text-base font-semibold text-slate-900 truncate" title={value}>
        {value}
      </div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function ReforestPotential({ data }: { data: Record<string, unknown> }) {
  const plantableHa = Number(data.plantableHa ?? 0);
  const plantableFraction = Number(data.plantableFraction ?? 0);
  const scenario = data.conversionScenario as
    | {
        description: string;
        speciesName: string;
        annualSequestrationTco2e: number;
        cumulativeTco2e: number;
        horizonYears: number;
      }
    | null
    | undefined;

  return (
    <div className="grid sm:grid-cols-3 gap-2 text-sm">
      <Stat label="Plantable ha" value={plantableHa.toFixed(2)} />
      <Stat
        label="Plantable %"
        value={`${(plantableFraction * 100).toFixed(1)}%`}
      />
      <Stat
        label={scenario ? `${scenario.horizonYears}-yr extra` : 'Scenario'}
        value={
          scenario
            ? `${scenario.cumulativeTco2e.toFixed(0)} t CO₂e`
            : '—'
        }
        sub={scenario?.speciesName}
      />
    </div>
  );
}
