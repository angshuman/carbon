/**
 * Unified multi-product catalog loaders.
 *
 * List pages (Sites / Analyses / Reports) call these helpers so every registered
 * product type appears automatically. When adding a product:
 *  1. Register it in products.ts
 *  2. Add fetch+map adapters here
 */

import {
  api,
  type Calculation,
  type Region,
  type Report,
  type ReforestationProject,
  type SpeciesScreening,
} from '@/lib/api';
import {
  PRODUCTS,
  type ProductId,
  type UnifiedAnalysis,
  type UnifiedReport,
  type UnifiedSite,
} from '@/lib/products';

// ── Raw bundle (extend when a new product has its own API) ──────────────────

export type ProductDataBundle = {
  regions: Region[];
  calculations: Calculation[];
  reports: Report[];
  reforestation: ReforestationProject[];
  species: SpeciesScreening[];
};

export async function fetchProductDataBundle(): Promise<ProductDataBundle> {
  const [r, c, rep, rf, sp] = await Promise.all([
    api.listRegions().catch(() => ({ regions: [] as Region[] })),
    api.listCalculations().catch(() => ({ calculations: [] as Calculation[] })),
    api.listReports().catch(() => ({ reports: [] as Report[] })),
    api.listReforestationProjects().catch(() => ({
      projects: [] as ReforestationProject[],
    })),
    api.listSpeciesScreenings().catch(() => ({
      projects: [] as SpeciesScreening[],
    })),
  ]);
  return {
    regions: r.regions || [],
    calculations: c.calculations || [],
    reports: rep.reports || [],
    reforestation: rf.projects || [],
    species: sp.projects || [],
  };
}

