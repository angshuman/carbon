/**
 * Idempotent Stripe catalog setup — no Dashboard clicks required.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=sk_test_... npx tsx src/scripts/setupStripe.ts
 *   # or with key already in backend/.env:
 *   npm run stripe:setup -w backend
 *
 * Creates (if missing) Products + monthly Prices for starter / professional /
 * enterprise, enables a basic Customer Portal config when possible, and
 * merges price IDs into backend/.env.
 */
import fs from 'fs';
import path from 'path';
import Stripe from 'stripe';
import dotenv from 'dotenv';

const envPath = path.resolve(__dirname, '../../.env');
dotenv.config({ path: envPath });

const APP = 'carbon_capture';

const CATALOG = [
  {
    tier: 'starter',
    name: 'Carbon Capture — Starter',
    description: 'Solo / small teams — ground analysis & reforestation screening.',
    unitAmount: 4900,
    envKey: 'STRIPE_PRICE_STARTER',
  },
  {
    tier: 'professional',
    name: 'Carbon Capture — Professional',
    description: 'Growing teams — higher limits and multi-land-type features.',
    unitAmount: 14900,
    envKey: 'STRIPE_PRICE_PROFESSIONAL',
  },
  {
    tier: 'enterprise',
    name: 'Carbon Capture — Enterprise',
    description: 'High limits for multi-project operators and consultancies.',
    unitAmount: 49900,
    envKey: 'STRIPE_PRICE_ENTERPRISE',
  },
] as const;

async function main() {
  const key = process.env.STRIPE_SECRET_KEY;
  const keyOk =
    key &&
    (key.startsWith('sk_') ||
      key.startsWith('rk_') ||
      key.startsWith('rkcs_'));
  if (!key || !keyOk) {
    console.error(`
Missing STRIPE_SECRET_KEY.

Get a temporary sandbox (no Dashboard required):
  stripe sandbox create --from-git --non-interactive

Then:
  export STRIPE_SECRET_KEY='…secret_key from output…'
  npm run stripe:setup -w backend
`);
    process.exit(1);
  }

  const stripe = new Stripe(key, {
    apiVersion: '2025-02-24.acacia',
    typescript: true,
  });

  const mode = key.includes('live') ? 'LIVE' : 'TEST';
  console.log(`Stripe setup (${mode} mode)…\n`);

  const prices: Record<string, string> = {};

  for (const item of CATALOG) {
    // Search existing by metadata
    const found = await stripe.products.search({
      query: `metadata["app"]:"${APP}" AND metadata["tier"]:"${item.tier}" AND active:"true"`,
      limit: 1,
    });

    let product = found.data[0];
    let priceId: string | undefined;

    if (product) {
      console.log(`✓ Product exists: ${product.name} (${product.id})`);
      if (typeof product.default_price === 'string') {
        priceId = product.default_price;
      } else if (product.default_price && typeof product.default_price === 'object') {
        priceId = product.default_price.id;
      }
      if (!priceId) {
        const list = await stripe.prices.list({
          product: product.id,
          active: true,
          limit: 5,
        });
        const monthly = list.data.find(
          (p) => p.recurring?.interval === 'month' && p.unit_amount === item.unitAmount
        );
        priceId = monthly?.id || list.data[0]?.id;
      }
    } else {
      product = await stripe.products.create({
        name: item.name,
        description: item.description,
        metadata: { app: APP, tier: item.tier },
        default_price_data: {
          currency: 'usd',
          unit_amount: item.unitAmount,
          recurring: { interval: 'month' },
        },
      });
      console.log(`+ Created product: ${product.name} (${product.id})`);
      priceId =
        typeof product.default_price === 'string'
          ? product.default_price
          : product.default_price?.id;
    }

    if (!priceId) {
      const price = await stripe.prices.create({
        product: product.id,
        currency: 'usd',
        unit_amount: item.unitAmount,
        recurring: { interval: 'month' },
        metadata: { app: APP, tier: item.tier },
      });
      priceId = price.id;
      await stripe.products.update(product.id, { default_price: priceId });
      console.log(`+ Created price: ${priceId}`);
    } else {
      console.log(`  price: ${priceId} ($${(item.unitAmount / 100).toFixed(2)}/mo)`);
    }

    prices[item.envKey] = priceId;
  }

  // Customer Portal configuration (cancel + payment method + invoices)
  try {
    const configs = await stripe.billingPortal.configurations.list({ limit: 1 });
    if (configs.data.length === 0) {
      const portalProducts: Array<{ product: string; prices: string[] }> = [];
      for (const priceId of Object.values(prices)) {
        const price = await stripe.prices.retrieve(priceId);
        const productId =
          typeof price.product === 'string' ? price.product : price.product.id;
        portalProducts.push({ product: productId, prices: [priceId] });
      }
      await stripe.billingPortal.configurations.create({
        business_profile: {
          headline: 'Carbon Capture — manage your subscription',
        },
        features: {
          customer_update: {
            enabled: true,
            allowed_updates: ['email', 'address'],
          },
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          subscription_cancel: {
            enabled: true,
            mode: 'at_period_end',
          },
          subscription_update: {
            enabled: true,
            default_allowed_updates: ['price'],
            proration_behavior: 'create_prorations',
            products: portalProducts,
          },
        },
      });
      console.log('+ Created Customer Portal configuration');
    } else {
      console.log(`✓ Customer Portal configuration exists (${configs.data[0].id})`);
    }
  } catch (err) {
    console.warn(
      '⚠ Portal configuration skipped:',
      err instanceof Error ? err.message : err
    );
  }

  // Merge into .env
  const updates: Record<string, string> = {
    ...prices,
    STRIPE_SECRET_KEY: key,
    APP_PUBLIC_URL: process.env.APP_PUBLIC_URL || 'http://localhost:3000',
    STRIPE_TRIAL_DAYS: process.env.STRIPE_TRIAL_DAYS || '0',
  };

  upsertEnv(envPath, updates);

  console.log(`\nWrote price IDs → ${envPath}`);
  console.log('\nNext (webhooks, local):');
  console.log('  stripe listen --forward-to localhost:8000/api/billing/webhook');
  console.log('  # paste whsec_… into backend/.env as STRIPE_WEBHOOK_SECRET');
  console.log('\nThen restart the API and open /org → Subscribe.');
}

function upsertEnv(file: string, vars: Record<string, string>) {
  let content = '';
  if (fs.existsSync(file)) {
    content = fs.readFileSync(file, 'utf8');
  } else {
    content = `# Generated / updated by stripe:setup\n`;
  }

  for (const [k, v] of Object.entries(vars)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    if (re.test(content)) {
      content = content.replace(re, line);
    } else {
      if (!content.endsWith('\n')) content += '\n';
      content += `${line}\n`;
    }
  }

  fs.writeFileSync(file, content, 'utf8');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
