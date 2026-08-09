import type { IOrganization } from '../models/Organization';

export type UserRole = 'owner' | 'admin' | 'analyst' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  organizationId: string;
  /** True when email is in PLATFORM_ADMIN_EMAILS */
  isPlatformAdmin?: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      organization?: IOrganization;
    }
  }
}

export {};
