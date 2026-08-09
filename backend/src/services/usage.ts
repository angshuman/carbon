import { Report } from '../models/Report';
import { ReforestationProject } from '../models/ReforestationProject';
import { Organization, type IOrganization } from '../models/Organization';
import { AppError } from '../utils/errors';

/**
 * Snapshot of report inventory (for admin UI).
 * Active ground reports exclude archived; lifetime is separate.
 */
export async function countOrgReports(organizationId: string): Promise<{
  ground: number;
  groundIncludingArchived: number;
  reforestation: number;
  total: number;
  lifetime: number;
}> {
  const [ground, groundIncludingArchived, reforestation, org] =
    await Promise.all([
      Report.countDocuments({
        organizationId,
        status: { $ne: 'archived' },
      }),
      Report.countDocuments({ organizationId }),
      ReforestationProject.countDocuments({
        organizationId,
        'report.generatedAt': { $exists: true, $ne: null },
      }),
      Organization.findById(organizationId).select('reportsGeneratedLifetime'),
    ]);

  // Inventory-based lower bound (cannot go below what's still in DB + archived)
  const inventoryBound = groundIncludingArchived + reforestation;
  const stored = org?.reportsGeneratedLifetime ?? 0;
  const lifetime = Math.max(stored, inventoryBound);

  return {
    ground,
    groundIncludingArchived,
    reforestation,
    total: ground + reforestation,
    lifetime,
  };
}

/**
 * Assert org may create a *new* report (ground or first reforestation report).
 * Uses lifetime counter so archive/delete cannot free a slot.
 * freeUsage orgs skip the cap.
 */
export async function assertCanCreateReport(
  org: IOrganization,
  opts?: { isUpdateExisting?: boolean }
): Promise<void> {
  if (org.freeUsage) return;
  if (opts?.isUpdateExisting) return;

  const { lifetime } = await countOrgReports(org._id.toString());
  // Keep org.lifetime field in sync if DB inventory is higher (legacy orgs)
  if ((org.reportsGeneratedLifetime ?? 0) < lifetime) {
    org.reportsGeneratedLifetime = lifetime;
    await org.save();
  }

  const max = org.features?.maxReports ?? 0;
  if (lifetime >= max) {
    throw new AppError(
      `Report limit reached (${max}). This includes archived/deleted reports — upgrading is required for more. Ground and reforestation share this quota.`,
      402,
      'REPORT_LIMIT'
    );
  }
}

/** Call after a new report is successfully created (not regenerate). */
export async function recordReportGenerated(
  organizationId: string
): Promise<void> {
  await Organization.findByIdAndUpdate(organizationId, {
    $inc: { reportsGeneratedLifetime: 1 },
  });
}

export async function assertCanExportPdf(org: IOrganization): Promise<void> {
  if (org.freeUsage) return;
  if (org.features?.exportPdf === false) {
    throw new AppError(
      'PDF download is not available on your plan (trial includes on-screen reports only). Upgrade to export PDF.',
      402,
      'PDF_NOT_ALLOWED'
    );
  }
}
