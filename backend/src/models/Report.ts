import mongoose, { Document, Schema, Types } from 'mongoose';

export type ReportStatus = 'draft' | 'generating' | 'ready' | 'failed' | 'archived';
export type ReportFormat = 'markdown' | 'pdf' | 'json';

export interface IReportVersion {
  version: number;
  title: string;
  summary: string;
  bodyMarkdown: string;
  generatedBy: 'user' | 'openai' | 'template';
  createdAt: Date;
  createdBy?: Types.ObjectId;
}

export interface IReport extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  regionId: Types.ObjectId;
  calculationId: Types.ObjectId;
  createdBy: Types.ObjectId;
  title: string;
  status: ReportStatus;
  format: ReportFormat;
  /** Current published content */
  summary: string;
  bodyMarkdown: string;
  /** Optional AI narrative extras */
  aiInsights?: string;
  /** Version history for update/manage */
  versions: IReportVersion[];
  currentVersion: number;
  tags: string[];
  errorMessage?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const versionSchema = new Schema(
  {
    version: Number,
    title: String,
    summary: String,
    bodyMarkdown: String,
    generatedBy: { type: String, enum: ['user', 'openai', 'template'] },
    createdAt: { type: Date, default: Date.now },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);

const reportSchema = new Schema<IReport>(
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
    },
    calculationId: {
      type: Schema.Types.ObjectId,
      ref: 'Calculation',
      required: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['draft', 'generating', 'ready', 'failed', 'archived'],
      default: 'draft',
    },
    format: {
      type: String,
      enum: ['markdown', 'pdf', 'json'],
      default: 'markdown',
    },
    summary: { type: String, default: '' },
    bodyMarkdown: { type: String, default: '' },
    aiInsights: String,
    versions: { type: [versionSchema], default: [] },
    currentVersion: { type: Number, default: 1 },
    tags: { type: [String], default: [] },
    errorMessage: String,
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true }
);

reportSchema.index({ organizationId: 1, updatedAt: -1 });

export const Report = mongoose.model<IReport>('Report', reportSchema);
