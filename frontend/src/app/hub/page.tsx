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
        <h1 className="text-3xl font-semibold tracking-tight text-ink">
          What do you want to do?
        </h1>
        <p className="text-ink/70 mt-2 max-w-2xl">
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
            className="group card p-6 hover:translate-x-px hover:translate-y-px transition-transform"
          >
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-ink/50">
                Product {i + 1}
              </span>
              <ProductBadge productId={p.id} />
            </div>
            <h2 className="text-xl font-semibold text-ink">
              {p.label}
            </h2>
            <p className="mt-2 text-sm text-ink/70 leading-relaxed">
              {p.description}
            </p>
            <div className="mt-6 font-semibold text-sm underline underline-offset-2">
              {p.createLabel} →
            </div>
          </Link>
        ))}
      </div>

      <div className="mt-10 card bg-sage/60 p-5">
        <h2 className="font-display font-semibold text-ink mb-2">Unified workspace</h2>
        <p className="text-sm text-ink/70 mb-3">
          After you create work, find everything in one place — filtered by type if
          you want:
        </p>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/regions" className="font-semibold underline underline-offset-2">
            Sites →
          </Link>
          <Link href="/calculations" className="font-semibold underline underline-offset-2">
            Analyses →
          </Link>
          <Link href="/reports" className="font-semibold underline underline-offset-2">
            Reports →
          </Link>
          <Link href="/dashboard" className="font-semibold underline underline-offset-2">
            Dashboard →
          </Link>
        </div>
      </div>
    </AppShell>
  );
}
