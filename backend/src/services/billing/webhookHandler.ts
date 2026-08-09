import type Stripe from 'stripe';
import { StripeEvent } from '../../models/StripeEvent';
import { Organization } from '../../models/Organization';
import { getStripe } from './stripeClient';
import {
  applySubscriptionToOrg,
  downgradeOrgToTrial,
  findOrgByStripeCustomer,
  findOrgBySubscription,
} from './syncLicense';

export async function handleStripeWebhookEvent(
  event: Stripe.Event
): Promise<{ ok: boolean; skipped?: boolean; detail?: string }> {
  // Idempotency
  try {
    await StripeEvent.create({
      eventId: event.id,
      type: event.type,
      processedAt: new Date(),
    });
  } catch (err: unknown) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? (err as { code?: number }).code
        : undefined;
    if (code === 11000) {
      return { ok: true, skipped: true, detail: 'duplicate event' };
    }
    throw err;
  }

  const stripe = getStripe();

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode !== 'subscription') break;
      const orgId = session.metadata?.organizationId;
      const customerId =
        typeof session.customer === 'string'
          ? session.customer
          : session.customer?.id;
      const subId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription?.id;

      if (!orgId || !subId) {
        return { ok: true, detail: 'missing org or subscription on session' };
      }

      const org = await Organization.findById(orgId);
      if (!org) return { ok: true, detail: 'org not found' };

      if (customerId) org.stripeCustomerId = customerId;
      const subscription = await stripe.subscriptions.retrieve(subId);
      await applySubscriptionToOrg(org, subscription);
      return { ok: true, detail: 'checkout applied' };
    }

    case 'customer.subscription.created':
    case 'customer.subscription.updated': {
      const subscription = event.data.object as Stripe.Subscription;
      const org =
        (await findOrgBySubscription(subscription.id)) ||
        (await findOrgByStripeCustomer(
          typeof subscription.customer === 'string'
            ? subscription.customer
            : subscription.customer.id
        )) ||
        (subscription.metadata?.organizationId
          ? await Organization.findById(subscription.metadata.organizationId)
          : null);

      if (!org) {
        return { ok: true, detail: 'org not found for subscription' };
      }
      await applySubscriptionToOrg(org, subscription);
      return { ok: true, detail: 'subscription synced' };
    }

    case 'customer.subscription.deleted': {
      const subscription = event.data.object as Stripe.Subscription;
      const org =
        (await findOrgBySubscription(subscription.id)) ||
        (await findOrgByStripeCustomer(
          typeof subscription.customer === 'string'
            ? subscription.customer
            : subscription.customer.id
        ));
      if (!org) return { ok: true, detail: 'org not found' };
      await downgradeOrgToTrial(org);
      return { ok: true, detail: 'subscription cancelled' };
    }

    case 'invoice.paid': {
      // Refresh period end on successful invoice
      const invoice = event.data.object as Stripe.Invoice;
      const subRef = invoice.subscription;
      const subId =
        typeof subRef === 'string' ? subRef : subRef && 'id' in subRef ? subRef.id : null;
      if (!subId) break;
      const subscription = await stripe.subscriptions.retrieve(subId);
      const org =
        (await findOrgBySubscription(subId)) ||
        (await findOrgByStripeCustomer(
          typeof subscription.customer === 'string'
            ? subscription.customer
            : subscription.customer.id
        ));
      if (org) await applySubscriptionToOrg(org, subscription);
      return { ok: true, detail: 'invoice.paid synced' };
    }

    case 'invoice.payment_failed': {
      // Leave status; Stripe dunning. Optionally mark past_due via subscription.updated
      return { ok: true, detail: 'payment_failed noted' };
    }

    default:
      return { ok: true, detail: `ignored ${event.type}` };
  }

  return { ok: true };
}
