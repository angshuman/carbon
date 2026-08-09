# Stripe Billing setup

Maps **Stripe subscriptions** → `Organization` license fields (`licenseStatus`, `licenseTier`, seats, features).

## Architecture

```text
Org owner  →  POST /api/billing/checkout  →  Stripe Checkout (subscription)
                                         →  success_url /org?billing=success

Stripe     →  POST /api/billing/webhook   →  update Organization
Customer Portal ← POST /api/billing/portal
```

| Tier | Env price id | Default seats | Regions | Reports (all types) |
|------|----------------|---------------|---------|---------------------|
| starter | `STRIPE_PRICE_STARTER` | 5 | 25 | 50 |
| professional | `STRIPE_PRICE_PROFESSIONAL` | 25 | 100 | 200 |
| enterprise | `STRIPE_PRICE_ENTERPRISE` | 100 | 500 | 1000 |

Report quota is **shared** across ground carbon reports and reforestation reports.  
`multiLandTypes` is **not** a billing dimension (all land types available).
One **Stripe Product per tier**, each with a recurring **Price** (monthly recommended).

## Zero-Dashboard local bootstrap (recommended for solo dev)

You do **not** need to click around in Stripe Dashboard for test mode.

### One command (after Stripe CLI is on PATH)

```bash
# From repo root — creates sandbox (if needed), products, prices, portal, writes backend/.env
npm run stripe:bootstrap -w backend
```

What it does:

1. If no `STRIPE_SECRET_KEY`, runs `stripe sandbox create --from-git --non-interactive` (temporary test account, ~7 days unless claimed)
2. Creates Starter / Professional / Enterprise products + monthly prices (idempotent)
3. Creates Customer Portal configuration
4. Writes `STRIPE_PRICE_*` and keys into `backend/.env`

### Webhook signing secret (local)

Keep this running while developing (separate terminal):

```bash
stripe listen --api-key "$STRIPE_SECRET_KEY" --forward-to localhost:8000/api/billing/webhook
```

Copy `whsec_…` into `backend/.env` as `STRIPE_WEBHOOK_SECRET`, restart API.

Or, if you already ran bootstrap once and used `--print-secret`, that value may already be in `.env`.

### Catalog-only (you already have a key)

```bash
export STRIPE_SECRET_KEY=sk_test_…   # or rkcs_test_… from sandbox
npm run stripe:setup -w backend
```

### Optional: claim sandbox so it doesn’t expire

Sandbox output includes a `claim_url`. Claiming is the only optional browser step if you want the test account to last past ~7 days.
### Production (Railway)

Webhook endpoint:

```text
https://YOUR-API.up.railway.app/api/billing/webhook
```

Same events. Set `STRIPE_WEBHOOK_SECRET` from the endpoint’s signing secret.  
Set `APP_PUBLIC_URL` to your **web** origin (e.g. `https://web-….up.railway.app`).

## Env vars

```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_STARTER=price_...
STRIPE_PRICE_PROFESSIONAL=price_...
STRIPE_PRICE_ENTERPRISE=price_...
APP_PUBLIC_URL=http://localhost:3000
STRIPE_TRIAL_DAYS=0   # or 14 for trial
CORS_ORIGINS=http://localhost:3000
```

## API

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/billing/plans` | yes | Plans + configured flags |
| GET | `/api/billing/status` | yes | Org billing snapshot |
| POST | `/api/billing/checkout` | owner/admin | `{ "tier": "starter" }` → `{ url }` |
| POST | `/api/billing/portal` | owner/admin | `{ url }` Customer Portal |
| POST | `/api/billing/webhook` | Stripe signature | License sync |

Health: `/api/health` → `services.stripe: "configured" | "not_configured"`.

## License sync rules

| Stripe subscription | App `licenseStatus` |
|---------------------|---------------------|
| `active` | `active` |
| `trialing` | `trial` |
| `past_due` | `active` (soft; dunning continues) |
| `canceled` / `unpaid` | `cancelled` |
| other | `suspended` |

Tier/seats/features come from the Price ID → plan catalog in `backend/src/services/billing/plans.ts`.

## UI

**Organization** page (`/org`):

- Plan cards → Checkout  
- **Manage billing** → Customer Portal (when subscribed)  
- Manual license key remains for offline / enterprise exceptions  

## Security notes

- Never put `STRIPE_SECRET_KEY` in the frontend  
- Webhook uses **raw body** + signature verify  
- Events are stored in `StripeEvent` for idempotency  
- Prefer [restricted API keys](https://docs.stripe.com/keys/restricted-api-keys) in production  

## Tax

If you charge US/EU customers, set up **Stripe Tax** registrations in the Dashboard before enabling automatic tax on Checkout. Enabling tax without a registration collects **no** tax and shows no error. See [Collect taxes for recurring payments](https://docs.stripe.com/billing/taxes/collect-taxes).

## Go-live checklist

- [ ] Live mode products/prices  
- [ ] `sk_live_…` + live webhook secret on API  
- [ ] Portal enabled in live mode  
- [ ] `APP_PUBLIC_URL` + `CORS_ORIGINS` production web origin  
- [ ] Test full path: checkout → webhook → org tier updates → portal cancel  

## Related code

- `backend/src/routes/billing.ts`
- `backend/src/services/billing/*`
- `backend/src/models/Organization.ts` (`stripeCustomerId`, …)
- `frontend/src/app/org/page.tsx`
