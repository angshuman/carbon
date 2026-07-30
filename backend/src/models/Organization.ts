import mongoose, { Document, Schema, Types } from 'mongoose';

/**
 * License tiers for future commercial rollout.
 * Seats, expiry, and feature flags live on the org so we can gate API usage.
 */
export type LicenseStatus = 'trial' | 'active' | 'expired' | 'suspended' | 'cancelled';
export type LicenseTier = 'trial' | 'starter' | 'professional' | 'enterprise';

export interface IOrganization extends Document {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  licenseStatus: LicenseStatus;
  licenseTier: LicenseTier;
  maxSeats: number;
  licenseExpiresAt?: Date;
  licenseKey?: string;
  features: {
    maxRegions: number;
    maxReports: number;
    geeAnalysis: boolean;
    aiReports: boolean;
    exportPdf: boolean;
    multiLandTypes: boolean;
  };
  contactEmail?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const featuresSchema = new Schema(
  {
    maxRegions: { type: Number, default: 25 },
    maxReports: { type: Number, default: 50 },
    geeAnalysis: { type: Boolean, default: true },
    aiReports: { type: Boolean, default: true },
    exportPdf: { type: Boolean, default: true },
    multiLandTypes: { type: Boolean, default: false },
  },
  { _id: false }
);

const organizationSchema = new Schema<IOrganization>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    licenseStatus: {
      type: String,
      enum: ['trial', 'active', 'expired', 'suspended', 'cancelled'],
      default: 'trial',
    },
    licenseTier: {
      type: String,
      enum: ['trial', 'starter', 'professional', 'enterprise'],
      default: 'trial',
    },
    maxSeats: { type: Number, default: 5, min: 1 },
    licenseExpiresAt: { type: Date },
    licenseKey: { type: String },
    features: { type: featuresSchema, default: () => ({}) },
    contactEmail: { type: String },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

organizationSchema.methods.isLicenseValid = function (): boolean {
  if (this.licenseStatus === 'suspended' || this.licenseStatus === 'cancelled') {
    return false;
  }
  if (this.licenseStatus === 'expired') return false;
  if (this.licenseExpiresAt && this.licenseExpiresAt < new Date()) return false;
  return true;
};

export const Organization = mongoose.model<IOrganization>(
  'Organization',
  organizationSchema
);
