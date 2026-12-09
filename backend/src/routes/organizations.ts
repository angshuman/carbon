import { Router } from 'express';
import { z } from 'zod';
import { Organization } from '../models/Organization';
import { User, hashPassword, IUser } from '../models/User';
import { authenticate, requireRoles } from '../middleware/auth';
import { AppError, ForbiddenError, NotFoundError } from '../utils/errors';
import type { AuthUser } from '../types/express';

const router = Router();
router.use(authenticate);

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters');

const memberRoleSchema = z.enum(['admin', 'analyst', 'viewer']);

function serializeUser(user: IUser) {
  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt ?? null,
    createdAt: user.createdAt,
    organizationId: user.organizationId.toString(),
  };
}

async function findOrgMember(actor: AuthUser, id: string): Promise<IUser> {
  const user = await User.findById(id);
  if (!user || user.organizationId.toString() !== actor.organizationId) {
    throw new NotFoundError('User not found');
  }
  return user;
}

function assertCanManageMember(actor: AuthUser, target: IUser, selfOk = false): void {
  const self = actor.id === target._id.toString();
  if (self && !selfOk) {
    throw new ForbiddenError('You cannot perform this action on your own account');
  }
  if (target.role === 'owner' && !self) {
    throw new ForbiddenError('Cannot modify the organization owner');
  }
}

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

/** List users in org (includes disabled accounts) */
router.get('/current/users', requireRoles('owner', 'admin'), async (req, res) => {
  const users = await User.find({ organizationId: req.user!.organizationId })
    .select('-passwordHash')
    .sort({ createdAt: 1 });
  res.json({ users: users.map(serializeUser) });
});

/** Invite / add user under org (seat-limited) */
router.post(
  '/current/users',
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const body = z
      .object({
        email: z.string().email('Enter a valid email'),
        name: z.string().min(1, 'Name is required').max(120),
        password: passwordSchema,
        role: memberRoleSchema.default('analyst'),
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
      name: body.name.trim(),
      passwordHash: await hashPassword(body.password),
      role: body.role,
      organizationId: org._id,
    });

    res.status(201).json({ user: serializeUser(user) });
  }
);

/** Update a member: name, role, password, active flag */
router.patch(
  '/current/users/:id',
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1, 'Name is required').max(120).optional(),
        role: memberRoleSchema.optional(),
        password: passwordSchema.optional(),
        isActive: z.boolean().optional(),
      })
      .refine((value) => Object.keys(value).length > 0, {
        message: 'No changes provided',
      })
      .parse(req.body);

    const actor = req.user!;
    const target = await findOrgMember(actor, String(req.params.id));
    const self = actor.id === target._id.toString();

    if (body.role !== undefined || body.isActive !== undefined) {
      assertCanManageMember(actor, target, false);
    } else {
      assertCanManageMember(actor, target, true);
    }

    if (self && (body.role !== undefined || body.isActive !== undefined)) {
      throw new ForbiddenError('You cannot change your own role or status');
    }

    if (body.isActive === true && !target.isActive) {
      const org = await Organization.findById(actor.organizationId);
      if (!org) throw new NotFoundError('Organization not found');
      const seatCount = await User.countDocuments({
        organizationId: org._id,
        isActive: true,
      });
      if (seatCount >= org.maxSeats) {
        throw new AppError(
          `Seat limit reached (${org.maxSeats}). Disable another user or upgrade to reactivate.`,
          402,
          'SEAT_LIMIT'
        );
      }
    }

    if (body.name !== undefined) target.name = body.name.trim();
    if (body.role !== undefined) target.role = body.role;
    if (body.isActive !== undefined) target.isActive = body.isActive;
    if (body.password !== undefined) {
      target.passwordHash = await hashPassword(body.password);
    }
    await target.save();

    res.json({ user: serializeUser(target) });
  }
);

/** Permanently remove a member */
router.delete(
  '/current/users/:id',
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const actor = req.user!;
    const target = await findOrgMember(actor, String(req.params.id));
    assertCanManageMember(actor, target, false);
    await target.deleteOne();
    res.status(204).send();
  }
);

export default router;
