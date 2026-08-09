import mongoose, { Document, Schema, Types } from 'mongoose';

export type CalculationStatus = 'pending' | 'running' | 'completed' | 'failed';
/** Analyst review gate before report generation */
export type ReviewStatus =
  | 'not_applicable'
  | 'pending_review'
  | 'adjusted'
  | 'approved';

/**
 * Per-class (or per-subtype) breakdown from the land-type provider.
 * Wetland example: mangroves, tidal_salt_marshes, seagrasses, peatlands, freshwater_marshes.
 */
export interface ISubtypeBreakdown {
  subtype: string;
  label: string;
  areaHa: number;
  rateTcPerHaYr: number;
  rateLow: number;
  rateHigh: number;
  annualSequestrationTc: number;
  annualSequestrationTcLow: number;
  annualSequestrationTcHigh: number;
  annualSequestrationTco2e: number;
  notes?: string;
}

export interface ICalculationResult {
  totalAreaHa: number;
  /** Annual soil C burial (t C / yr) */
  annualSequestrationTc: number;
  annualSequestrationTcLow: number;
  annualSequestrationTcHigh: number;
  /** CO2e = C × 3.67 */
  annualSequestrationTco2e: number;
  annualSequestrationTco2eLow: number;
  annualSequestrationTco2eHigh: number;
  /** Optional multi-year projection horizon */
  projectionYears: number;
  projectedTotalTc: number;
  projectedTotalTco2e: number;
  breakdown: ISubtypeBreakdown[];
  /** Relative uncertainty band used, e.g. 0.35 for ±35% */
  uncertaintyFraction: number;
  method: string;
  caveats: string[];
  /** Optional GEE / RS feature summary */
  remoteSensingSummary?: Record<string, unknown>;
  /**
   * Section B — reforestation / conversion potential on plantable covers.
   * Separate from current land-cover carbon (the main fields above = Section A).
   */
  reforestationPotential?: Record<string, unknown>;
  /** Explicit labels for dual reporting */
  sectionALabel?: string;
  sectionBLabel?: string;
}

export interface ICalculation extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  regionId: Types.ObjectId;
  createdBy: Types.ObjectId;
  /** Detected or effective land type used for this run (RS-driven) */
  landType: string;
  /** User/region label before detection, if different */
  priorLandType?: string;
  status: CalculationStatus;
  errorMessage?: string;
  parameters: {
    projectionYears: number;
    useGee: boolean;
    includeMethaneNote: boolean;
    regionalOverrides?: Record<string, number>;
  };
  /** Current effective result (may include analyst adjustments) */
  result?: ICalculationResult;
  /** Immutable RS baseline at first completion */
  originalResult?: ICalculationResult;
  reviewStatus?: ReviewStatus;
  /** Classified land-cover map for review UI (cached) */
  reviewMap?: {
    classifiedMapBase64?: string;
    classifiedMapUrl?: string;
    satelliteThumbBase64?: string;
    landCoverLegend?: unknown[];
    fetchedAt?: string;
  };
  adjustments?: Array<{
    id: string;
    at: string;
    byUserId: string;
    byName?: string;
    subtype: string;
    label: string;
    field: string;
    from: number | string;
    to: number | string;
    justification?: string;
    requiresJustification: boolean;
    justificationProvided: boolean;
  }>;
  reviewNotes?: string;
  approvedAt?: Date;
  approvedBy?: Types.ObjectId;
  /** Agent reasoning for land-cover ID + pathway selection */
  reasoningRuns?: unknown[];
  startedAt?: Date;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const subtypeSchema = new Schema(
  {
    subtype: String,
    label: String,
    areaHa: Number,
    rateTcPerHaYr: Number,
    rateLow: Number,
    rateHigh: Number,
    annualSequestrationTc: Number,
    annualSequestrationTcLow: Number,
    annualSequestrationTcHigh: Number,
    annualSequestrationTco2e: Number,
    notes: String,
  },
  { _id: false }
);

const resultSchema = new Schema(
  {
    totalAreaHa: Number,
    annualSequestrationTc: Number,
    annualSequestrationTcLow: Number,
    annualSequestrationTcHigh: Number,
    annualSequestrationTco2e: Number,
    annualSequestrationTco2eLow: Number,
    annualSequestrationTco2eHigh: Number,
    projectionYears: Number,
    projectedTotalTc: Number,
    projectedTotalTco2e: Number,
    breakdown: [subtypeSchema],
    uncertaintyFraction: Number,
    method: String,
    caveats: [String],
    remoteSensingSummary: Schema.Types.Mixed,
    reforestationPotential: Schema.Types.Mixed,
    sectionALabel: String,
    sectionBLabel: String,
  },
  { _id: false }
);

const calculationSchema = new Schema<ICalculation>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    regionId: {
      type: Schema.Types.ObjectId,
      ref: 'Region',
      required: true,
      index: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    landType: { type: String, required: true, default: 'auto' },
    priorLandType: { type: String },
    status: {
      type: String,
      enum: ['pending', 'running', 'completed', 'failed'],
      default: 'pending',
    },
    errorMessage: String,
    parameters: {
      projectionYears: { type: Number, default: 20 },
      useGee: { type: Boolean, default: true },
      includeMethaneNote: { type: Boolean, default: true },
      regionalOverrides: Schema.Types.Mixed,
    },
    result: resultSchema,
    originalResult: resultSchema,
    reviewStatus: {
      type: String,
      enum: ['not_applicable', 'pending_review', 'adjusted', 'approved'],
      default: 'not_applicable',
    },
    reviewMap: Schema.Types.Mixed,
    adjustments: {
      type: [
        {
          id: String,
          at: String,
          byUserId: String,
          byName: String,
          subtype: String,
          label: String,
          field: String,
          from: Schema.Types.Mixed,
          to: Schema.Types.Mixed,
          justification: String,
          requiresJustification: Boolean,
          justificationProvided: Boolean,
        },
      ],
      default: [],
    },
    reviewNotes: String,
    approvedAt: Date,
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reasoningRuns: { type: [Schema.Types.Mixed], default: [] },
    startedAt: Date,
    completedAt: Date,
  },
  { timestamps: true }
);

calculationSchema.index({ organizationId: 1, createdAt: -1 });

export const Calculation = mongoose.model<ICalculation>('Calculation', calculationSchema);

/** Convert t C → t CO2e */
export const C_TO_CO2E = 3.67;
