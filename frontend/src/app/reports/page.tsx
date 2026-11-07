'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { CreateProductMenu } from '@/components/CreateProductMenu';
import { ProductBadge } from '@/components/ProductBadge';
import {
  ProductFilter,
  type ProductFilterValue,
} from '@/components/ProductFilter';
import { LiveAgentLog } from '@/components/LiveAgentLog';
import { api, type Calculation, type ReasoningLogEntry } from '@/lib/api';
import { PRODUCTS } from '@/lib/products';
import { postSse } from '@/lib/sse';
import {
  fetchProductDataBundle,
  toUnifiedReports,
  type ProductDataBundle,
} from '@/lib/unifiedCatalog';

export default function ReportsPage() {
  const [bundle, setBundle] = useState<ProductDataBundle | null>(null);
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [calcId, setCalcId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ProductFilterValue>('all');
  const [liveLogs, setLiveLogs] = useState<ReasoningLogEntry[]>([]);
  const [liveStatus, setLiveStatus] = useState('');
  const [readyReportId, setReadyReportId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchProductDataBundle();
      setBundle(data);
      const done = data.calculations.filter((c) => c.status === 'completed');
      setCalcs(done);
      if (done[0] && !calcId) setCalcId(done[0]._id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [calcId]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once on mount
  }, []);

  const reports = useMemo(
    () => (bundle ? toUnifiedReports(bundle, filter) : []),
    [bundle, filter]
  );

  const counts = useMemo(() => {
    if (!bundle) return {};
    const all = toUnifiedReports(bundle, 'all');
    const c: Partial<Record<ProductFilterValue, number>> = { all: all.length };
    for (const p of PRODUCTS) {
      c[p.id] = toUnifiedReports(bundle, p.id).length;
    }
    return c;
  }, [bundle]);

  async function createGround() {
    if (!calcId) return;
    setBusy(true);
    setError('');
    setLiveLogs([]);
    setLiveStatus('Starting carbon report agent…');
    setReadyReportId(null);
    try {
      await postSse(
        '/reports/stream',
        { calculationId: calcId, useAi: true },
        {
          onStatus: (d) => setLiveStatus(d.message || 'Working…'),
          onLog: (entry) => {
            setLiveLogs((prev) => [...prev, entry]);
            setLiveStatus(`${entry.phase} · ${entry.level}`);
          },
          onComplete: async (d) => {
            setLiveStatus('Report ready');
            const rid =
              (d.reportId as string) ||
              (d.report as { _id?: string } | undefined)?._id ||
              null;
            setReadyReportId(rid);
            await load();
          },
          onError: (d) => setError(d.error || 'Failed'),
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
      setLiveStatus('Failed');
    } finally {
      setBusy(false);
    }
  }

  async function archiveGround(id: string) {
    if (!confirm('Archive this report?')) return;
    try {
      await api.archiveReport(id);
      setBundle((b) =>
        b ? { ...b, reports: b.reports.filter((x) => x._id !== id) } : b
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Archive failed');
    }
  }

  return (
    <AppShell>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-2">
        <div>
          <h1 className="text-2xl font-bold">Reports</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            All client deliverables across product types — ground screening PDFs,
            reforestation plans, and future report kinds.
          </p>
        </div>
        <CreateProductMenu />
      </div>

      <div className="mb-4 mt-4">
        <ProductFilter value={filter} onChange={setFilter} counts={counts} />
      </div>

      {(filter === 'all' || filter === 'ground_analysis') && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 mb-6">
          <div className="text-xs font-semibold uppercase tracking-wide text-sky-800 mb-3">
            Ground carbon · generate report
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-sm">
              From completed calculation
              <select
                value={calcId}
                onChange={(e) => setCalcId(e.target.value)}
                className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm min-w-[260px]"
              >
                {calcs.length === 0 && (
                  <option value="">No completed calculations</option>
                )}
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
              onClick={createGround}
              disabled={busy || !calcId}
              className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Generating…' : 'Generate report'}
            </button>
          </div>
          {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
          {(busy || liveLogs.length > 0) && (
            <div className="mt-4 space-y-2">
              <LiveAgentLog
                entries={liveLogs}
                live={busy}
                status={liveStatus}
                title="carbon-report-agent"
              />
              {readyReportId && (
                <Link
                  href={`/reports/${readyReportId}`}
                  className="inline-block text-sm font-medium text-brand-700"
                >
                  Open generated report →
                </Link>
              )}
            </div>
          )}
        </div>
      )}

      {filter === 'reforestation' && (
        <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-4 mb-6 text-sm text-emerald-900">
          Reforestation reports are generated on the project page after the plan is
          approved.{' '}
          <Link href="/reforestation" className="font-semibold underline">
            Open projects
          </Link>
        </div>
      )}

      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <div className="grid gap-4">
          {reports.map((r) => (
            <div
              key={`${r.productId}-${r.id}`}
              className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <ProductBadge productId={r.productId} />
                  <Link
                    href={r.href}
                    className="font-semibold text-brand-800 hover:underline truncate"
                  >
                    {r.title}
                  </Link>
                </div>
                {r.summary && (
                  <p className="text-sm text-slate-500 mt-1 line-clamp-2">
                    {r.summary}
                  </p>
                )}
                <p className="text-xs text-slate-400 mt-1 capitalize">
                  {r.status.replace(/_/g, ' ')}
                  {r.updatedAt
                    ? ` · ${new Date(r.updatedAt).toLocaleString()}`
                    : ''}
                </p>
              </div>
              <div className="flex gap-2 shrink-0">
                <Link
                  href={r.href}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm"
                >
                  Open
                </Link>
                {r.productId === 'ground_analysis' && (
                  <button
                    onClick={() => archiveGround(r.id)}
                    className="px-3 py-1.5 rounded-lg text-sm text-red-600"
                  >
                    Archive
                  </button>
                )}
              </div>
            </div>
          ))}
          {!reports.length && (
            <p className="text-center text-slate-400 py-10">No reports yet</p>
          )}
        </div>
      )}
    </AppShell>
  );
}
