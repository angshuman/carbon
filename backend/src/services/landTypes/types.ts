import type { IRegionGeometry } from '../../models/Region';
import type { ICalculationResult, ISubtypeBreakdown } from '../../models/Calculation';

/**
 * Land-type provider interface.
 * Wetland is the first implementation; forests, grasslands, etc. can be added
 * by implementing this contract and registering in the registry.
 */
export interface LandTypeMeta {
  slug: string;
  name: string;
  description: string;
  subtypes: Array<{
    slug: string;
    label: string;
    /** Mid-point literature rate t C / ha / yr */
    rateTcPerHaYr: number;
    rateLow: number;
    rateHigh: number;
    notes?: string;
  }>;
  /** Default relative uncertainty when not using subtype ranges */
  defaultUncertaintyFraction: number;
  caveats: string[];
}

export interface EstimateInput {
  geometry: IRegionGeometry;
  areaHa: number;
  projectionYears: number;
  includeMethaneNote: boolean;
  /** Optional subtype area fractions from GEE classification; if missing, use default mix */
  subtypeFractions?: Record<string, number>;
  remoteSensingSummary?: Record<string, unknown>;
  regionalOverrides?: Record<string, number>;
}

export interface LandTypeProvider {
  meta: LandTypeMeta;
  estimate(input: EstimateInput): ICalculationResult;
}

export type { ICalculationResult, ISubtypeBreakdown };
