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
    /** Combined ground + reforestation reports */
    maxReports: number;
    /** Max single AOI size (hectares) for map draw / import / reforestation */
    maxAoiAreaHa: number;
    geeAnalysis: boolean;
    aiReports: boolean;
    exportPdf: boolean;
    /** @deprecated not used for billing; land types always available */
    multiLandTypes?: boolean;
  };
  /**
   * Platform-admin grant: free unlimited-ish usage (skips Stripe + soft caps
   * unless admin set explicit feature numbers). License treated as valid.
   */
  freeUsage?: boolean;
  /** Optional note from platform admin */
  adminNotes?: string;
  /**
   * Lifetime report generations (ground + reforestation first-time).
   * Never decreases when a report is archived/deleted — prevents quota reset.
   */
  reportsGeneratedLifetime?: number;
  /** Stripe Customer id (cus_…) */
  stripeCustomerId?: string;
  /** Active Stripe Subscription id (sub_…) */
  stripeSubscriptionId?: string;
  /** Current Stripe Price id (price_…) */
  stripePriceId?: string;
  contactEmail?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const featuresSchema = new Schema(
  {
    maxRegions: { type: Number, default: 25 },
    maxReports: { type: Number, default: 50 },
    maxAoiAreaHa: { type: Number, default: 10_000 },
    geeAnalysis: { type: Boolean, default: true },
    aiReports: { type: Boolean, default: true },
    exportPdf: { type: Boolean, default: true },
    multiLandTypes: { type: Boolean, default: true },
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
    freeUsage: { type: Boolean, default: false, index: true },
    adminNotes: { type: String },
    reportsGeneratedLifetime: { type: Number, default: 0, min: 0 },
    stripeCustomerId: { type: String, index: true, sparse: true },
    stripeSubscriptionId: { type: String, index: true, sparse: true },
    stripePriceId: { type: String },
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
