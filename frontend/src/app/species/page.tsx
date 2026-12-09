'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { ProductBadge } from '@/components/ProductBadge';
import { api, type SpeciesScreening } from '@/lib/api';

export default function SpeciesListPage() {
  const [projects, setProjects] = useState<SpeciesScreening[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api.listSpeciesScreenings();
      setProjects(d.projects || []);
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

  return (
    <AppShell>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-semibold">Endangered species (India)</h1>
          <p className="text-sm text-ink/60 mt-0.5">
            Point + radii screenings from the built-in GBIF / OSM snapshot.
          </p>
        </div>
        <Link
          href="/species/new"
          className="btn-primary text-sm"
        >
          New species screening
        </Link>
      </div>
      {error && (
        <p className="mb-4 alert-error">
          {error}
        </p>
      )}
      {loading ? (
        <p className="text-slate-500">Loading…</p>
      ) : projects.length === 0 ? (
        <p className="text-slate-500 text-sm">No screenings yet.</p>
      ) : (
        <ul className="card divide-y divide-ink/10">
          {projects.map((p) => (
            <li key={p._id} className="px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <Link
                  href={`/species/${p._id}`}
                  className="font-medium text-slate-900 hover:text-slate-700"
                >
                  {p.name}
                </Link>
                <div className="text-xs text-slate-500 mt-0.5">
                  {p.radiiKm?.join('/')} km · {p.status.replace(/_/g, ' ')}
                  {p.datasetVersion ? ` · snapshot ${p.datasetVersion}` : ''}
                </div>
              </div>
              <ProductBadge productId="species_screening" />
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
