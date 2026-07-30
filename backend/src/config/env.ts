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
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  openaiModel: process.env.OPENAI_MODEL ?? 'gpt-4o',
  openaiBaseUrl: process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1',
  geeServiceAccountEmail: process.env.GEE_SERVICE_ACCOUNT_EMAIL ?? '',
  geePrivateKeyPath: process.env.GEE_PRIVATE_KEY_PATH ?? '',
  geeProject: process.env.GEE_PROJECT ?? '',
  /** Only allow mock RS when explicitly enabled — default is live GEE required */
  geeAllowMock: (process.env.GEE_ALLOW_MOCK ?? 'false').toLowerCase() === 'true',
  googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY ?? '',
  seedDemoData: (process.env.SEED_DEMO_DATA ?? 'true').toLowerCase() === 'true',
  isDev: (process.env.NODE_ENV ?? 'development') !== 'production',
};
