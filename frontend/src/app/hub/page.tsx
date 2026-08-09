'use client';

import Link from 'next/link';
import { AppShell } from '@/components/AppShell';

/**
 * Top-level product chooser — two primary directions for the platform.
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
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <Link
          href="/dashboard"
          className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-brand-400 hover:shadow-md transition"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-brand-700 mb-2">
            Product 1
          </div>
          <h2 className="text-xl font-bold text-slate-900 group-hover:text-brand-800">
            Ground / land carbon analysis
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Map an area of interest, auto-detect land cover with satellite data
            (forest, wetland, grassland, cropland, mosaic), estimate sequestration,
            review maps &amp; numbers, then generate audited reports.
          </p>
          <ul className="mt-4 text-sm text-slate-600 space-y-1 list-disc pl-5">
            <li>Live land-cover ID + current carbon (Section A)</li>
            <li>Plantable area &amp; forest conversion potential (Section B)</li>
            <li>Review map, adjust numbers, approve, PDF reports</li>
          </ul>
          <div className="mt-6 text-brand-700 font-semibold text-sm">
            Open ground analysis →
          </div>
        </Link>

        <Link
          href="/reforestation"
          className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-emerald-500 hover:shadow-md transition"
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700 mb-2">
            Product 2
          </div>
          <h2 className="text-xl font-bold text-slate-900 group-hover:text-emerald-800">
            Reforestation &amp; offset planting
          </h2>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            For buyers who acquire land to plant forests and offset emissions.
            Identify plantable area, set coverage or tree counts, choose species,
            respect max stocking, and get a phased work plan.
          </p>
          <ul className="mt-4 text-sm text-slate-600 space-y-1 list-disc pl-5">
            <li>Plantable capacity from satellite land cover</li>
            <li>Coverage, tree counts, species, max stocking</li>
            <li>Carbon projection + phased planting work plan</li>
          </ul>
          <div className="mt-6 text-emerald-700 font-semibold text-sm">
            Open reforestation →
          </div>
        </Link>
      </div>
    </AppShell>
  );
}
