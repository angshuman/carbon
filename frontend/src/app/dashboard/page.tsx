'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/lib/auth';
import { api, Calculation, Region, Report } from '@/lib/api';
// Link already imported

export default function DashboardPage() {
  const { organization } = useAuth();
  const [regions, setRegions] = useState<Region[]>([]);
  const [calcs, setCalcs] = useState<Calculation[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [health, setHealth] = useState<Record<string, string>>({});

  useEffect(() => {
    Promise.all([
      api.listRegions(),
      api.listCalculations(),
      api.listReports(),
      api.health(),
    ])
      .then(([r, c, rep, h]) => {
        setRegions(r.regions);
        setCalcs(c.calculations);
        setReports(rep.reports);
        setHealth(h.services);
      })
      .catch(console.error);
  }, []);

  const latest = calcs.find((c) => c.status === 'completed' && c.result);

  return (
    <AppShell>
      <div className="mb-6">
        <Link href="/hub" className="text-sm text-brand-700">
          ← Products
        </Link>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">
          Ground analysis dashboard
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          {organization?.name} · license{' '}
          <span className="capitalize">{organization?.licenseStatus}</span> /{' '}
          <span className="capitalize">{organization?.licenseTier}</span>
        </p>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {[
          { label: 'Regions', value: regions.length, href: '/regions' },
          { label: 'Calculations', value: calcs.length, href: '/calculations' },
          { label: 'Reports', value: reports.length, href: '/reports' },
          {
            label: 'Latest t CO₂e/yr',
            value: latest?.result
              ? latest.result.annualSequestrationTco2e.toFixed(1)
              : '—',
            href: '/calculations',
          },
        ].map((c) => (
          <Link
            key={c.label}
            href={c.href}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm hover:border-brand-300 transition"
          >
            <div className="text-sm text-slate-500">{c.label}</div>
            <div className="text-2xl font-semibold text-slate-900 mt-1">{c.value}</div>
          </Link>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold mb-3">Quick actions</h2>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/regions/new"
              className="px-3 py-2 rounded-lg bg-brand-600 text-white text-sm font-medium"
            >
              Add region
            </Link>
            <Link
              href="/calculations"
              className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-medium"
            >
              Run calculation
            </Link>
            <Link
              href="/reports"
              className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-medium"
            >
              Manage reports
            </Link>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            Land cover is <strong>auto-detected</strong> from live GEE (wetland, forest,
            grassland, cropland, mosaic) — not assumed.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold mb-3">Integrations</h2>
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between">
              <span>Google Earth Engine</span>
              <span
                className={
                  health.gee === 'configured' ? 'text-brand-700' : 'text-amber-600'
                }
              >
                {health.gee || '…'}
              </span>
            </li>
            <li className="flex justify-between">
              <span>OpenAI reports</span>
              <span
                className={
                  health.openai === 'configured' ? 'text-brand-700' : 'text-amber-600'
                }
              >
                {health.openai || '…'}
              </span>
            </li>
          </ul>
          <p className="mt-3 text-xs text-slate-500">
            Set <code className="bg-slate-100 px-1 rounded">OPENAI_API_KEY</code> and GEE
            vars in <code className="bg-slate-100 px-1 rounded">backend/.env</code>.
          </p>
        </div>
      </div>
    </AppShell>
  );
}
