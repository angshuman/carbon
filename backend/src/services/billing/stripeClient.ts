import Stripe from 'stripe';
import { env } from '../../config/env';

let stripe: Stripe | null = null;

export function isStripeConfigured(): boolean {
  const k = env.stripeSecretKey;
  return Boolean(
    k &&
      (k.startsWith('sk_') || k.startsWith('rk_') || k.startsWith('rkcs_'))
  );
}

export function getStripe(): Stripe {
  if (!env.stripeSecretKey) {
    throw new Error('STRIPE_SECRET_KEY is not set');
  }
  if (!stripe) {
    stripe = new Stripe(env.stripeSecretKey, {
      // Pin a recent stable API; SDK types track current
      apiVersion: '2025-02-24.acacia',
      typescript: true,
      appInfo: {
        name: 'Carbon Capture Estimator',
        version: '1.0.0',
      },
    });
  }
  return stripe;
}
