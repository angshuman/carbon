'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, Region } from '@/lib/api';

export default function RegionsPage() {
  const [regions, setRegions] = useState<Region[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const data = await api.listRegions();
      setRegions(data.regions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function remove(id: string) {
    if (!confirm('Delete this region?')) return;
    try {
      await api.deleteRegion(id);
      setRegions((r) => r.filter((x) => x._id !== id));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <AppShell>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Regions</h1>
          <p className="text-sm text-slate-500">
            Areas of interest from map draw, place search, or Google Earth GeoJSON.
          </p>
        </div>
        <Link
          href="/regions/new"
          className="px-4 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium"
        >
          Add region
        </Link>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
      )}

      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : regions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-500">
          No regions yet.{' '}
          <Link href="/regions/new" className="text-brand-700 font-medium">
            Create one
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Land type</th>
                <th className="px-4 py-3 font-medium">Area (ha)</th>
                <th className="px-4 py-3 font-medium">Source</th>
                <th className="px-4 py-3 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {regions.map((r) => (
                <tr key={r._id} className="hover:bg-slate-50/80">
                  <td className="px-4 py-3">
                    <Link
                      href={`/regions/${r._id}`}
                      className="font-medium text-brand-800 hover:underline"
                    >
                      {r.name}
                    </Link>
                    {r.description && (
                      <div className="text-xs text-slate-500 truncate max-w-xs">
                        {r.description}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 capitalize">{r.landType}</td>
                  <td className="px-4 py-3">
                    {r.areaHa != null ? r.areaHa.toFixed(2) : '—'}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{r.source}</td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <Link
                      href={`/regions/${r._id}`}
                      className="text-brand-700 font-medium"
                    >
                      Open
                    </Link>
                    <button
                      onClick={() => remove(r._id)}
                      className="text-red-600 font-medium"
                    >
                      Delete
                    </button>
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
