import mongoose, { Document, Schema, Types } from 'mongoose';

export type SpeciesScreeningStatus = 'draft' | 'screening' | 'ready' | 'failed';

export interface ISpeciesScreening extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  createdBy: Types.ObjectId;
  name: string;
  description?: string;
  center: {
    type: 'Point';
    coordinates: [number, number];
  };
  radiiKm: number[];
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: unknown;
  };
  areaHa?: number;
  status: SpeciesScreeningStatus;
  locationLabel?: string;
  result?: Record<string, unknown>;
  report?: {
    title: string;
    summary: string;
    bodyMarkdown: string;
    package?: Record<string, unknown>;
    generatedAt?: string;
  };
  reasoningRuns: unknown[];
  errorMessage?: string;
  datasetVersion?: string;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<ISpeciesScreening>(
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
    center: {
      type: { type: String, enum: ['Point'], required: true },
      coordinates: { type: [Number], required: true },
    },
    radiiKm: { type: [Number], required: true },
    geometry: {
      type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
      coordinates: { type: Schema.Types.Mixed, required: true },
    },
    areaHa: Number,
    status: {
      type: String,
      enum: ['draft', 'screening', 'ready', 'failed'],
      default: 'draft',
    },
    locationLabel: String,
    result: Schema.Types.Mixed,
    report: Schema.Types.Mixed,
    reasoningRuns: { type: [Schema.Types.Mixed], default: [] },
    errorMessage: String,
    datasetVersion: String,
  },
  { timestamps: true }
);

schema.index({ organizationId: 1, updatedAt: -1 });
schema.index({ center: '2dsphere' });

export const SpeciesScreening = mongoose.model<ISpeciesScreening>(
  'SpeciesScreening',
  schema
);
