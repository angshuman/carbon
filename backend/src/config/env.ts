import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined || value === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required env var: ${key}`);
  }
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '8000', 10),
  mongodbUri: required('MONGODB_URI', 'mongodb://localhost:27017/carbon'),
  jwtSecret: required('JWT_SECRET', 'dev-secret-change-in-production-min-32-chars!!'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  jwtRefreshSecret: required(
    'JWT_REFRESH_SECRET',
    'dev-refresh-secret-change-in-production!!'
  ),
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '30d',
  corsOrigins: (process.env.CORS_ORIGINS ??
    'http://localhost:3000,http://localhost:3001,http://127.0.0.1:3000,http://127.0.0.1:3001')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  openaiModel: process.env.OPENAI_MODEL ?? 'gpt-4o',
  openaiBaseUrl: process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
  geeServiceAccountEmail: process.env.GEE_SERVICE_ACCOUNT_EMAIL ?? '',
  /** Path to service-account JSON (local Docker / file mount) */
  geePrivateKeyPath: process.env.GEE_PRIVATE_KEY_PATH ?? '',
  /**
   * Full service-account JSON as a string (Railway / PaaS).
   * Prefer this in production — no secret files to mount.
   * Can be raw JSON or base64-encoded JSON.
   */
  geePrivateKeyJson: process.env.GEE_PRIVATE_KEY_JSON ?? '',
  geeProject: process.env.GEE_PROJECT ?? '',
  googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY ?? '',
  seedDemoData: (process.env.SEED_DEMO_DATA ?? 'true').toLowerCase() === 'true',
  isDev: (process.env.NODE_ENV ?? 'development') !== 'production',
  /** Days of free product trial on org registration (not Stripe trial) */
  productTrialDays: parseInt(process.env.PRODUCT_TRIAL_DAYS ?? '7', 10) || 7,

  // Stripe Billing
  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? '',
  /** Public site origin for Checkout success/cancel + Portal return (e.g. http://localhost:3000) */
  appPublicUrl: process.env.APP_PUBLIC_URL ?? 'http://localhost:3000',
  /** Optional trial days on new Checkout subscriptions */
  stripeTrialDays: parseInt(process.env.STRIPE_TRIAL_DAYS ?? '0', 10) || 0,

  /**
   * Optional extra admin emails (comma-separated). Merged with
   * config/platform-admins.json — see platformAdmins.ts.
   */
  platformAdminEmails: (process.env.PLATFORM_ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};

// Re-export for callers that imported from env
export { isPlatformAdminEmail } from './platformAdmins';
