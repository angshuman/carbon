import { Router } from 'express';
import { z } from 'zod';
import { Organization } from '../models/Organization';
import { User, hashPassword } from '../models/User';
import { authenticate, requireRoles } from '../middleware/auth';
import { AppError, NotFoundError } from '../utils/errors';

const router = Router();
router.use(authenticate);

/** Get current org */
router.get('/current', async (req, res) => {
  const org = await Organization.findById(req.user!.organizationId);
  if (!org) throw new NotFoundError('Organization not found');
  const seatCount = await User.countDocuments({
    organizationId: org._id,
    isActive: true,
  });
  res.json({ organization: org, seatCount, seatsRemaining: org.maxSeats - seatCount });
});

/**
 * Activate / update license — provision for licensed org rollout.
 * In production this would be called by billing webhooks or super-admin.
 */
router.patch(
  '/current/license',
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const body = z
      .object({
        licenseKey: z.string().optional(),
        licenseStatus: z
          .enum(['trial', 'active', 'expired', 'suspended', 'cancelled'])
          .optional(),
        licenseTier: z
          .enum(['trial', 'starter', 'professional', 'enterprise'])
          .optional(),
        maxSeats: z.number().int().min(1).max(10000).optional(),
        licenseExpiresAt: z.string().datetime().optional().nullable(),
        features: z
          .object({
            maxRegions: z.number().optional(),
            maxReports: z.number().optional(),
            geeAnalysis: z.boolean().optional(),
            aiReports: z.boolean().optional(),
            exportPdf: z.boolean().optional(),
            multiLandTypes: z.boolean().optional(),
          })
          .optional(),
      })
      .parse(req.body);

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    if (body.licenseKey !== undefined) org.licenseKey = body.licenseKey;
    if (body.licenseStatus !== undefined) org.licenseStatus = body.licenseStatus;
    if (body.licenseTier !== undefined) org.licenseTier = body.licenseTier;
    if (body.maxSeats !== undefined) org.maxSeats = body.maxSeats;
    if (body.licenseExpiresAt !== undefined) {
      org.licenseExpiresAt = body.licenseExpiresAt
        ? new Date(body.licenseExpiresAt)
        : undefined;
    }
    if (body.features) {
      org.features = { ...org.features, ...body.features };
    }
    await org.save();
    res.json({ organization: org });
  }
);

/** List users in org */
router.get('/current/users', requireRoles('owner', 'admin'), async (req, res) => {
  const users = await User.find({ organizationId: req.user!.organizationId })
    .select('-passwordHash')
    .sort({ createdAt: 1 });
  res.json({ users });
});

/** Invite / add user under org (seat-limited) */
router.post(
  '/current/users',
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const body = z
      .object({
        email: z.string().email(),
        name: z.string().min(1),
        password: z.string().min(8),
        role: z.enum(['admin', 'analyst', 'viewer']).default('analyst'),
      })
      .parse(req.body);

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    const seatCount = await User.countDocuments({
      organizationId: org._id,
      isActive: true,
    });
    // freeUsage partners: still respect maxSeats unless admin raised it
    if (seatCount >= org.maxSeats) {
      throw new AppError(
        `Seat limit reached (${org.maxSeats}). ${
          org.freeUsage
            ? 'Ask platform admin to raise seats for this free-access org.'
            : 'Upgrade license to add more users.'
        }`,
        402,
        'SEAT_LIMIT'
      );
    }

    const exists = await User.findOne({ email: body.email.toLowerCase() });
    if (exists) throw new AppError('Email already registered', 409);

    const user = await User.create({
      email: body.email.toLowerCase(),
      name: body.name,
      passwordHash: await hashPassword(body.password),
      role: body.role,
      organizationId: org._id,
    });

    res.status(201).json({
      user: {
        id: user._id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  }
);

export default router;
