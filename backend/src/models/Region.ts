import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * A user-defined area of interest (AOI).
 * Geometry is GeoJSON Polygon or MultiPolygon.
 * Source tracks how the region was created (map draw, geocode, Google Earth import).
 */
export type RegionSource = 'map_draw' | 'geocode' | 'google_earth' | 'geojson_upload' | 'kml_upload';

export interface IRegionGeometry {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

export interface IRegion extends Document {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  createdBy: Types.ObjectId;
  name: string;
  description?: string;
  /** Primary land type slug for this region, e.g. "wetland". Extensible later. */
  landType: string;
  geometry: IRegionGeometry;
  /** Optional center point for map pin / search results */
  center?: {
    type: 'Point';
    coordinates: [number, number]; // [lng, lat]
  };
  areaHa?: number;
  source: RegionSource;
  /** External ids (Google Earth place id, Maps place_id, etc.) */
  externalRefs?: {
    googleEarthAssetId?: string;
    googlePlaceId?: string;
    address?: string;
  };
  tags: string[];
  /**
   * Project-level index of agent reasoning runs (report generation, etc.).
   * Full entry detail lives on the Report; this keeps an audit trail on the AOI/project.
   */
  agentRuns?: Array<{
    runId: string;
    reportId?: string;
    agent: string;
    goal: string;
    status: string;
    startedAt: string;
    completedAt?: string;
    summary?: string;
    entryCount?: number;
    warningCount?: number;
    errorCount?: number;
  }>;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const regionSchema = new Schema<IRegion>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true },
    description: { type: String },
    /** auto/detect = not yet classified; updated by calculation agent from live RS */
    landType: { type: String, required: true, default: 'auto', index: true },
    geometry: {
      type: { type: String, enum: ['Polygon', 'MultiPolygon'], required: true },
      coordinates: { type: Schema.Types.Mixed, required: true },
    },
    center: {
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: { type: [Number] },
    },
    areaHa: { type: Number },
    source: {
      type: String,
      enum: ['map_draw', 'geocode', 'google_earth', 'geojson_upload', 'kml_upload'],
      default: 'map_draw',
    },
    externalRefs: {
      googleEarthAssetId: String,
      googlePlaceId: String,
      address: String,
    },
    tags: { type: [String], default: [] },
    agentRuns: {
      type: [
        {
          runId: String,
          reportId: String,
          agent: String,
          goal: String,
          status: String,
          startedAt: String,
          completedAt: String,
          summary: String,
          entryCount: Number,
          warningCount: Number,
          errorCount: Number,
        },
      ],
      default: [],
    },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

regionSchema.index({ organizationId: 1, name: 1 });
regionSchema.index({ center: '2dsphere' });

export const Region = mongoose.model<IRegion>('Region', regionSchema);
