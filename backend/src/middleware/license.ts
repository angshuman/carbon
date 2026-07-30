import { Request, Response, NextFunction } from 'express';
import { Organization } from '../models/Organization';
import { LicenseError, UnauthorizedError } from '../utils/errors';

/**
 * Ensures the requesting user's organization has a valid license.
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

  next();
}
