import mongoose, { Document, Schema, Types } from 'mongoose';

export type ReforestationStatus =
  | 'draft'
  | 'requirements_ready'
  | 'plan_ready'
  | 'approved'
  | 'failed';

export interface IReforestationProject extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  createdBy: Types.ObjectId;
  name: string;
  description?: string;
  /** Optional link to existing ground-analysis region */
  regionId?: Types.ObjectId;
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
  areaHa?: number;
  status: ReforestationStatus;
  /** User intent inputs */
  intent: Record<string, unknown>;
  /** Output of requirements agent */
  requirements?: Record<string, unknown>;
  /** Output of planting plan analysis */
  actionPlan?: Record<string, unknown>;
  /** Generated report content (like ground analysis) */
  report?: {
    title: string;
    summary: string;
    bodyMarkdown: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    package?: any;
    generatedAt?: string;
  };
  reasoningRuns: unknown[];
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reforestationSchema = new Schema<IReforestationProject>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true },
    description: String,
    regionId: { type: Schema.Types.ObjectId, ref: 'Region' },
    geometry: {
      type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
      coordinates: { type: Schema.Types.Mixed, required: true },
    },
    areaHa: Number,
    status: {
      type: String,
      enum: ['draft', 'requirements_ready', 'plan_ready', 'approved', 'failed'],
      default: 'draft',
    },
    intent: { type: Schema.Types.Mixed, default: {} },
    requirements: Schema.Types.Mixed,
    actionPlan: Schema.Types.Mixed,
    report: Schema.Types.Mixed,
    reasoningRuns: { type: [Schema.Types.Mixed], default: [] },
    errorMessage: String,
  },
  { timestamps: true }
);

reforestationSchema.index({ organizationId: 1, updatedAt: -1 });

export const ReforestationProject = mongoose.model<IReforestationProject>(
  'ReforestationProject',
  reforestationSchema
);
