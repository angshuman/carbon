'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { api, ReforestationProject } from '@/lib/api';

export default function ReforestationListPage() {
  const [projects, setProjects] = useState<ReforestationProject[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .listReforestationProjects()
      .then((d) => setProjects(d.projects))
      .catch((e) => setError(e.message));
  }, []);

  return (
    <AppShell>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <Link href="/regions" className="text-sm text-brand-700">
            ← All sites
          </Link>
          <h1 className="text-2xl font-bold mt-1">Reforestation projects</h1>
          <p className="text-sm text-slate-500">
            Design planting on plantable land: coverage, tree counts, species, max
            stocking, carbon projection, and a phased work plan. Also listed under
            Sites / Analyses / Reports.
          </p>
        </div>
        <Link
          href="/reforestation/new"
          className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-sm font-medium"
        >
          New project
        </Link>
      </div>

      {error && (
        <p className="mb-4 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>
      )}

      {projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-slate-500">
          No reforestation projects yet.{' '}
          <Link href="/reforestation/new" className="text-emerald-700 font-medium">
            Create one
          </Link>
        </div>
      ) : (
        <div className="grid gap-3">
          {projects.map((p) => (
            <Link
              key={p._id}
              href={`/reforestation/${p._id}`}
              className="rounded-xl border border-slate-200 bg-white p-4 hover:border-emerald-400 transition"
            >
              <div className="flex justify-between gap-2">
                <div className="font-semibold text-slate-900">{p.name}</div>
                <span className="text-xs capitalize px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  {p.status.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="text-sm text-slate-500 mt-1">
                {p.areaHa != null ? `${p.areaHa.toFixed(2)} ha` : '—'}
                {p.actionPlan &&
                typeof p.actionPlan === 'object' &&
                'summary' in p.actionPlan
                  ? ` · ${String((p.actionPlan as { summary?: string }).summary).slice(0, 100)}…`
                  : ''}
              </div>
            </Link>
          ))}
        </div>
      )}
    </AppShell>
  );
}
