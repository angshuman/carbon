import mongoose, { Document, Schema, Types } from 'mongoose';
import type { ReasoningRun } from '../services/agentTrace';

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
  /** Agent run id that produced this version (if any) */
  reasoningRunId?: string;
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
  /**
   * Structured client report package: coordinates, imagery refs, area/carbon
   * breakdown, computation steps, chart specs.
   */
  package?: Record<string, unknown>;
  /**
   * Agent reasoning runs for this report (append-only audit trail).
   * Stays with the report/project for the life of the asset.
   */
  reasoningRuns: ReasoningRun[];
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
    reasoningRunId: String,
  },
  { _id: false }
);

const reasoningEntrySchema = new Schema(
  {
    id: String,
    ts: String,
    phase: String,
    level: {
      type: String,
      enum: [
        'thought',
        'action',
        'observation',
        'decision',
        'warning',
        'error',
        'result',
      ],
    },
    message: String,
    data: Schema.Types.Mixed,
    durationMs: Number,
  },
  { _id: false }
);

const reasoningRunSchema = new Schema(
  {
    runId: String,
    startedAt: String,
    completedAt: String,
    status: { type: String, enum: ['running', 'completed', 'failed'] },
    agent: String,
    goal: String,
    organizationId: String,
    regionId: String,
    calculationId: String,
    reportId: String,
    entries: { type: [reasoningEntrySchema], default: [] },
    summary: String,
    metrics: Schema.Types.Mixed,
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
    package: { type: Schema.Types.Mixed },
    reasoningRuns: { type: [reasoningRunSchema], default: [] },
    versions: { type: [versionSchema], default: [] },
    currentVersion: { type: Number, default: 1 },
    tags: { type: [String], default: [] },
    errorMessage: String,
    metadata: Schema.Types.Mixed,
  },
  { timestamps: true }
);

reportSchema.index({ organizationId: 1, updatedAt: -1 });
reportSchema.index({ regionId: 1, updatedAt: -1 });
reportSchema.index({ 'reasoningRuns.runId': 1 });

export const Report = mongoose.model<IReport>('Report', reportSchema);
