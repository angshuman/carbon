import type { LicenseTier } from '../../models/Organization';

export type PaidTier = Exclude<LicenseTier, 'trial'>;

export interface PlanDefinition {
  tier: PaidTier;
  name: string;
  description: string;
  /** Env var holding Stripe Price ID (price_…) */
  priceEnvKey: string;
  maxSeats: number;
  features: {
    maxRegions: number;
    /** Combined ground + reforestation report quota */
    maxReports: number;
    /** Max single AOI size (ha) */
    maxAoiAreaHa: number;
    geeAnalysis: boolean;
    aiReports: boolean;
    exportPdf: boolean;
  };
  priceLabel: string;
}

/** Catalog: one Stripe Product per tier. multiLandTypes is not part of billing. */
export const PAID_PLANS: PlanDefinition[] = [
  {
    tier: 'starter',
    name: 'Starter',
    description: 'Solo / small teams — ground analysis & reforestation screening.',
    priceEnvKey: 'STRIPE_PRICE_STARTER',
    maxSeats: 5,
    features: {
      maxRegions: 25,
      maxReports: 50,
      maxAoiAreaHa: 10_000,
      geeAnalysis: true,
      aiReports: true,
      exportPdf: true,
    },
    priceLabel: 'Monthly',
  },
  {
    tier: 'professional',
    name: 'Professional',
    description: 'Growing teams — higher region and report limits.',
    priceEnvKey: 'STRIPE_PRICE_PROFESSIONAL',
    maxSeats: 25,
    features: {
      maxRegions: 100,
      maxReports: 200,
      maxAoiAreaHa: 25_000,
      geeAnalysis: true,
      aiReports: true,
      exportPdf: true,
    },
    priceLabel: 'Monthly',
  },
  {
    tier: 'enterprise',
    name: 'Enterprise',
    description: 'High limits for multi-project operators and consultancies.',
    priceEnvKey: 'STRIPE_PRICE_ENTERPRISE',
    maxSeats: 100,
    features: {
      maxRegions: 500,
      maxReports: 1000,
      maxAoiAreaHa: 50_000,
      geeAnalysis: true,
      aiReports: true,
      exportPdf: true,
    },
    priceLabel: 'Monthly',
  },
];

export function planForTier(tier: string): PlanDefinition | undefined {
  return PAID_PLANS.find((p) => p.tier === tier);
}

export function planForPriceId(priceId: string): PlanDefinition | undefined {
  return PAID_PLANS.find((p) => process.env[p.priceEnvKey] === priceId);
}

export function priceIdForTier(tier: PaidTier): string | undefined {
  const plan = planForTier(tier);
  if (!plan) return undefined;
  const id = process.env[plan.priceEnvKey];
  return id && id.startsWith('price_') ? id : undefined;
}

export function listConfiguredPlans(): Array<
  PlanDefinition & { priceId: string | null; configured: boolean }
> {
  return PAID_PLANS.map((p) => {
    const priceId = process.env[p.priceEnvKey] || null;
    const configured = Boolean(priceId && priceId.startsWith('price_'));
    return { ...p, priceId: configured ? priceId : null, configured };
  });
}
