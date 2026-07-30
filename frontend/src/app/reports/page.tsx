'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, Calculation, Report } from '@/lib/api';

export default function ReportsPage() {
  const [reports, setReports] = useState<Report[]>([]);
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [calcId, setCalcId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listReports().then((d) => setReports(d.reports)).catch(console.error);
    api.listCalculations().then((d) => {
      const done = d.calculations.filter((c) => c.status === 'completed');
      setCalcs(done);
      if (done[0]) setCalcId(done[0]._id);
    });
  }, []);

  async function create() {
    if (!calcId) return;
    setBusy(true);
    setError('');
    try {
      const { report } = await api.createReport({ calculationId: calcId, useAi: true });
      setReports((r) => [report, ...r]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  async function archive(id: string) {
    if (!confirm('Archive this report?')) return;
    await api.archiveReport(id);
    setReports((r) => r.filter((x) => x._id !== id));
  }

  return (
    <AppShell>
      <h1 className="text-2xl font-bold mb-1">Reports</h1>
      <p className="text-sm text-slate-500 mb-6">
        Generate, version, edit, and export full carbon screening reports.
      </p>

      <div className="rounded-xl border border-slate-200 bg-white p-5 mb-6 flex flex-wrap gap-3 items-end">
        <label className="text-sm">
          From completed calculation
          <select
            value={calcId}
            onChange={(e) => setCalcId(e.target.value)}
            className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm min-w-[260px]"
          >
            {calcs.map((c) => (
              <option key={c._id} value={c._id}>
                {c.result
                  ? `${c.result.annualSequestrationTco2e.toFixed(1)} tCO2e/yr · ${c._id.slice(-6)}`
                  : c._id}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={create}
          disabled={busy || !calcId}
          className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-60"
        >
          {busy ? 'Generating…' : 'Generate report'}
        </button>
        {error && <p className="text-sm text-red-600 w-full">{error}</p>}
      </div>

      <div className="grid gap-4">
        {reports.map((r) => (
          <div
            key={r._id}
            className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div>
              <Link
                href={`/reports/${r._id}`}
                className="font-semibold text-brand-800 hover:underline"
              >
                {r.title}
              </Link>
              <p className="text-sm text-slate-500 mt-1 line-clamp-2">{r.summary}</p>
              <p className="text-xs text-slate-400 mt-1">
                v{r.currentVersion} · {r.status}
                {r.updatedAt ? ` · ${new Date(r.updatedAt).toLocaleString()}` : ''}
              </p>
            </div>
            <div className="flex gap-2 shrink-0">
              <Link
                href={`/reports/${r._id}`}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
              >
                Open
              </Link>
              <button
                onClick={() => archive(r._id)}
                className="px-3 py-1.5 rounded-lg text-sm text-red-600"
              >
                Archive
              </button>
            </div>
          </div>
        ))}
        {!reports.length && (
          <p className="text-center text-slate-400 py-10">No reports yet</p>
        )}
      </div>
    </AppShell>
  );
}
