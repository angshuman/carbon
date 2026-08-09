import { Request, Response, NextFunction } from 'express';
import { Organization, type IOrganization } from '../models/Organization';
import { LicenseError, UnauthorizedError } from '../utils/errors';

/**
 * Ensures the requesting user's organization has a valid license.
 * freeUsage (platform-admin grant) always passes.
 * Attach after `authenticate`. Mutating routes should use this.
 */
export async function requireValidLicense(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (!req.user) throw new UnauthorizedError();

  const org = await Organization.findById(req.user.organizationId);
  if (!org) throw new LicenseError('Organization not found');

  if (org.freeUsage) {
    req.organization = org;
    next();
    return;
  }

  if (
    org.licenseStatus === 'suspended' ||
    org.licenseStatus === 'cancelled' ||
    org.licenseStatus === 'expired'
  ) {
    throw new LicenseError(`License status: ${org.licenseStatus}`);
  }

  if (org.licenseExpiresAt && org.licenseExpiresAt < new Date()) {
    org.licenseStatus = 'expired';
    await org.save();
    throw new LicenseError('License has expired');
  }

  req.organization = org;
  next();
}

export async function loadOrganization(
  req: Request
): Promise<IOrganization | null> {
  if (req.organization) return req.organization;
  if (!req.user) return null;
  const org = await Organization.findById(req.user.organizationId);
  if (org) req.organization = org;
  return org;
}
