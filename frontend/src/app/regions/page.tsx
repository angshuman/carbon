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
import { api } from '@/lib/api';
import { PRODUCTS } from '@/lib/products';
import {
  fetchProductDataBundle,
  toUnifiedSites,
  type ProductDataBundle,
} from '@/lib/unifiedCatalog';

export default function SitesPage() {
  const [bundle, setBundle] = useState<ProductDataBundle | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ProductFilterValue>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchProductDataBundle();
      setBundle(data);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const sites = useMemo(
    () => (bundle ? toUnifiedSites(bundle, filter) : []),
    [bundle, filter]
  );

  const counts = useMemo(() => {
    if (!bundle) return {};
    const all = toUnifiedSites(bundle, 'all');
    const c: Partial<Record<ProductFilterValue, number>> = { all: all.length };
    for (const p of PRODUCTS) {
      c[p.id] = toUnifiedSites(bundle, p.id).length;
    }
    return c;
  }, [bundle]);

  async function removeGround(id: string) {
    if (!confirm('Delete this site?')) return;
    try {
      await api.deleteRegion(id);
      setBundle((b) =>
        b ? { ...b, regions: b.regions.filter((x) => x._id !== id) } : b
      );
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <AppShell>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold">Sites</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            All areas of interest across product types — ground AOIs, reforestation
            projects, and India species screenings.
          </p>
        </div>
        <CreateProductMenu />
      </div>

      <div className="mb-4">
        <ProductFilter value={filter} onChange={setFilter} counts={counts} />
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : sites.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-500">
          No sites yet.{' '}
          <span className="inline-flex flex-wrap justify-center gap-2 mt-2">
            {PRODUCTS.map((p) => (
              <Link
                key={p.id}
                href={p.createHref}
                className="text-brand-700 font-medium"
              >
                {p.createLabel}
              </Link>
            ))}
          </span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Detail</th>
                <th className="px-4 py-3 font-medium">Area (ha)</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sites.map((s) => (
                <tr key={`${s.productId}-${s.id}`} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3">
                    <Link
                      href={s.href}
                      className="font-medium text-brand-800 hover:underline"
                    >
                      {s.name}
                    </Link>
                    {s.subtitle && (
                      <div className="text-xs text-slate-500 truncate max-w-xs capitalize">
                        {s.subtitle}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <ProductBadge productId={s.productId} />
                  </td>
                  <td className="px-4 py-3 text-slate-600 capitalize">
                    {(s.status || '—').replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-3">
                    {s.areaHa != null ? s.areaHa.toFixed(2) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <Link href={s.href} className="text-brand-700 font-medium">
                      Open
                    </Link>
                    {s.productId === 'ground_analysis' && (
                      <button
                        onClick={() => removeGround(s.id)}
                        className="text-red-600 font-medium"
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
