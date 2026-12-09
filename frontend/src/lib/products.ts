/**
 * Product-type registry — single source of truth for multi-product UX.
 *
 * To add a new product type:
 *  1. Extend ProductId and add an entry to PRODUCTS below
 *  2. Add fetch + map adapters in lib/unifiedCatalog.ts
 *  3. Keep type-specific create/detail routes; list tabs auto-aggregate
 *
 * List pages (dashboard, sites, analyses, reports) iterate this catalog.
 */

export type ProductId = 'ground_analysis' | 'reforestation' | 'species_screening';

export interface ProductDefinition {
  id: ProductId;
  /** Full name */
  label: string;
  /** Badge short name */
  shortLabel: string;
  description: string;
  /** Tailwind-friendly classes for badges */
  badgeClass: string;
  accentClass: string;
  /** Filled CTA matching the type chip */
  ctaClass: string;
  /** Primary “create” entry */
  createHref: string;
  createLabel: string;
  /** Unified list tabs (shared across products) */
  siteListHref?: string;
  analysisListHref?: string;
  reportListHref?: string;
}

export const PRODUCTS: ProductDefinition[] = [
  {
    id: 'ground_analysis',
    label: 'Ground / land carbon',
    shortLabel: 'Ground carbon',
    description:
      'Detect land cover, estimate current sequestration, review, and generate client reports.',
    badgeClass: 'bg-sky-200 text-ink',
    accentClass: 'text-sky-800',
    ctaClass: 'bg-sky-200 text-ink',
    createHref: '/regions/new',
    createLabel: 'New ground AOI',
    siteListHref: '/regions',
    analysisListHref: '/calculations',
    reportListHref: '/reports',
  },
  {
    id: 'reforestation',
    label: 'Reforestation / planting',
    shortLabel: 'Reforestation',
    description:
      'Plantable capacity, species plan, growth×survival carbon, and planting reports.',
    badgeClass: 'bg-sage text-ink',
    accentClass: 'text-emerald-800',
    ctaClass: 'bg-sage text-ink',
    createHref: '/reforestation/new',
    createLabel: 'New reforestation project',
    siteListHref: '/reforestation',
    analysisListHref: '/reforestation',
    reportListHref: '/reports',
  },
  {
    id: 'species_screening',
    label: 'Endangered species (India)',
    shortLabel: 'Species',
    description:
      'Point + radii screening of threatened species recorded in India, with sources on every report.',
    badgeClass: 'bg-butter text-ink',
    accentClass: 'text-ink',
    ctaClass: 'bg-butter text-ink',
    createHref: '/species/new',
    createLabel: 'New species screening',
    siteListHref: '/species',
    analysisListHref: '/species',
    reportListHref: '/reports',
  },
];

export function productById(id: string): ProductDefinition | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

export function productBadgeClass(id: string): string {
  return productById(id)?.badgeClass || 'bg-paper text-ink';
}

/** Unified row for Sites tab */
export type UnifiedSite = {
  id: string;
  productId: ProductId;
  name: string;
  subtitle?: string;
  areaHa?: number;
  status?: string;
  href: string;
  updatedAt?: string;
};

/** Unified row for Analyses tab */
export type UnifiedAnalysis = {
  id: string;
  productId: ProductId;
  title: string;
  subtitle?: string;
  status: string;
  metricLabel?: string;
  metricValue?: string;
  href: string;
  updatedAt?: string;
};

/** Unified row for Reports tab */
export type UnifiedReport = {
  id: string;
  productId: ProductId;
  title: string;
  summary?: string;
  status: string;
  href: string;
  updatedAt?: string;
  /** For ground: calculation id used to regenerate; reforest: project id */
  sourceId?: string;
};
