import mongoose, { Document, Schema, Types } from 'mongoose';

export type CalculationStatus = 'pending' | 'running' | 'completed' | 'failed';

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
}

export interface ICalculation extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  regionId: Types.ObjectId;
  createdBy: Types.ObjectId;
  landType: string;
  status: CalculationStatus;
  errorMessage?: string;
  parameters: {
    projectionYears: number;
    useGee: boolean;
    includeMethaneNote: boolean;
    regionalOverrides?: Record<string, number>;
  };
  result?: ICalculationResult;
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
    landType: { type: String, required: true, default: 'wetland' },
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
    startedAt: Date,
    completedAt: Date,
  },
  { timestamps: true }
);

calculationSchema.index({ organizationId: 1, createdAt: -1 });

export const Calculation = mongoose.model<ICalculation>('Calculation', calculationSchema);

/** Convert t C → t CO2e */
export const C_TO_CO2E = 3.67;
