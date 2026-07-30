'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, Calculation, Region } from '@/lib/api';
import type { DrawnGeometry } from '@/components/MapDraw';

const MapDraw = dynamic(() => import('@/components/MapDraw'), { ssr: false });

export default function RegionDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const [region, setRegion] = useState<Region | null>(null);
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [years, setYears] = useState(20);
  const [useGee, setUseGee] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    api.getRegion(id).then((d) => setRegion(d.region)).catch((e) => setError(e.message));
    api.listCalculations(id).then((d) => setCalcs(d.calculations)).catch(console.error);
  }, [id]);

  async function runCalc() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { calculation } = await api.runCalculation({
        regionId: id,
        projectionYears: years,
        useGee,
        includeMethaneNote: true,
      });
      setCalcs((c) => [calculation, ...c]);
      setMessage(
        `Done: ${calculation.result?.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calculation failed');
    } finally {
      setBusy(false);
    }
  }

  async function makeReport(calcId: string) {
    setBusy(true);
    setError('');
    try {
      const { report } = await api.createReport({
        calculationId: calcId,
        useAi: true,
      });
      router.push(`/reports/${report._id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report failed');
      setBusy(false);
    }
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
            <label className="flex items-center gap-2 text-sm mb-4">
              <input
                type="checkbox"
                checked={useGee}
                onChange={(e) => setUseGee(e.target.checked)}
              />
              Use GEE wetland classification (mock if unconfigured)
            </label>
            <button
              onClick={runCalc}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Running…' : 'Run calculation'}
            </button>
            {message && <p className="mt-2 text-sm text-brand-700">{message}</p>}
            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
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
                        <div className="mt-1">
                          <strong>
                            {c.result.annualSequestrationTco2e.toFixed(2)}
                          </strong>{' '}
                          t CO₂e/yr (
                          {c.result.annualSequestrationTco2eLow.toFixed(1)}–
                          {c.result.annualSequestrationTco2eHigh.toFixed(1)})
                        </div>
                        <button
                          onClick={() => makeReport(c._id)}
                          disabled={busy}
                          className="mt-2 text-brand-700 font-medium"
                        >
                          Generate report →
                        </button>
                      </>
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
