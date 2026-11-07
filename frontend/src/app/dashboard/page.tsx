'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { ProductBadge } from '@/components/ProductBadge';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { PRODUCTS } from '@/lib/products';
import {
  fetchProductDataBundle,
  toUnifiedAnalyses,
  toUnifiedReports,
  toUnifiedSites,
  type ProductDataBundle,
} from '@/lib/unifiedCatalog';

export default function DashboardPage() {
  const { organization } = useAuth();
  const [bundle, setBundle] = useState<ProductDataBundle | null>(null);
  const [health, setHealth] = useState<Record<string, string>>({});

  useEffect(() => {
    Promise.all([fetchProductDataBundle(), api.health()])
      .then(([data, h]) => {
        setBundle(data);
        setHealth(h.services);
      })
      .catch(console.error);
  }, []);

  const sites = bundle ? toUnifiedSites(bundle) : [];
  const analyses = bundle ? toUnifiedAnalyses(bundle) : [];
  const reports = bundle ? toUnifiedReports(bundle) : [];

  const recentAnalyses = analyses.slice(0, 8);
  const recentReports = reports.slice(0, 6);
  const recentSites = sites.slice(0, 5);

  const latestGround = bundle?.calculations.find(
    (c) => c.status === 'completed' && c.result
  );
  const latestReforest = [...(bundle?.reforestation || [])]
    .filter((p) => p.actionPlan && typeof p.actionPlan === 'object')
    .sort((a, b) =>
      String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    )[0];

  return (
    <AppShell>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
        <p className="text-slate-500 text-sm mt-1">
          {organization?.name} · all product types · license{' '}
          <span className="capitalize">{organization?.licenseStatus}</span> /{' '}
          <span className="capitalize">{organization?.licenseTier}</span>
        </p>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {[
          { label: 'Sites', value: sites.length, href: '/regions' },
          { label: 'Analyses', value: analyses.length, href: '/calculations' },
          { label: 'Reports', value: reports.length, href: '/reports' },
          {
            label: 'Products',
            value: PRODUCTS.length,
            href: '/hub',
          },
        ].map((c) => (
          <Link
            key={c.label}
            href={c.href}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm hover:border-brand-300 transition"
          >
            <div className="text-sm text-slate-500">{c.label}</div>
            <div className="text-2xl font-semibold text-slate-900 mt-1">
              {c.value}
            </div>
          </Link>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mb-8">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold mb-3">Start new work</h2>
          <div className="space-y-2">
            {PRODUCTS.map((p) => (
              <Link
                key={p.id}
                href={p.createHref}
                className="flex items-start gap-3 rounded-lg border border-slate-100 p-3 hover:border-brand-300 transition"
              >
                <ProductBadge productId={p.id} />
                <div>
                  <div className={`text-sm font-medium ${p.accentClass}`}>
                    {p.createLabel}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {p.description}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold mb-3">Integrations</h2>
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between">
              <span>Google Earth Engine</span>
              <span
                className={
                  health.gee === 'live' || health.gee === 'configured'
                    ? 'text-brand-700'
                    : 'text-amber-600'
                }
              >
                {health.gee || '…'}
              </span>
            </li>
            <li className="flex justify-between">
              <span>OpenAI</span>
              <span
                className={
                  health.openai === 'configured'
                    ? 'text-brand-700'
                    : 'text-amber-600'
                }
              >
                {health.openai || '…'}
              </span>
            </li>
            <li className="flex justify-between">
              <span>Stripe</span>
              <span
                className={
                  health.stripe === 'configured'
                    ? 'text-brand-700'
                    : 'text-slate-400'
                }
              >
                {health.stripe || '…'}
              </span>
            </li>
          </ul>
          {(latestGround || latestReforest) && (
            <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              {latestGround?.result && (
                <div>
                  Latest ground:{' '}
                  <strong>
                    {latestGround.result.annualSequestrationTco2e.toFixed(1)} t
                    CO₂e/yr
                  </strong>
                </div>
              )}
              {latestReforest?.actionPlan && (
                <div>
                  Latest reforestation plan ready ·{' '}
                  <Link
                    href={`/reforestation/${latestReforest._id}`}
                    className="text-emerald-700"
                  >
                    open
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold">Recent sites</h2>
            <Link href="/regions" className="text-xs text-brand-700">
              View all
            </Link>
          </div>
          {recentSites.length === 0 ? (
            <p className="text-sm text-slate-400">No sites yet</p>
          ) : (
            <ul className="space-y-2">
              {recentSites.map((s) => (
                <li key={`${s.productId}-${s.id}`}>
                  <Link
                    href={s.href}
                    className="flex items-center gap-2 text-sm rounded-lg border border-slate-50 px-2 py-2 hover:bg-slate-50"
                  >
                    <ProductBadge productId={s.productId} />
                    <span className="font-medium truncate">{s.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold">Recent analyses</h2>
            <Link href="/calculations" className="text-xs text-brand-700">
              View all
            </Link>
          </div>
          {recentAnalyses.length === 0 ? (
            <p className="text-sm text-slate-400">No analyses yet</p>
          ) : (
            <ul className="space-y-2">
              {recentAnalyses.map((a) => (
                <li key={`${a.productId}-${a.id}`}>
                  <Link
                    href={a.href}
                    className="flex items-center justify-between gap-2 text-sm rounded-lg border border-slate-50 px-2 py-2 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <ProductBadge productId={a.productId} />
                        <span className="font-medium truncate">{a.title}</span>
                      </div>
                      <div className="text-xs text-slate-400 capitalize mt-0.5">
                        {a.status.replace(/_/g, ' ')}
                      </div>
                    </div>
                    <div className="text-right shrink-0 text-xs text-slate-500">
                      {a.metricValue}
                      {a.metricLabel ? (
                        <div className="text-[10px]">{a.metricLabel}</div>
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold">Recent reports</h2>
            <Link href="/reports" className="text-xs text-brand-700">
              View all
            </Link>
          </div>
          {recentReports.length === 0 ? (
            <p className="text-sm text-slate-400">No reports yet</p>
          ) : (
            <ul className="space-y-2">
              {recentReports.map((r) => (
                <li key={`${r.productId}-${r.id}`}>
                  <Link
                    href={r.href}
                    className="block rounded-lg border border-slate-50 px-2 py-2 hover:bg-slate-50"
                  >
                    <div className="flex items-center gap-2">
                      <ProductBadge productId={r.productId} />
                      <span className="text-sm font-medium truncate">
                        {r.title}
                      </span>
                    </div>
                    {r.summary && (
                      <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                        {r.summary}
                      </p>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppShell>
  );
}
