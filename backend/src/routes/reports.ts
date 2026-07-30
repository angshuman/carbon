import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { Report } from '../models/Report';
import { Calculation } from '../models/Calculation';
import { Region } from '../models/Region';
import { Organization } from '../models/Organization';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import { generateReportNarrative } from '../services/openai';

const router = Router();
router.use(authenticate);

router.get('/', async (req, res) => {
  const status = req.query.status as string | undefined;
  const filter: Record<string, unknown> = {
    organizationId: req.user!.organizationId,
  };
  if (status) filter.status = status;
  else filter.status = { $ne: 'archived' };

  const reports = await Report.find(filter)
    .sort({ updatedAt: -1 })
    .limit(100)
    .populate('regionId', 'name landType')
    .populate('calculationId', 'status result.annualSequestrationTco2e');
  res.json({ reports });
});

router.get('/:id', async (req, res) => {
  const report = await Report.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  })
    .populate('regionId')
    .populate('calculationId');
  if (!report) throw new NotFoundError('Report not found');
  res.json({ report });
});

/** Generate a new report from a completed calculation */
router.post(
  '/',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        calculationId: z.string().min(1),
        title: z.string().optional(),
        useAi: z.boolean().default(true),
        tags: z.array(z.string()).optional(),
      })
      .parse(req.body);

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    const reportCount = await Report.countDocuments({
      organizationId: org._id,
      status: { $ne: 'archived' },
    });
    if (reportCount >= org.features.maxReports) {
      throw new AppError(
        `Report limit reached (${org.features.maxReports}). Upgrade license.`,
        402,
        'REPORT_LIMIT'
      );
    }

    if (body.useAi && !org.features.aiReports) {
      throw new AppError('AI reports not enabled on this license', 402);
    }

    const calculation = await Calculation.findOne({
      _id: body.calculationId,
      organizationId: req.user!.organizationId,
    });
    if (!calculation) throw new NotFoundError('Calculation not found');
    if (calculation.status !== 'completed' || !calculation.result) {
      throw new AppError('Calculation must be completed before generating a report', 400);
    }

    const region = await Region.findById(calculation.regionId);
    if (!region) throw new NotFoundError('Region not found');

    const report = await Report.create({
      organizationId: req.user!.organizationId,
      regionId: region._id,
      calculationId: calculation._id,
      createdBy: req.user!.id,
      title: body.title || `Report — ${region.name}`,
      status: 'generating',
      tags: body.tags ?? [],
      currentVersion: 1,
      versions: [],
    });

    try {
      const narrative = await generateReportNarrative({
        org,
        region,
        calculation,
      });

      report.title = body.title || narrative.title;
      report.summary = narrative.summary;
      report.bodyMarkdown = narrative.bodyMarkdown;
      report.aiInsights = narrative.aiInsights;
      report.status = 'ready';
      report.versions = [
        {
          version: 1,
          title: report.title,
          summary: report.summary,
          bodyMarkdown: report.bodyMarkdown,
          generatedBy: narrative.generatedBy,
          createdAt: new Date(),
          createdBy: req.user!.id as unknown as import('mongoose').Types.ObjectId,
        },
      ];
      await report.save();
    } catch (err) {
      report.status = 'failed';
      report.errorMessage = err instanceof Error ? err.message : 'Report generation failed';
      await report.save();
      throw new AppError(report.errorMessage, 500, 'REPORT_FAILED');
    }

    res.status(201).json({ report });
  }
);

/** Update report content (creates a new version) */
router.patch(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        title: z.string().optional(),
        summary: z.string().optional(),
        bodyMarkdown: z.string().optional(),
        tags: z.array(z.string()).optional(),
        status: z.enum(['draft', 'ready', 'archived']).optional(),
        /** Re-run AI narrative from linked calculation */
        regenerateAi: z.boolean().optional(),
      })
      .parse(req.body);

    const report = await Report.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!report) throw new NotFoundError('Report not found');

    if (body.regenerateAi) {
      const org = await Organization.findById(req.user!.organizationId);
      const region = await Region.findById(report.regionId);
      const calculation = await Calculation.findById(report.calculationId);
      if (!org || !region || !calculation?.result) {
        throw new AppError('Cannot regenerate: missing linked data', 400);
      }
      const narrative = await generateReportNarrative({ org, region, calculation });
      report.title = body.title || narrative.title;
      report.summary = narrative.summary;
      report.bodyMarkdown = narrative.bodyMarkdown;
      report.aiInsights = narrative.aiInsights;
      report.status = 'ready';
      report.currentVersion += 1;
      report.versions.push({
        version: report.currentVersion,
        title: report.title,
        summary: report.summary,
        bodyMarkdown: report.bodyMarkdown,
        generatedBy: narrative.generatedBy,
        createdAt: new Date(),
        createdBy: req.user!.id as unknown as import('mongoose').Types.ObjectId,
      });
    } else {
      if (body.title !== undefined) report.title = body.title;
      if (body.summary !== undefined) report.summary = body.summary;
      if (body.bodyMarkdown !== undefined) report.bodyMarkdown = body.bodyMarkdown;
      if (body.tags !== undefined) report.tags = body.tags;
      if (body.status !== undefined) report.status = body.status;

      if (
        body.title !== undefined ||
        body.summary !== undefined ||
        body.bodyMarkdown !== undefined
      ) {
        report.currentVersion += 1;
        report.versions.push({
          version: report.currentVersion,
          title: report.title,
          summary: report.summary,
          bodyMarkdown: report.bodyMarkdown,
          generatedBy: 'user',
          createdAt: new Date(),
          createdBy: req.user!.id as unknown as import('mongoose').Types.ObjectId,
        });
      }
    }

    await report.save();
    res.json({ report });
  }
);

router.delete(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const report = await Report.findOneAndUpdate(
      { _id: req.params.id, organizationId: req.user!.organizationId },
      { status: 'archived' },
      { new: true }
    );
    if (!report) throw new NotFoundError('Report not found');
    res.json({ report });
  }
);

/** Export PDF of current report body */
router.get('/:id/pdf', async (req, res) => {
  const report = await Report.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  });
  if (!report) throw new NotFoundError('Report not found');

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="report-${report._id}.pdf"`
  );

  const doc = new PDFDocument({ margin: 50 });
  doc.pipe(res);
  doc.fontSize(18).text(report.title, { underline: true });
  doc.moveDown();
  doc.fontSize(11).fillColor('#444').text(report.summary);
  doc.moveDown();
  doc.fillColor('#000').fontSize(10).text(stripMd(report.bodyMarkdown), {
    align: 'left',
  });
  if (report.aiInsights) {
    doc.moveDown();
    doc.fontSize(12).text('AI Insights', { underline: true });
    doc.fontSize(10).text(report.aiInsights);
  }
  doc.end();
});

function stripMd(md: string): string {
  return md
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/^- /gm, '• ');
}

export default router;
