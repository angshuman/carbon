'use client';

import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { ProductBadge } from '@/components/ProductBadge';
import { PRODUCTS } from '@/lib/products';

/**
 * Product chooser — driven by PRODUCTS registry so new types appear automatically.
 */
export default function HubPage() {
  return (
    <AppShell>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          What do you want to do?
        </h1>
        <p className="text-slate-600 mt-2 max-w-2xl">
          Choose a product path. Each has its own workflow, agents, and deliverables.
          Sites, analyses, and reports for every product also appear together under
          the main tabs.
        </p>
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-6">
        {PRODUCTS.map((p, i) => (
          <Link
            key={p.id}
            href={p.createHref}
            className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-brand-400 hover:shadow-md transition"
          >
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Product {i + 1}
              </span>
              <ProductBadge productId={p.id} />
            </div>
            <h2 className={`text-xl font-bold text-slate-900 ${p.accentClass}`}>
              {p.label}
            </h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {p.description}
            </p>
            <div className={`mt-6 font-semibold text-sm ${p.accentClass}`}>
              {p.createLabel} →
            </div>
          </Link>
        ))}
      </div>

      <div className="mt-10 rounded-xl border border-slate-200 bg-slate-50 p-5">
        <h2 className="font-semibold text-slate-800 mb-2">Unified workspace</h2>
        <p className="text-sm text-slate-600 mb-3">
          After you create work, find everything in one place — filtered by type if
          you want:
        </p>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/regions" className="text-brand-700 font-medium">
            Sites →
          </Link>
          <Link href="/calculations" className="text-brand-700 font-medium">
            Analyses →
          </Link>
          <Link href="/reports" className="text-brand-700 font-medium">
            Reports →
          </Link>
          <Link href="/dashboard" className="text-brand-700 font-medium">
            Dashboard →
          </Link>
        </div>
      </div>
    </AppShell>
  );
}
