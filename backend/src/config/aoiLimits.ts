import type { IOrganization, LicenseTier } from '../models/Organization';
import { AppError } from '../utils/errors';

/**
 * AOI size caps protect GEE / compute from continent-scale misuse.
 *
 * Absolute ceiling can be raised via MAX_AOI_AREA_HA (never above 100_000 without code change).
 */

const ABSOLUTE_MAX_HA = Math.min(
  Math.max(Number(process.env.MAX_AOI_AREA_HA) || 50_000, 100),
  100_000
);

/** Hard floor — degenerate / accidental pin polygons */
export const MIN_AOI_AREA_HA = 0.01;

/** Default max ha by license tier when org.features.maxAoiAreaHa is unset */
export const MAX_AOI_AREA_HA_BY_TIER: Record<LicenseTier, number> = {
  trial: 2_500, // ~25 km²
  starter: 10_000, // ~100 km²
  professional: 25_000,
  enterprise: 50_000,
};

export function absoluteMaxAoiAreaHa(): number {
  return ABSOLUTE_MAX_HA;
}

export function defaultMaxAoiAreaHaForTier(tier: string): number {
  const t = (tier || 'trial') as LicenseTier;
  const byTier = MAX_AOI_AREA_HA_BY_TIER[t] ?? MAX_AOI_AREA_HA_BY_TIER.trial;
  return Math.min(byTier, ABSOLUTE_MAX_HA);
}

/**
 * Effective AOI cap for an organization.
 * freeUsage still respects the absolute platform ceiling (GEE cost).
 */
export function maxAoiAreaHaForOrg(
  org?: Pick<IOrganization, 'features' | 'licenseTier' | 'freeUsage'> | null
): number {
  if (!org) return defaultMaxAoiAreaHaForTier('trial');
  const fromFeatures = org.features?.maxAoiAreaHa;
  if (typeof fromFeatures === 'number' && fromFeatures > 0) {
    return Math.min(fromFeatures, ABSOLUTE_MAX_HA);
  }
  // freeUsage without explicit feature → enterprise-class cap, still absolute-clamped
  if (org.freeUsage) {
    return Math.min(MAX_AOI_AREA_HA_BY_TIER.enterprise, ABSOLUTE_MAX_HA);
  }
  return defaultMaxAoiAreaHaForTier(org.licenseTier);
}

/** Max half-side (km) for geocode square buffer so side² ≤ maxHa */
export function maxHalfSideKmForAreaHa(maxHa: number): number {
  // square side km = sqrt(ha / 100); half-side = side/2
  const sideKm = Math.sqrt(Math.max(maxHa, 1) / 100);
  return Math.max(0.1, Math.round((sideKm / 2) * 10) / 10);
}

export function assertAoiAreaAllowed(
  areaHa: number,
  org?: Pick<IOrganization, 'features' | 'licenseTier' | 'freeUsage'> | null
): { areaHa: number; maxHa: number } {
  const maxHa = maxAoiAreaHaForOrg(org);
  if (!Number.isFinite(areaHa) || areaHa < MIN_AOI_AREA_HA) {
    throw new AppError(
      `AOI is too small (${areaHa.toFixed(4)} ha). Minimum is ${MIN_AOI_AREA_HA} ha.`,
      400,
      'AOI_TOO_SMALL'
    );
  }
  if (areaHa > maxHa) {
    throw new AppError(
      `AOI is too large (${areaHa.toFixed(1)} ha). Maximum for your plan is ${maxHa.toLocaleString()} ha (~${(maxHa / 100).toFixed(0)} km²). Draw a smaller area to continue.`,
      400,
      'AOI_TOO_LARGE'
    );
  }
  return { areaHa, maxHa };
}
