'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, Calculation, Region, ReasoningLogEntry } from '@/lib/api';
import type { DrawnGeometry } from '@/components/MapDraw';
import { LiveAgentLog } from '@/components/LiveAgentLog';
import { postSse } from '@/lib/sse';

const MapDraw = dynamic(() => import('@/components/MapDraw'), { ssr: false });

export default function RegionDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const [region, setRegion] = useState<Region | null>(null);
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [years, setYears] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [liveLogs, setLiveLogs] = useState<ReasoningLogEntry[]>([]);
  const [liveStatus, setLiveStatus] = useState('');
  const [agentRuns, setAgentRuns] = useState<
    Array<{
      runId: string;
      reportId?: string;
      agent: string;
      goal: string;
      status: string;
      startedAt: string;
      completedAt?: string;
      summary?: string;
      entryCount?: number;
      warningCount?: number;
      errorCount?: number;
    }>
  >([]);

  useEffect(() => {
    api.getRegion(id).then((d) => setRegion(d.region)).catch((e) => setError(e.message));
    api.listCalculations(id).then((d) => setCalcs(d.calculations)).catch(console.error);
    api
      .getRegionAgentRuns(id)
      .then((d) => setAgentRuns(d.agentRuns))
      .catch(console.error);
  }, [id]);

  async function runCalc() {
    setBusy(true);
    setError('');
    setMessage('');
    setLiveLogs([]);
    setLiveStatus('Starting…');
    try {
      let calculationId = '';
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
          onComplete: (data) => {
            const calc = data.calculation as Calculation | undefined;
            if (calc?._id) {
              router.push(`/calculations/${calc._id}/review`);
            } else if (calculationId) {
              router.push(`/calculations/${calculationId}/review`);
            }
          },
          onError: (d) => setError(d.error || 'Calculation failed'),
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calculation failed');
      setBusy(false);
    }
  }

  function openReview(calcId: string) {
    router.push(`/calculations/${calcId}/review`);
  }

  if (!region && !error) {
    return (
      <AppShell>
        <p className="text-slate-500">Loading…</p>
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

  return (
    <AppShell>
      <div className="mb-4">
        <Link href="/regions" className="text-sm text-brand-700">
          ← Regions
        </Link>
        <h1 className="text-2xl font-bold mt-1">{region.name}</h1>
        <p className="text-sm text-slate-500">
          {region.landType} · {region.areaHa?.toFixed(2) ?? '—'} ha · {region.source}
        </p>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div>
          <MapDraw
            center={center}
            zoom={10}
            existingGeometry={region.geometry as DrawnGeometry}
            onGeometryChange={() => {}}
            height="360px"
          />
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold mb-3">Run sequestration estimate</h2>
            <label className="block text-sm mb-2">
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
            <p className="text-xs text-slate-500 mb-4">
              Live GEE identifies land cover first (forest, wetland, grassland, cropland,
              mosaic…). Carbon pathway follows detection — wetland is not assumed.
            </p>
            <button
              onClick={runCalc}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Analyzing…' : 'Identify cover & estimate carbon'}
            </button>
            {message && <p className="mt-2 text-sm text-brand-700">{message}</p>}
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
            {(busy || liveLogs.length > 0) && (
              <div className="mt-4">
                <LiveAgentLog
                  entries={liveLogs}
                  status={busy ? liveStatus : 'Done — opening review…'}
                  title="Live analysis log"
                  live={busy}
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold mb-3">Calculations</h2>
            {calcs.length === 0 ? (
              <p className="text-sm text-slate-500">None yet</p>
            ) : (
              <ul className="space-y-3">
                {calcs.map((c) => (
                  <li
                    key={c._id}
                    className="text-sm border border-slate-100 rounded-lg p-3"
                  >
                    <div className="flex justify-between">
                      <span className="capitalize font-medium">{c.status}</span>
                      <span className="text-slate-400 text-xs">
                        {c.createdAt
                          ? new Date(c.createdAt).toLocaleString()
                          : ''}
                      </span>
                    </div>
                    {c.result && (
                      <>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Detected: <span className="font-medium text-slate-700">{c.landType}</span>
                          {c.priorLandType && c.priorLandType !== c.landType
                            ? ` (was ${c.priorLandType})`
                            : ''}
                        </div>
                        <div className="mt-1">
                          <strong>
                            {c.result.annualSequestrationTco2e.toFixed(2)}
                          </strong>{' '}
                          t CO₂e/yr (
                          {c.result.annualSequestrationTco2eLow.toFixed(1)}–
                          {c.result.annualSequestrationTco2eHigh.toFixed(1)})
                        </div>
                        <div className="text-[11px] text-slate-400 truncate" title={c.result.method}>
                          {c.result.method}
                        </div>
                        <button
                          onClick={() => openReview(c._id)}
                          className="mt-2 text-brand-700 font-medium"
                        >
                          {c.reviewStatus === 'approved'
                            ? 'View review / report →'
                            : 'Review map & numbers →'}
                        </button>
                        {c.reviewStatus && (
                          <div className="text-[11px] text-slate-400 capitalize mt-0.5">
                            Review: {c.reviewStatus.replace('_', ' ')}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-5">
            <h2 className="font-semibold mb-1">Project agent runs</h2>
            <p className="text-xs text-slate-500 mb-3">
              Reasoning logs stay with this project (region). Open a report to
              inspect full step-by-step traces.
            </p>
            {agentRuns.length === 0 ? (
              <p className="text-sm text-slate-500">No agent runs yet</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {agentRuns.slice(0, 10).map((r) => (
                  <li
                    key={r.runId}
                    className="bg-white border border-indigo-100 rounded-lg p-3"
                  >
                    <div className="flex justify-between gap-2">
                      <span className="font-medium capitalize">{r.status}</span>
                      <span className="text-xs text-slate-400">
                        {new Date(r.startedAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 mt-1 line-clamp-2">
                      {r.summary || r.goal}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {r.agent}
                      {r.entryCount != null ? ` · ${r.entryCount} steps` : ''}
                      {r.warningCount ? ` · ${r.warningCount} warnings` : ''}
                    </div>
                    {r.reportId && (
                      <Link
                        href={`/reports/${r.reportId}`}
                        className="text-brand-700 text-xs font-medium mt-1 inline-block"
                      >
                        Open report & full log →
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