function sortByUpdatedDesc<T extends { updatedAt?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

function regionNameFromCalc(c: Calculation): string {
  if (typeof c.regionId === 'object' && c.regionId && 'name' in c.regionId) {
    return (c.regionId as { name: string }).name;
  }
  return 'Region';
}

function regionIdFromCalc(c: Calculation): string {
  if (typeof c.regionId === 'object' && c.regionId && '_id' in c.regionId) {
    return (c.regionId as { _id: string })._id;
  }
  return String(c.regionId);
}

// ── Per-product adapters (add new product maps here) ────────────────────────

const siteAdapters: Record<
  ProductId,
  (bundle: ProductDataBundle) => UnifiedSite[]
> = {
  ground_analysis: (b) =>
    b.regions.map((r) => ({
      id: r._id,
      productId: 'ground_analysis',
      name: r.name,
      subtitle: [r.landType, r.source].filter(Boolean).join(' · '),
      areaHa: r.areaHa,
      status: r.landType,
      href: `/regions/${r._id}`,
      updatedAt: r.updatedAt || r.createdAt,
    })),
  reforestation: (b) =>
    b.reforestation.map((p) => ({
      id: p._id,
      productId: 'reforestation',
      name: p.name,
      subtitle: p.description || p.status.replace(/_/g, ' '),
      areaHa: p.areaHa,
      status: p.status,
      href: `/reforestation/${p._id}`,
      updatedAt: p.updatedAt || p.createdAt,
    })),
  species_screening: (b) =>
    b.species.map((p) => ({
      id: p._id,
      productId: 'species_screening',
      name: p.name,
      subtitle:
        p.locationLabel ||
        (p.radiiKm?.length ? `${p.radiiKm.join('/')} km` : p.status),
      areaHa: p.areaHa,
      status: p.status,
      href: `/species/${p._id}`,
      updatedAt: p.updatedAt || p.createdAt,
    })),
};

const analysisAdapters: Record<
  ProductId,
  (bundle: ProductDataBundle) => UnifiedAnalysis[]
> = {
  ground_analysis: (b) =>
    b.calculations.map((c) => ({
      id: c._id,
      productId: 'ground_analysis',
      title: regionNameFromCalc(c),
      subtitle: c.reviewStatus
        ? `Review: ${c.reviewStatus.replace(/_/g, ' ')}`
        : c.landType,
      status: c.status,
      metricLabel: 't CO₂e/yr',
      metricValue: c.result
        ? c.result.annualSequestrationTco2e.toFixed(1)
        : '—',
      href: `/regions/${regionIdFromCalc(c)}${
        c.status === 'completed' ? `?calc=${c._id}` : ''
      }`,
      updatedAt: (c as { updatedAt?: string }).updatedAt || c.createdAt,
    })),
  reforestation: (b) =>
    b.reforestation
      .filter((p) => p.requirements || p.actionPlan || p.status !== 'draft')
      .map((p) => {
        const plan = p.actionPlan as
          | { carbon?: { annualSequestrationTco2e?: number }; summary?: string }
          | undefined;
        return {
          id: p._id,
          productId: 'reforestation' as const,
          title: p.name,
          subtitle: plan?.summary?.slice(0, 80),
          status: p.status,
          metricLabel: 't CO₂e/yr (plan)',
          metricValue:
            plan?.carbon?.annualSequestrationTco2e != null
              ? plan.carbon.annualSequestrationTco2e.toFixed(1)
              : '—',
          href: `/reforestation/${p._id}`,
          updatedAt: p.updatedAt || p.createdAt,
        };
      }),
  species_screening: (b) =>
    b.species
      .filter((p) => p.status !== 'draft')
      .map((p) => {
        const totals = p.result as
          | { species?: unknown[]; rings?: Array<{ speciesCount?: number }> }
          | undefined;
        const n = Array.isArray(totals?.species)
          ? totals!.species!.length
          : totals?.rings?.[totals.rings.length - 1]?.speciesCount;
        return {
          id: p._id,
          productId: 'species_screening' as const,
          title: p.name,
          subtitle: p.radiiKm?.length ? `Radii ${p.radiiKm.join('/')} km` : undefined,
          status: p.status,
          metricLabel: 'threatened taxa',
          metricValue: n != null ? String(n) : '—',
          href: `/species/${p._id}`,
          updatedAt: p.updatedAt || p.createdAt,
        };
      }),
};

const reportAdapters: Record<
  ProductId,
  (bundle: ProductDataBundle) => UnifiedReport[]
> = {
  ground_analysis: (b) =>
    b.reports.map((r) => ({
      id: r._id,
      productId: 'ground_analysis',
      title: r.title,
      summary: r.summary,
      status: r.status,
      href: `/reports/${r._id}`,
      updatedAt: r.updatedAt,
      sourceId:
        typeof r.calculationId === 'object' && r.calculationId
          ? (r.calculationId as { _id?: string })._id
          : typeof r.calculationId === 'string'
            ? r.calculationId
            : undefined,
    })),
  reforestation: (b) =>
    b.reforestation
      .filter((p) => p.report?.generatedAt || p.report?.title)
      .map((p) => ({
        id: p._id,
        productId: 'reforestation' as const,
        title: p.report?.title || p.name,
        summary: p.report?.summary,
        status: 'ready',
        href: `/reforestation/${p._id}`,
        updatedAt: p.report?.generatedAt || p.updatedAt,
        sourceId: p._id,
      })),
  species_screening: (b) =>
    b.species
      .filter((p) => p.report?.generatedAt || p.report?.title)
      .map((p) => ({
        id: p._id,
        productId: 'species_screening' as const,
        title: p.report?.title || p.name,
        summary: p.report?.summary,
        status: p.status === 'ready' ? 'ready' : p.status,
        href: `/species/${p._id}`,
        updatedAt: p.report?.generatedAt || p.updatedAt,
        sourceId: p._id,
      })),
};

// ── Public aggregators ──────────────────────────────────────────────────────

export function toUnifiedSites(
  bundle: ProductDataBundle,
  productFilter?: ProductId | 'all'
): UnifiedSite[] {
  const ids =
    productFilter && productFilter !== 'all'
      ? ([productFilter] as ProductId[])
      : (PRODUCTS.map((p) => p.id) as ProductId[]);
  const rows = ids.flatMap((id) => siteAdapters[id]?.(bundle) ?? []);
  return sortByUpdatedDesc(rows);
}

export function toUnifiedAnalyses(
  bundle: ProductDataBundle,
  productFilter?: ProductId | 'all'
): UnifiedAnalysis[] {
  const ids =
    productFilter && productFilter !== 'all'
      ? ([productFilter] as ProductId[])
      : (PRODUCTS.map((p) => p.id) as ProductId[]);
  const rows = ids.flatMap((id) => analysisAdapters[id]?.(bundle) ?? []);
  return sortByUpdatedDesc(rows);
}

export function toUnifiedReports(
  bundle: ProductDataBundle,
  productFilter?: ProductId | 'all'
): UnifiedReport[] {
  const ids =
    productFilter && productFilter !== 'all'
      ? ([productFilter] as ProductId[])
      : (PRODUCTS.map((p) => p.id) as ProductId[]);
  const rows = ids.flatMap((id) => reportAdapters[id]?.(bundle) ?? []);
  return sortByUpdatedDesc(rows);
}

/** Counts for dashboard / filter chips — driven by PRODUCTS list */
export function productCounts(bundle: ProductDataBundle) {
  return PRODUCTS.map((p) => ({
    id: p.id,
    label: p.shortLabel,
    sites: siteAdapters[p.id]?.(bundle).length ?? 0,
    analyses: analysisAdapters[p.id]?.(bundle).length ?? 0,
    reports: reportAdapters[p.id]?.(bundle).length ?? 0,
  }));
}
