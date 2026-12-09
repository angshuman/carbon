'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { ProductBadge } from '@/components/ProductBadge';
import { useAuth } from '@/lib/auth';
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

  useEffect(() => {
    fetchProductDataBundle().then(setBundle).catch(console.error);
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
        <h1 className="text-2xl font-semibold text-ink">Dashboard</h1>
        <p className="text-ink/60 text-sm mt-1">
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
            className="card p-5 hover:translate-x-px hover:translate-y-px transition-transform"
          >
            <div className="text-sm text-ink/60">{c.label}</div>
            <div className="text-2xl font-semibold font-display text-ink mt-1">
              {c.value}
            </div>
          </Link>
        ))}
      </div>

      <div className="card p-6 mb-8">
        <div className="text-center mb-6">
          <h2 className="font-display text-2xl font-semibold text-ink">
            Start new work
          </h2>
          <p className="text-sm text-ink/60 mt-1">Pick a workflow and go.</p>
        </div>
        <div className="grid sm:grid-cols-3 gap-4">
          {PRODUCTS.map((p) => (
            <Link
              key={p.id}
              href={p.createHref}
              className="flex flex-col items-center text-center rounded-md border border-line bg-paper/60 p-5 hover:bg-butter/50 hover:translate-y-px transition"
            >
              <ProductBadge productId={p.id} />
              <h3 className="mt-3 font-display text-lg font-semibold text-ink leading-snug">
                {p.createLabel}
              </h3>
              <p className="mt-2 text-xs text-ink/60 leading-relaxed flex-1">
                {p.description}
              </p>
              <span
                className={`inline-flex items-center justify-center mt-4 w-full rounded-md border border-line px-4 py-2 text-sm font-semibold shadow-neo-sm ${p.ctaClass}`}
              >
                Start →
              </span>
            </Link>
          ))}
        </div>
        {(latestGround || latestReforest) && (
          <div className="mt-5 pt-3 border-t border-line text-center text-xs text-ink/50 space-y-1">
            {latestGround?.result && (
              <div>
                Latest ground:{' '}
                <strong className="text-ink/70">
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
                  className="text-ink font-semibold underline underline-offset-2"
                >
                  open
                </Link>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <section className="card p-5">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold">Recent sites</h2>
            <Link href="/regions" className="text-xs font-semibold underline underline-offset-2">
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

        <section className="card p-5">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold">Recent analyses</h2>
            <Link href="/calculations" className="text-xs font-semibold underline underline-offset-2">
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

        <section className="card p-5">
          <div className="flex justify-between items-center mb-3">
            <h2 className="font-semibold">Recent reports</h2>
            <Link href="/reports" className="text-xs font-semibold underline underline-offset-2">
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
