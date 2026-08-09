import { Report } from '../models/Report';
import { ReforestationProject } from '../models/ReforestationProject';
import type { IOrganization } from '../models/Organization';
import { AppError } from '../utils/errors';

/**
 * Combined report usage: ground carbon reports + reforestation reports
 * (projects that have generated a report package).
 */
export async function countOrgReports(organizationId: string): Promise<{
  ground: number;
  reforestation: number;
  total: number;
}> {
  const [ground, reforestation] = await Promise.all([
    Report.countDocuments({
      organizationId,
      status: { $ne: 'archived' },
    }),
    ReforestationProject.countDocuments({
      organizationId,
      'report.generatedAt': { $exists: true, $ne: null },
    }),
  ]);
  return { ground, reforestation, total: ground + reforestation };
}

/**
 * Assert org may create a *new* report (ground or first reforestation report).
 * freeUsage orgs skip the cap.
 */
export async function assertCanCreateReport(
  org: IOrganization,
  opts?: { isUpdateExisting?: boolean }
): Promise<void> {
  if (org.freeUsage) return;
  if (opts?.isUpdateExisting) return;

  const { total } = await countOrgReports(org._id.toString());
  const max = org.features?.maxReports ?? 0;
  if (total >= max) {
    throw new AppError(
      `Report limit reached (${max}). Ground and reforestation reports share this quota. Upgrade your plan or contact support.`,
      402,
      'REPORT_LIMIT'
    );
  }
}

export async function assertCanExportPdf(org: IOrganization): Promise<void> {
  if (org.freeUsage) return;
  if (org.features?.exportPdf === false) {
    throw new AppError(
      'PDF export is not enabled on this license.',
      402,
      'PDF_NOT_ALLOWED'
    );
  }
}
