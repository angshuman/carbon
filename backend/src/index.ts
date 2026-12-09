import 'express-async-errors';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { connectDb } from './config/db';
import routes from './routes';
import { errorHandler } from './middleware/errorHandler';
import { Organization } from './models/Organization';
import { User, hashPassword } from './models/User';
import { Region } from './models/Region';
import { polygonAreaHa, polygonCentroid } from './utils/geo';

async function maybeSeed() {
  if (!env.seedDemoData) return;
  const existing = await User.findOne({ email: 'admin@acme.demo' });
  if (existing) return;

  const expires = new Date();
  expires.setFullYear(expires.getFullYear() + 1);

  const org = await Organization.create({
    name: 'Acme Carbon Labs',
    slug: 'acme-carbon-labs',
    licenseStatus: 'active',
    licenseTier: 'professional',
    maxSeats: 20,
    licenseExpiresAt: expires,
    licenseKey: 'DEMO-LICENSE-ACME-2026',
    contactEmail: 'admin@acme.demo',
    features: {
      maxRegions: 100,
      maxReports: 200,
      geeAnalysis: true,
      aiReports: true,
      exportPdf: true,
      multiLandTypes: true,
    },
  });

  const admin = await User.create({
    email: 'admin@acme.demo',
    name: 'Acme Admin',
    passwordHash: await hashPassword('demo1234'),
    role: 'owner',
    organizationId: org._id,
  });

  const geometry = {
    type: 'Polygon' as const,
    coordinates: [
      [
        [88.9, 21.9],
        [89.2, 21.9],
        [89.2, 22.15],
        [88.9, 22.15],
        [88.9, 21.9],
      ],
    ],
  };
  const areaHa = polygonAreaHa(geometry);
  const c = polygonCentroid(geometry);

  await Region.create({
    organizationId: org._id,
    createdBy: admin._id,
    name: 'Demo Sundarbans Fringe',
    description: 'Sample mangrove/wetland AOI for demos',
    landType: 'wetland',
    geometry,
    center: c ? { type: 'Point', coordinates: c } : undefined,
    areaHa,
    source: 'map_draw',
    tags: ['demo', 'mangrove'],
  });

  console.log('Demo seed created: admin@acme.demo / demo1234');
}

async function main() {
  await connectDb();
  await maybeSeed();

  const app = express();
  app.use(helmet());
  const localDevOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) {
          cb(null, true);
          return;
        }
        if (env.corsOrigins.includes(origin)) {
          cb(null, true);
          return;
        }
        if (env.isDev && localDevOrigin.test(origin)) {
          cb(null, true);
          return;
        }
        cb(null, false);
      },
      credentials: true,
    })
  );

  // Stripe webhooks need the raw body for signature verification — mount BEFORE json()
  const { stripeWebhookHandler } = await import('./routes/billing');
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json' }),
    (req, res) => {
      void stripeWebhookHandler(req, res);
    }
  );

  app.use(express.json({ limit: '5mb' }));
  app.use(morgan(env.isDev ? 'dev' : 'combined'));

  app.use('/api', routes);

  app.use(errorHandler);

  app.listen(env.port, () => {
    console.log(`API listening on http://localhost:${env.port}`);
    console.log(`Health: http://localhost:${env.port}/api/health`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
