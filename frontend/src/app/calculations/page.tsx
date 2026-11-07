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
import { api, type Region } from '@/lib/api';
import { PRODUCTS } from '@/lib/products';
import {
  fetchProductDataBundle,
  toUnifiedAnalyses,
  type ProductDataBundle,
} from '@/lib/unifiedCatalog';

export default function AnalysesPage() {
  const [bundle, setBundle] = useState<ProductDataBundle | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [regionId, setRegionId] = useState('');
  const [years, setYears] = useState(20);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ProductFilterValue>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchProductDataBundle();
      setBundle(data);
      setRegions(data.regions);
      if (data.regions[0] && !regionId) setRegionId(data.regions[0]._id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, [regionId]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once on mount
  }, []);

  const analyses = useMemo(
    () => (bundle ? toUnifiedAnalyses(bundle, filter) : []),
    [bundle, filter]
  );

  const counts = useMemo(() => {
    if (!bundle) return {};
    const all = toUnifiedAnalyses(bundle, 'all');
    const c: Partial<Record<ProductFilterValue, number>> = { all: all.length };
    for (const p of PRODUCTS) {
      c[p.id] = toUnifiedAnalyses(bundle, p.id).length;
    }
    return c;
  }, [bundle]);

  async function runGround() {
    if (!regionId) return;
    setBusy(true);
    setError('');
    try {
      const { calculation } = await api.runCalculation({
        regionId,
        projectionYears: years,
      });
      // Single-page site workspace (analyze / review / report)
      window.location.href = `/regions/${regionId}?calc=${calculation._id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-2">
        <div>
          <h1 className="text-2xl font-bold">Analyses</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            All product analyses — ground carbon estimates, reforestation plans, and
            future analysis types.
          </p>
        </div>
        <CreateProductMenu />
      </div>

      <div className="mb-4 mt-4">
        <ProductFilter value={filter} onChange={setFilter} counts={counts} />
      </div>

      {/* Ground quick-run (product-specific action) */}
      {(filter === 'all' || filter === 'ground_analysis') && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 mb-6">
          <div className="text-xs font-semibold uppercase tracking-wide text-sky-800 mb-3">
            Ground carbon · run estimate
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="text-sm">
              Region
              <select
                value={regionId}
                onChange={(e) => setRegionId(e.target.value)}
                className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm min-w-[200px]"
              >
                {regions.length === 0 && (
                  <option value="">No ground sites yet</option>
                )}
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
              onClick={runGround}
              disabled={busy || !regionId}
              className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium disabled:opacity-60"
            >
              {busy ? 'Running…' : 'Run estimate'}
            </button>
            <Link
              href="/reforestation/new"
              className="px-4 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 text-sm font-medium"
            >
              New reforestation plan
            </Link>
          </div>
          {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
        </div>
      )}

      {filter === 'reforestation' && (
        <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-4 mb-6 text-sm text-emerald-900">
          Reforestation analyses run on each project page (requirements → plan →
          approve).{' '}
          <Link href="/reforestation/new" className="font-semibold underline">
            Start a project
          </Link>
        </div>
      )}

      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Title</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Metric</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {analyses.map((a) => (
                <tr key={`${a.productId}-${a.id}`} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3">
                    <Link
                      href={a.href}
                      className="font-medium text-brand-800 hover:underline"
                    >
                      {a.title}
                    </Link>
                    {a.subtitle && (
                      <div className="text-xs text-slate-500 truncate max-w-sm">
                        {a.subtitle}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <ProductBadge productId={a.productId} />
                  </td>
                  <td className="px-4 py-3 capitalize">
                    {a.status.replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium">{a.metricValue ?? '—'}</span>
                    {a.metricLabel && (
                      <div className="text-[10px] text-slate-400">
                        {a.metricLabel}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link href={a.href} className="text-brand-700 font-medium">
                      Open →
                    </Link>
                  </td>
                </tr>
              ))}
              {!analyses.length && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No analyses yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
