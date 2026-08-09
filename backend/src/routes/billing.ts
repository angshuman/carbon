import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate, requireRoles } from '../middleware/auth';
import { Organization } from '../models/Organization';
import { AppError, NotFoundError } from '../utils/errors';
import { env } from '../config/env';
import { getStripe, isStripeConfigured } from '../services/billing/stripeClient';
import {
  listConfiguredPlans,
  planForTier,
  priceIdForTier,
  type PaidTier,
} from '../services/billing/plans';
import { handleStripeWebhookEvent } from '../services/billing/webhookHandler';

const router = Router();

/** Public-ish plans list (auth optional but we use auth for consistency) */
router.get('/plans', authenticate, async (_req, res) => {
  res.json({
    configured: isStripeConfigured(),
    trialDays: env.stripeTrialDays,
    plans: listConfiguredPlans().map((p) => ({
      tier: p.tier,
      name: p.name,
      description: p.description,
      priceLabel: p.priceLabel,
      maxSeats: p.maxSeats,
      features: p.features,
      configured: p.configured,
      // Never send secret keys; price id is ok for checkout reference
      priceId: p.configured ? p.priceId : null,
    })),
  });
});

router.get('/status', authenticate, async (req, res) => {
  const org = await Organization.findById(req.user!.organizationId);
  if (!org) throw new NotFoundError('Organization not found');
  res.json({
    stripeConfigured: isStripeConfigured(),
    billing: {
      licenseStatus: org.licenseStatus,
      licenseTier: org.licenseTier,
      maxSeats: org.maxSeats,
      licenseExpiresAt: org.licenseExpiresAt,
      stripeCustomerId: org.stripeCustomerId || null,
      stripeSubscriptionId: org.stripeSubscriptionId || null,
      stripePriceId: org.stripePriceId || null,
      hasActiveSubscription: Boolean(org.stripeSubscriptionId),
    },
  });
});

/**
 * Create Stripe Checkout Session (subscription mode).
 * Redirect browser to session.url
 */
router.post(
  '/checkout',
  authenticate,
  requireRoles('owner', 'admin'),
  async (req, res) => {
    if (!isStripeConfigured()) {
      throw new AppError('Stripe is not configured on this server', 503, 'STRIPE_OFF');
    }

    const body = z
      .object({
        tier: z.enum(['starter', 'professional', 'enterprise']),
      })
      .parse(req.body);

    const priceId = priceIdForTier(body.tier as PaidTier);
    if (!priceId) {
      throw new AppError(
        `Price for tier "${body.tier}" is not configured (set STRIPE_PRICE_${body.tier.toUpperCase()})`,
        400,
        'PRICE_MISSING'
      );
    }

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    const stripe = getStripe();
    const appUrl = env.appPublicUrl.replace(/\/$/, '');

    // Ensure Stripe Customer
    let customerId = org.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        name: org.name,
        email: org.contactEmail || req.user!.email,
        metadata: {
          organizationId: org._id.toString(),
          organizationSlug: org.slug,
        },
      });
      customerId = customer.id;
      org.stripeCustomerId = customerId;
      await org.save();
    }

    const trialDays = env.stripeTrialDays > 0 ? env.stripeTrialDays : undefined;

    // integration_identifier optional on older API — skip if not supported
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: org._id.toString(),
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${appUrl}/org?billing=success`,
      cancel_url: `${appUrl}/org?billing=cancel`,
      // Do NOT set payment_method_types — dynamic payment methods
      subscription_data: {
        metadata: {
          organizationId: org._id.toString(),
          tier: body.tier,
        },
        ...(trialDays
          ? { trial_period_days: trialDays }
          : {}),
      },
      metadata: {
        organizationId: org._id.toString(),
        tier: body.tier,
      },
      allow_promotion_codes: true,
    });

    res.json({
      url: session.url,
      sessionId: session.id,
      plan: planForTier(body.tier)?.name,
    });
  }
);

/** Stripe Customer Portal — manage card, cancel, invoices */
router.post(
  '/portal',
  authenticate,
  requireRoles('owner', 'admin'),
  async (req, res) => {
    if (!isStripeConfigured()) {
      throw new AppError('Stripe is not configured on this server', 503, 'STRIPE_OFF');
    }

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');
    if (!org.stripeCustomerId) {
      throw new AppError(
        'No Stripe customer yet — subscribe to a plan first.',
        400,
        'NO_CUSTOMER'
      );
    }

    const stripe = getStripe();
    const appUrl = env.appPublicUrl.replace(/\/$/, '');
    const portal = await stripe.billingPortal.sessions.create({
      customer: org.stripeCustomerId,
      return_url: `${appUrl}/org`,
    });

    res.json({ url: portal.url });
  }
);

/**
 * Stripe webhook — must be mounted with express.raw() body.
 * Signature verified with STRIPE_WEBHOOK_SECRET.
 */
export async function stripeWebhookHandler(
  req: Request,
  res: Response
): Promise<void> {
  if (!isStripeConfigured()) {
    res.status(503).send('Stripe not configured');
    return;
  }

  const sig = req.headers['stripe-signature'];
  if (!sig || !env.stripeWebhookSecret) {
    res.status(400).send('Missing stripe-signature or webhook secret');
    return;
  }

  const stripe = getStripe();
  let event: import('stripe').Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body as Buffer,
      sig,
      env.stripeWebhookSecret
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid signature';
    console.error('[stripe webhook] signature failed', msg);
    res.status(400).send(`Webhook Error: ${msg}`);
    return;
  }

  try {
    const result = await handleStripeWebhookEvent(event);
    console.log(`[stripe webhook] ${event.type}`, result);
    res.json({ received: true, ...result });
  } catch (err) {
    console.error('[stripe webhook] handler error', err);
    res.status(500).json({ error: 'Webhook handler failed' });
  }
}

export default router;
