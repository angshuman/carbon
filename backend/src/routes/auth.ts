import { Router } from 'express';
import { z } from 'zod';
import { User, hashPassword } from '../models/User';
import { Organization } from '../models/Organization';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/jwt';
import { AppError, UnauthorizedError } from '../utils/errors';
import { authenticate } from '../middleware/auth';
import { env } from '../config/env';

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).max(120),
  organizationName: z.string().min(1).max(200),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'org'
  );
}

/** Register a new organization + owner user (trial license). */
router.post('/register', async (req, res) => {
  const body = registerSchema.parse(req.body);

  const existing = await User.findOne({ email: body.email.toLowerCase() });
  if (existing) throw new AppError('Email already registered', 409);

  let slug = slugify(body.organizationName);
  const slugTaken = await Organization.findOne({ slug });
  if (slugTaken) slug = `${slug}-${Date.now().toString(36)}`;

  const trialExpiry = new Date();
  trialExpiry.setDate(trialExpiry.getDate() + env.productTrialDays);

  const org = await Organization.create({
    name: body.organizationName,
    slug,
    licenseStatus: 'trial',
    licenseTier: 'trial',
    maxSeats: 5,
    licenseExpiresAt: trialExpiry,
    contactEmail: body.email,
    features: {
      maxRegions: 10,
      maxReports: 1, // one lifetime report (ground or reforestation)
      maxAoiAreaHa: 2_500, // ~25 km² — keep trial GEE usage bounded
      geeAnalysis: true,
      aiReports: true,
      exportPdf: false, // on-screen only; no PDF on trial
      multiLandTypes: true,
    },
    reportsGeneratedLifetime: 0,
  });

  const user = await User.create({
    email: body.email.toLowerCase(),
    passwordHash: await hashPassword(body.password),
    name: body.name,
    role: 'owner',
    organizationId: org._id,
  });

  const authUser = {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    organizationId: org._id.toString(),
  };

  res.status(201).json({
    user: authUser,
    organization: {
      id: org._id,
      name: org.name,
      slug: org.slug,
      licenseStatus: org.licenseStatus,
      licenseTier: org.licenseTier,
      licenseExpiresAt: org.licenseExpiresAt,
    },
    accessToken: signAccessToken(authUser),
    refreshToken: signRefreshToken(authUser.id),
  });
});

router.post('/login', async (req, res) => {
  const body = loginSchema.parse(req.body);
  const user = await User.findOne({ email: body.email.toLowerCase() }).select(
    '+passwordHash'
  );
  if (!user || !(await user.comparePassword(body.password))) {
    throw new UnauthorizedError('Invalid email or password');
  }
  if (!user.isActive) throw new UnauthorizedError('Account is disabled');

  user.lastLoginAt = new Date();
  await user.save();

  const org = await Organization.findById(user.organizationId);
  const authUser = {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    role: user.role,
    organizationId: user.organizationId.toString(),
  };

  res.json({
    user: authUser,
    organization: org
      ? {
          id: org._id,
          name: org.name,
          slug: org.slug,
          licenseStatus: org.licenseStatus,
          licenseTier: org.licenseTier,
          licenseExpiresAt: org.licenseExpiresAt,
          features: org.features,
        }
      : null,
    accessToken: signAccessToken(authUser),
    refreshToken: signRefreshToken(authUser.id),
  });
});

router.post('/refresh', async (req, res) => {
  const token = z.object({ refreshToken: z.string() }).parse(req.body).refreshToken;
  try {
    const { sub } = verifyRefreshToken(token);
    const user = await User.findById(sub);
    if (!user || !user.isActive) throw new UnauthorizedError();
    const authUser = {
      id: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role,
      organizationId: user.organizationId.toString(),
    };
    res.json({
      accessToken: signAccessToken(authUser),
      refreshToken: signRefreshToken(authUser.id),
    });
  } catch {
    throw new UnauthorizedError('Invalid refresh token');
  }
});

router.patch('/me/password', authenticate, async (req, res) => {
  const body = z
    .object({
      currentPassword: z.string().min(1, 'Current password is required'),
      password: z.string().min(8, 'Password must be at least 8 characters'),
    })
    .parse(req.body);

  const user = await User.findById(req.user!.id).select('+passwordHash');
  if (!user || !user.isActive) throw new UnauthorizedError();
  if (!(await user.comparePassword(body.currentPassword))) {
    throw new AppError('Current password is incorrect', 400);
  }

  user.passwordHash = await hashPassword(body.password);
  await user.save();
  res.json({ ok: true });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await User.findById(req.user!.id);
  if (!user) throw new UnauthorizedError();
  const org = await Organization.findById(user.organizationId);
  const { isPlatformAdminEmail } = await import('../config/env');
  res.json({
    user: {
      id: user._id,
      email: user.email,
      name: user.name,
      role: user.role,
      organizationId: user.organizationId,
      isPlatformAdmin: isPlatformAdminEmail(user.email),
    },
    organization: org,
  });
});

export default router;
