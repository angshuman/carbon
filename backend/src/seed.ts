import { connectDb } from './config/db';
import { Organization } from './models/Organization';
import { User, hashPassword } from './models/User';
import { Region } from './models/Region';
import { polygonAreaHa, polygonCentroid } from './utils/geo';

async function seed() {
  await connectDb();

  const existing = await User.findOne({ email: 'admin@acme.demo' });
  if (existing) {
    console.log('Demo data already present (admin@acme.demo). Skipping.');
    process.exit(0);
  }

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
      maxAoiAreaHa: 25_000,
      geeAnalysis: true,
      aiReports: true,
      exportPdf: true,
      multiLandTypes: true,
    },
  });

  await User.create({
    email: 'admin@acme.demo',
    name: 'Acme Admin',
    passwordHash: await hashPassword('demo1234'),
    role: 'owner',
    organizationId: org._id,
  });

  await User.create({
    email: 'analyst@acme.demo',
    name: 'Acme Analyst',
    passwordHash: await hashPassword('demo1234'),
    role: 'analyst',
    organizationId: org._id,
  });

  // Sample wetland AOI near Sundarbans-ish bbox (demo polygon)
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
    createdBy: (await User.findOne({ email: 'admin@acme.demo' }))!._id,
    name: 'Demo Sundarbans Fringe',
    description: 'Sample mangrove/wetland AOI for demos',
    landType: 'wetland',
    geometry,
    center: c ? { type: 'Point', coordinates: c } : undefined,
    areaHa,
    source: 'map_draw',
    tags: ['demo', 'mangrove'],
  });

  console.log('Seed complete.');
  console.log('  Org:  Acme Carbon Labs (licensed professional)');
  console.log('  Login: admin@acme.demo / demo1234');
  console.log('  Also:  analyst@acme.demo / demo1234');
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
