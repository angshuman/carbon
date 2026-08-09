'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { api, Calculation } from '@/lib/api';

type RowEdit = {
  subtype: string;
  label: string;
  areaHa: number;
  rateTcPerHaYr: number;
  rateLow: number;
  rateHigh: number;
  justification: string;
  annualSequestrationTco2e: number;
};

/**
 * Pre-report analyst review gate (customer requirements):
 * 1) Visual QA of classified land-cover map + legend
 * 2) Inspect RS baseline numbers
 * 3) Adjust area/rates with justification rules
 * 4) Audit log of every change
 * 5) Approve before report generation
 */
export default function CalculationReviewPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const [calc, setCalc] = useState<Calculation | null>(null);
  const [policy, setPolicy] = useState<string>('');
  const [map, setMap] = useState<{
    classifiedMapBase64?: string;
    classifiedMapUrl?: string;
    satelliteThumbBase64?: string;
    landCoverLegend?: Array<{
      key: string;
      label: string;
      color: string;
      carbonClass: string;
    }>;
  } | null>(null);
  const [rows, setRows] = useState<RowEdit[]>([]);
  const [reviewNotes, setReviewNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [canEdit, setCanEdit] = useState(true);

  async function load() {
    setError('');
    try {
      const data = await api.getCalculationReview(id);
      setCalc(data.calculation);
      setPolicy(data.review.policy.guidance);
      setMap(data.review.map);
      setCanEdit(data.review.canEdit);
      setReviewNotes(data.review.reviewNotes || '');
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
          annualSequestrationTco2e: b.annualSequestrationTco2e,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review');
    }
  }

  useEffect(() => {
    load();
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
      tC,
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

  async function applyAdjustments() {
    if (!calc?.result) return;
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
        setBusy(false);
        return;
      }

      const res = await api.applyCalculationAdjustments(id, {
        edits,
        reviewNotes: reviewNotes || undefined,
      });
      setMessage(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Apply failed');
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setBusy(true);
    setError('');
    try {
      await api.resetCalculationAdjustments(id);
      setMessage('Reset to remote-sensing baseline.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    setError('');
    try {
      const res = await api.approveCalculation(id, reviewNotes || undefined);
      setMessage(res.message);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approve failed');
    } finally {
      setBusy(false);
    }
  }

  async function generateReport() {
    setBusy(true);
    setError('');
    try {
      if (calc?.reviewStatus !== 'approved') {
        setError('Approve the calculation before generating a report.');
        setBusy(false);
        return;
      }
      const { report } = await api.createReport({
        calculationId: id,
        useAi: true,
      });
      router.push(`/reports/${report._id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report failed');
      setBusy(false);
    }
  }

  if (!calc) {
    return (
      <AppShell>
        <p className="text-slate-500">{error || 'Loading review…'}</p>
      </AppShell>
    );
  }

  const regionId =
    typeof calc.regionId === 'object' && calc.regionId && '_id' in calc.regionId
      ? (calc.regionId as { _id: string })._id
      : String(calc.regionId);

  const status = calc.reviewStatus || 'pending_review';

  return (
    <AppShell>
      <Link href={`/regions/${regionId}`} className="text-sm text-brand-700">
        ← Back to region
      </Link>
      <div className="mt-1 mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Calculation review</h1>
          <p className="text-sm text-slate-500">
            Detected: <strong>{calc.landType}</strong>
            {calc.priorLandType ? ` · prior label ${calc.priorLandType}` : ''} ·{' '}
            <span className="capitalize">{status.replace('_', ' ')}</span>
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
                Reset to baseline
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={applyAdjustments}
                className="px-3 py-1.5 rounded-lg border border-brand-600 text-brand-800 text-sm font-medium"
              >
                Apply adjustments
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={approve}
                className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-sm font-medium"
              >
                Approve for report
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy || status !== 'approved'}
            onClick={generateReport}
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium disabled:opacity-40"
          >
            Generate report
          </button>
        </div>
      </div>

      <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-950">
        <strong>Review gate (client standard).</strong> {policy}
      </div>

      {message && (
        <p className="mb-3 text-sm text-brand-800 bg-brand-50 rounded-lg px-3 py-2">
          {message}
        </p>
      )}
      {error && (
        <p className="mb-3 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
      )}

      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="font-semibold">Classified land-cover map</h2>
          {(map?.classifiedMapBase64 || map?.classifiedMapUrl) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={map.classifiedMapBase64 || map.classifiedMapUrl}
              alt="Classified land cover"
              className="w-full rounded-lg border border-slate-100 bg-slate-50"
            />
          ) : (
            <p className="text-sm text-slate-400">
              Map loading or unavailable. You can still review numbers.
            </p>
          )}
          {map?.landCoverLegend && (
            <div>
              <div className="text-xs font-medium text-slate-500 mb-2">Legend</div>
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
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="font-semibold">Headline results</h2>
          <div className="grid grid-cols-2 gap-3">
            <Stat
              label="Current t CO₂e/yr"
              value={calc.result?.annualSequestrationTco2e.toFixed(2) ?? '—'}
              sub={`${calc.result?.annualSequestrationTco2eLow.toFixed(1)}–${calc.result?.annualSequestrationTco2eHigh.toFixed(1)}`}
            />
            <Stat
              label="Live form preview"
              value={previewTotals.tCO2e.toFixed(2)}
              sub={`${previewTotals.tCO2eLow.toFixed(1)}–${previewTotals.tCO2eHigh.toFixed(1)}`}
            />
            <Stat
              label="AOI ha"
              value={calc.result?.totalAreaHa.toFixed(2) ?? '—'}
            />
            <Stat label="Method" value={calc.result?.method?.slice(0, 28) ?? '—'} />
          </div>
          {map?.satelliteThumbBase64 && (
            <div>
              <div className="text-xs font-medium text-slate-500 mb-1">
                Sentinel-2 true-color
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={map.satelliteThumbBase64}
                alt="True color"
                className="w-full rounded-lg border border-slate-100"
              />
            </div>
          )}
          <label className="block text-sm">
            Overall review notes (optional)
            <textarea
              disabled={!canEdit}
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              rows={3}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              placeholder="e.g. Field visit 2026-03 confirmed mangrove fringe; reduced cropland share…"
            />
          </label>
        </section>
      </div>

      {/* Section B — reforestation potential (read-only from RS analysis) */}
      {calc.result?.reforestationPotential && (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 mb-6 space-y-3">
          <h2 className="font-semibold text-emerald-950">
            Section B — Reforestation potential
          </h2>
          <p className="text-xs text-emerald-900/80">
            {calc.result.sectionBLabel ||
              'Additional carbon if convertible land covers are planted to forest. Not included in Section A totals.'}
          </p>
          <ReforestationPotentialView data={calc.result.reforestationPotential} />
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 mb-6 overflow-x-auto">
        <h2 className="font-semibold mb-1">
          Section A — Current land carbon (editable)
        </h2>
        <p className="text-xs text-slate-500 mb-3">
          Status-quo sequestration by identified cover. Edit area (ha) or rates (t
          C/ha/yr). <strong>Rate changes always require justification.</strong> Area
          changes ≥10% require justification.
        </p>
        <table className="w-full text-sm min-w-[900px]">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="p-2">Class / subtype</th>
              <th className="p-2">Area ha</th>
              <th className="p-2">Rate</th>
              <th className="p-2">Rate low</th>
              <th className="p-2">Rate high</th>
              <th className="p-2">t CO₂e/yr*</th>
              <th className="p-2">Justification</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.subtype} className="border-t border-slate-100 align-top">
                <td className="p-2 font-medium max-w-[180px]">{r.label}</td>
                <td className="p-2">
                  <input
                    type="number"
                    step="0.01"
                    disabled={!canEdit}
                    value={r.areaHa}
                    onChange={(e) =>
                      updateRow(r.subtype, { areaHa: parseFloat(e.target.value) || 0 })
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
                      updateRow(r.subtype, { rateLow: parseFloat(e.target.value) || 0 })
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
                      updateRow(r.subtype, { rateHigh: parseFloat(e.target.value) || 0 })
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
                      updateRow(r.subtype, { justification: e.target.value })
                    }
                    placeholder="Required for rate / large area edits"
                    className="w-full min-w-[160px] rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-[11px] text-slate-400 mt-2">
          * Live client-side preview. Server recomputes after Apply (including uncertainty
          from rate low/high).
        </p>
      </section>

      {(calc.adjustments?.length || 0) > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 mb-6">
          <h2 className="font-semibold mb-2">Adjustment audit log</h2>
          <ul className="text-sm space-y-2">
            {[...(calc.adjustments || [])].reverse().map((a) => (
              <li key={a.id} className="bg-white border border-amber-100 rounded-lg p-2">
                <div className="flex justify-between gap-2 text-xs text-slate-500">
                  <span>
                    {a.byName || 'analyst'} · {new Date(a.at).toLocaleString()}
                  </span>
                  <span className="font-mono">{a.field}</span>
                </div>
                <div>
                  <strong>{a.label}</strong>: {String(a.from)} → {String(a.to)}
                </div>
                {a.justification && (
                  <div className="text-xs text-slate-600 mt-0.5">
                    Justification: {a.justification}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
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
      <div className="text-lg font-semibold text-slate-900 truncate" title={value}>
        {value}
      </div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function ReforestationPotentialView({ data }: { data: Record<string, unknown> }) {
  const plantableHa = Number(data.plantableHa ?? 0);
  const plantableFraction = Number(data.plantableFraction ?? 0);
  const classes = (data.convertibleClasses || []) as Array<{
    label: string;
    areaHa: number;
    plantableHa: number;
    convertibleShare: number;
    notes: string;
  }>;
  const scenario = data.conversionScenario as
    | {
        description: string;
        speciesName: string;
        trees: number;
        maxTrees: number;
        plantedHa: number;
        coveragePct: number;
        annualSequestrationTco2e: number;
        annualLowTco2e: number;
        annualHighTco2e: number;
        cumulativeTco2e: number;
        horizonYears: number;
      }
    | null
    | undefined;
  const constraints = (data.constraints || []) as string[];

  return (
    <div className="space-y-3 text-sm">
      <div className="grid sm:grid-cols-3 gap-2">
        <Stat label="Plantable ha" value={plantableHa.toFixed(2)} />
        <Stat
          label="Plantable %"
          value={`${(plantableFraction * 100).toFixed(1)}%`}
        />
        <Stat
          label="Max trees (default spp.)"
          value={scenario ? scenario.maxTrees.toLocaleString() : '—'}
        />
      </div>
      {constraints.length > 0 && (
        <ul className="list-disc pl-5 text-xs text-amber-900">
          {constraints.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-white/80 text-left text-slate-500">
            <tr>
              <th className="p-1.5">Cover</th>
              <th className="p-1.5">Area ha</th>
              <th className="p-1.5">Convertible</th>
              <th className="p-1.5">Plantable ha</th>
            </tr>
          </thead>
          <tbody>
            {classes.map((c) => (
              <tr key={c.label} className="border-t border-emerald-100/80">
                <td className="p-1.5">{c.label}</td>
                <td className="p-1.5">{c.areaHa.toFixed(2)}</td>
                <td className="p-1.5">{(c.convertibleShare * 100).toFixed(0)}%</td>
                <td className="p-1.5 font-medium">{c.plantableHa.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {scenario && (
        <div className="rounded-lg border border-emerald-200 bg-white p-3">
          <div className="font-medium text-emerald-950">Default conversion scenario</div>
          <p className="text-xs text-slate-600 mt-1">{scenario.description}</p>
          <p className="text-sm mt-2">
            <strong>{scenario.speciesName}</strong> · {scenario.trees.toLocaleString()}{' '}
            trees (max {scenario.maxTrees.toLocaleString()}) · {scenario.plantedHa.toFixed(2)}{' '}
            ha planted
          </p>
          <p className="text-sm mt-1">
            Additional{' '}
            <strong>{scenario.annualSequestrationTco2e.toFixed(1)} t CO₂e/yr</strong>{' '}
            ({scenario.annualLowTco2e.toFixed(1)}–{scenario.annualHighTco2e.toFixed(1)}) ·{' '}
            {scenario.horizonYears}-yr cum. ~{scenario.cumulativeTco2e.toFixed(0)} t CO₂e
          </p>
          <p className="text-[11px] text-slate-500 mt-2">
            For a full planting project (species mix, workplan, overrides), use the{' '}
            <a href="/reforestation" className="text-emerald-700 font-medium">
              Reforestation product
            </a>
            .
          </p>
        </div>
      )}
    </div>
  );
}
