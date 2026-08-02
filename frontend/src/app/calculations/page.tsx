'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, Calculation, Region } from '@/lib/api';

export default function CalculationsPage() {
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [regions, setRegions] = useState<Region[]>([]);
  const [regionId, setRegionId] = useState('');
  const [years, setYears] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listCalculations().then((d) => setCalcs(d.calculations)).catch(console.error);
    api.listRegions().then((d) => {
      setRegions(d.regions);
      if (d.regions[0]) setRegionId(d.regions[0]._id);
    });
  }, []);

  async function run() {
    if (!regionId) return;
    setBusy(true);
    setError('');
    try {
      const { calculation } = await api.runCalculation({
        regionId,
        projectionYears: years,
      });
      setCalcs((c) => [calculation, ...c]);
      window.location.href = `/calculations/${calculation._id}/review`;
      return;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  function regionName(c: Calculation) {
    if (typeof c.regionId === 'object' && c.regionId && 'name' in c.regionId) {
      return c.regionId.name;
    }
    return String(c.regionId);
  }

  function regionLink(c: Calculation) {
    if (typeof c.regionId === 'object' && c.regionId && '_id' in c.regionId) {
      return `/regions/${c.regionId._id}`;
    }
    return `/regions/${c.regionId}`;
  }

  return (
    <AppShell>
      <h1 className="text-2xl font-bold mb-1">Calculations</h1>
      <p className="text-sm text-slate-500 mb-6">
        Hybrid remote-sensing + literature rates (wetland provider). Extensible via land-type registry.
      </p>

      <div className="rounded-xl border border-slate-200 bg-white p-5 mb-6 flex flex-wrap gap-3 items-end">
        <label className="text-sm">
          Region
          <select
            value={regionId}
            onChange={(e) => setRegionId(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm min-w-[200px]"
          >
            {regions.map((r) => (
              <option key={r._id} value={r._id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Years
          <input
            type="number"
            value={years}
            onChange={(e) => setYears(parseInt(e.target.value, 10))}
            className="mt-1 block w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </label>
        <button
          onClick={run}
          disabled={busy || !regionId}
          className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-60"
        >
          {busy ? 'Running…' : 'Run estimate'}
        </button>
        {error && <p className="text-sm text-red-600 w-full">{error}</p>}
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Region</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Review</th>
              <th className="px-4 py-3 font-medium">t CO₂e / yr</th>
              <th className="px-4 py-3 font-medium">Range</th>
              <th className="px-4 py-3 font-medium">Method</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {calcs.map((c) => (
              <tr key={c._id}>
                <td className="px-4 py-3">
                  <Link href={regionLink(c)} className="text-brand-800 font-medium">
                    {regionName(c)}
                  </Link>
                </td>
                <td className="px-4 py-3 capitalize">{c.status}</td>
                <td className="px-4 py-3">
                  <Link
                    href={`/calculations/${c._id}/review`}
                    className="text-brand-700 font-medium capitalize text-sm"
                  >
                    {(c.reviewStatus || 'review').replace('_', ' ')} →
                  </Link>
                </td>
                <td className="px-4 py-3 font-medium">
                  {c.result?.annualSequestrationTco2e.toFixed(2) ?? '—'}
                </td>
                <td className="px-4 py-3 text-slate-500">
                  {c.result
                    ? `${c.result.annualSequestrationTco2eLow.toFixed(1)} – ${c.result.annualSequestrationTco2eHigh.toFixed(1)}`
                    : '—'}
                </td>
                <td className="px-4 py-3 text-xs text-slate-500">
                  {c.result?.method ?? '—'}
                </td>
              </tr>
            ))}
            {!calcs.length && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                  No calculations yet
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
