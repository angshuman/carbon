import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requirePlatformAdmin } from '../middleware/auth';
import { Organization } from '../models/Organization';
import { User } from '../models/User';
import { NotFoundError } from '../utils/errors';
import { countOrgReports } from '../services/usage';
import { Report } from '../models/Report';
import { Region } from '../models/Region';
import { ReforestationProject } from '../models/ReforestationProject';

const router = Router();
router.use(authenticate, requirePlatformAdmin);

/** List all organizations with usage snapshot */
router.get('/organizations', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const filter = q
    ? {
        $or: [
          { name: new RegExp(q, 'i') },
          { slug: new RegExp(q, 'i') },
          { contactEmail: new RegExp(q, 'i') },
        ],
      }
    : {};

  const orgs = await Organization.find(filter)
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean();

  const items = await Promise.all(
    orgs.map(async (o) => {
      const id = o._id.toString();
      const [seats, reports, regions, reforest] = await Promise.all([
        User.countDocuments({ organizationId: o._id, isActive: true }),
        countOrgReports(id),
        Region.countDocuments({ organizationId: o._id }),
        ReforestationProject.countDocuments({ organizationId: o._id }),
      ]);
      return {
        id,
        name: o.name,
        slug: o.slug,
        contactEmail: o.contactEmail,
        licenseStatus: o.licenseStatus,
        licenseTier: o.licenseTier,
        maxSeats: o.maxSeats,
        licenseExpiresAt: o.licenseExpiresAt,
        freeUsage: Boolean(o.freeUsage),
        adminNotes: o.adminNotes || '',
        features: o.features,
        stripeCustomerId: o.stripeCustomerId || null,
        stripeSubscriptionId: o.stripeSubscriptionId || null,
        usage: {
          seats,
          regions,
          reports: reports.total,
          reportsGround: reports.ground,
          reportsReforestation: reports.reforestation,
          reforestationProjects: reforest,
        },
        updatedAt: o.updatedAt,
        createdAt: o.createdAt,
      };
    })
  );

  res.json({ organizations: items });
});

router.get('/organizations/:id', async (req, res) => {
  const org = await Organization.findById(req.params.id);
  if (!org) throw new NotFoundError('Organization not found');
  const seats = await User.countDocuments({
    organizationId: org._id,
    isActive: true,
  });
  const reports = await countOrgReports(org._id.toString());
  const users = await User.find({ organizationId: org._id })
    .select('email name role isActive createdAt')
    .lean();
  res.json({
    organization: org,
    usage: { seats, reports },
    users,
  });
});

/**
 * Platform admin: seats, free usage, feature caps, license status.
 * Does not touch Stripe — freeUsage bypasses billing gates.
 */
router.patch('/organizations/:id', async (req, res) => {
  const body = z
    .object({
      freeUsage: z.boolean().optional(),
      adminNotes: z.string().max(2000).optional(),
      maxSeats: z.number().int().min(1).max(10000).optional(),
      licenseStatus: z
        .enum(['trial', 'active', 'expired', 'suspended', 'cancelled'])
        .optional(),
      licenseTier: z
        .enum(['trial', 'starter', 'professional', 'enterprise'])
        .optional(),
      licenseExpiresAt: z.string().datetime().optional().nullable(),
      features: z
        .object({
          maxRegions: z.number().int().min(0).optional(),
          maxReports: z.number().int().min(0).optional(),
          geeAnalysis: z.boolean().optional(),
          aiReports: z.boolean().optional(),
          exportPdf: z.boolean().optional(),
        })
        .optional(),
    })
    .parse(req.body);

  const org = await Organization.findById(req.params.id);
  if (!org) throw new NotFoundError('Organization not found');

  if (body.freeUsage !== undefined) org.freeUsage = body.freeUsage;
  if (body.adminNotes !== undefined) org.adminNotes = body.adminNotes;
  if (body.maxSeats !== undefined) org.maxSeats = body.maxSeats;
  if (body.licenseStatus !== undefined) org.licenseStatus = body.licenseStatus;
  if (body.licenseTier !== undefined) org.licenseTier = body.licenseTier;
  if (body.licenseExpiresAt !== undefined) {
    org.licenseExpiresAt = body.licenseExpiresAt
      ? new Date(body.licenseExpiresAt)
      : undefined;
  }
  if (body.features) {
    org.features = { ...org.features, ...body.features };
  }

  // Free usage orgs are treated as active for product gates
  if (org.freeUsage && org.licenseStatus !== 'active') {
    org.licenseStatus = 'active';
  }

  await org.save();
  res.json({ organization: org });
});

/** Quick stats for admin home */
router.get('/stats', async (_req, res) => {
  const [orgCount, userCount, reportCount, freeCount] = await Promise.all([
    Organization.countDocuments(),
    User.countDocuments({ isActive: true }),
    Report.countDocuments({ status: { $ne: 'archived' } }),
    Organization.countDocuments({ freeUsage: true }),
  ]);
  res.json({
    organizations: orgCount,
    users: userCount,
    reports: reportCount,
    freeUsageOrgs: freeCount,
  });
});

export default router;
