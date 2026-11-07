import type Stripe from 'stripe';
import {
  Organization,
  type IOrganization,
  type LicenseStatus,
} from '../../models/Organization';
import { planForPriceId } from './plans';

/**
 * Apply Stripe subscription state onto an Organization license.
 */
export async function applySubscriptionToOrg(
  org: IOrganization,
  subscription: Stripe.Subscription
): Promise<IOrganization> {
  const priceId =
    typeof subscription.items.data[0]?.price?.id === 'string'
      ? subscription.items.data[0].price.id
      : undefined;

  const plan = priceId ? planForPriceId(priceId) : undefined;

  org.stripeSubscriptionId = subscription.id;
  if (priceId) org.stripePriceId = priceId;
  if (typeof subscription.customer === 'string') {
    org.stripeCustomerId = subscription.customer;
  } else if (subscription.customer && typeof subscription.customer === 'object') {
    org.stripeCustomerId = subscription.customer.id;
  }

  // Platform free-usage grants are not overwritten by Stripe
  if (org.freeUsage) {
    org.stripeSubscriptionId = subscription.id;
    if (priceId) org.stripePriceId = priceId;
    await org.save();
    return org;
  }

  if (plan) {
    org.licenseTier = plan.tier;
    org.maxSeats = plan.maxSeats;
    org.features = {
      ...org.features,
      ...plan.features,
      multiLandTypes: true, // always on; not a billing dimension
    };
  }

  const status = mapStripeStatus(subscription.status);
  org.licenseStatus = status;

  // Period end as license expiry for display / soft gate
  const periodEnd = subscription.current_period_end;
  if (typeof periodEnd === 'number') {
    org.licenseExpiresAt = new Date(periodEnd * 1000);
  }

  // Active subscriptions shouldn't be hard-expired mid-period
  if (status === 'active' || status === 'trial') {
    // Keep expires as period end for UI; requireValidLicense allows trial+active
  }

  await org.save();
  return org;
}

export function mapStripeStatus(
  stripeStatus: Stripe.Subscription.Status
): LicenseStatus {
  switch (stripeStatus) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trial';
    case 'past_due':
      // Soft: still active so work isn't blocked on first failure; dunning continues
      return 'active';
    case 'canceled':
    case 'unpaid':
      return 'cancelled';
    case 'incomplete':
    case 'incomplete_expired':
    case 'paused':
      return 'suspended';
    default:
      return 'suspended';
  }
}

export async function findOrgByStripeCustomer(
  customerId: string
): Promise<IOrganization | null> {
  return Organization.findOne({ stripeCustomerId: customerId });
}

export async function findOrgBySubscription(
  subscriptionId: string
): Promise<IOrganization | null> {
  return Organization.findOne({ stripeSubscriptionId: subscriptionId });
}

/** Clear paid license fields when sub fully ends */
export async function downgradeOrgToTrial(org: IOrganization): Promise<void> {
  if (org.freeUsage) {
    // Keep free grant; only clear Stripe ids
    org.stripeSubscriptionId = undefined;
    org.stripePriceId = undefined;
    await org.save();
    return;
  }
  org.licenseStatus = 'cancelled';
  org.licenseTier = 'trial';
  org.stripeSubscriptionId = undefined;
  org.stripePriceId = undefined;
  org.maxSeats = Math.min(org.maxSeats, 3);
  // After cancel, fall back to trial-like limits (lifetime counter still applies)
  org.features = {
    maxRegions: 10,
    maxReports: 1,
    maxAoiAreaHa: 2_500,
    geeAnalysis: true,
    aiReports: true,
    exportPdf: false,
    multiLandTypes: true,
  };
  await org.save();
}
