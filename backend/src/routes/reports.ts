import { Router } from 'express';
import { z } from 'zod';
import { Report } from '../models/Report';
import { Calculation } from '../models/Calculation';
import { Region } from '../models/Region';
import { Organization } from '../models/Organization';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import { runReportAgent } from '../services/reportAgent';
import { buildReportPdf } from '../services/reportPdf';
import type { ReportPackage } from '../services/reportPackage';
import type { ReasoningRun } from '../services/agentTrace';
import { initSse, sseLogListener, sseSend, sseEnd } from '../utils/sse';

const router = Router();
router.use(authenticate);

const MAX_REASONING_RUNS_PER_REPORT = 30;
const MAX_AGENT_RUNS_PER_REGION = 50;

async function appendProjectAgentRun(
  regionId: string,
  run: ReasoningRun,
  reportId: string
): Promise<void> {
  const summary = {
    runId: run.runId,
    reportId,
    agent: run.agent,
    goal: run.goal,
    status: run.status,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    summary: run.summary,
    entryCount: run.metrics?.entryCount ?? run.entries.length,
    warningCount: run.metrics?.warningCount ?? 0,
    errorCount: run.metrics?.errorCount ?? 0,
  };
  await Region.findByIdAndUpdate(regionId, {
    $push: {
      agentRuns: {
        $each: [summary],
        $slice: -MAX_AGENT_RUNS_PER_REGION,
      },
    },
  });
}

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
    .select('-reasoningRuns.entries') // list view: omit bulky entry arrays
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

/** Full agent reasoning runs for this report */
router.get('/:id/reasoning', async (req, res) => {
  const report = await Report.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).select('title reasoningRuns regionId currentVersion');
  if (!report) throw new NotFoundError('Report not found');
  res.json({
    reportId: report._id,
    regionId: report.regionId,
    title: report.title,
    runs: report.reasoningRuns || [],
  });
});

/** Single reasoning run */
router.get('/:id/reasoning/:runId', async (req, res) => {
  const report = await Report.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).select('reasoningRuns title');
  if (!report) throw new NotFoundError('Report not found');
  const run = (report.reasoningRuns || []).find((r) => r.runId === req.params.runId);
  if (!run) throw new NotFoundError('Reasoning run not found');
  res.json({ run });
});

async function loadReportGenerationContext(
  user: { id: string; organizationId: string },
  body: {
    calculationId: string;
    title?: string;
    useAi?: boolean;
    tags?: string[];
  }
) {
  const org = await Organization.findById(user.organizationId);
  if (!org) throw new NotFoundError('Organization not found');

  const { assertCanCreateReport } = await import('../services/usage');
  await assertCanCreateReport(org);

  if (body.useAi !== false && !org.freeUsage && !org.features.aiReports) {
    throw new AppError('AI reports not enabled on this license', 402);
  }

  const calculation = await Calculation.findOne({
    _id: body.calculationId,
    organizationId: user.organizationId,
  });
  if (!calculation) throw new NotFoundError('Calculation not found');
  if (calculation.status !== 'completed' || !calculation.result) {
    throw new AppError('Calculation must be completed before generating a report', 400);
  }
  if (
    calculation.reviewStatus &&
    calculation.reviewStatus !== 'approved' &&
    calculation.reviewStatus !== 'not_applicable'
  ) {
    throw new AppError(
      'Calculation must be reviewed and approved before generating a report. Open the calculation review step to inspect the land-cover map, adjust numbers if needed, and approve.',
      400,
      'REVIEW_REQUIRED'
    );
  }

  const region = await Region.findById(calculation.regionId);
  if (!region) throw new NotFoundError('Region not found');

  return { org, calculation, region };
}

/**
 * Live SSE report generation (Codex-style agent log).
 * Prefer this from the review page so the user stays on one screen.
 */
router.post(
  '/stream',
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

    const { org, calculation, region } = await loadReportGenerationContext(
      req.user!,
      body
    );
    const { recordReportGenerated } = await import('../services/usage');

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
      reasoningRuns: [],
    });

    initSse(res);
    const onEntry = sseLogListener(res);

    try {
      sseSend(res, 'status', {
        message: 'Starting carbon report agent…',
        reportId: report._id.toString(),
      });

      const narrative = await runReportAgent({
        org,
        region,
        calculation,
        reportId: report._id.toString(),
        onEntry,
      });

      const run = {
        ...narrative.reasoningRun,
        reportId: report._id.toString(),
      };

      report.title = body.title || narrative.title;
      report.summary = narrative.summary;
      report.bodyMarkdown = narrative.bodyMarkdown;
      report.aiInsights = narrative.aiInsights;
      report.package = narrative.package as unknown as Record<string, unknown>;
      report.reasoningRuns = [run];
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
          reasoningRunId: run.runId,
        },
      ];
      await report.save();
      await recordReportGenerated(org._id.toString());
      await appendProjectAgentRun(region._id.toString(), run, report._id.toString());

      sseEnd(res, 'complete', {
        reportId: report._id.toString(),
        report,
        title: report.title,
        summary: report.summary,
      });
    } catch (err) {
      const reasoningRun = (
        err as Error & { reasoningRun?: ReasoningRun }
      ).reasoningRun;
      report.status = 'failed';
      report.errorMessage =
        err instanceof Error ? err.message : 'Report generation failed';
      if (reasoningRun) {
        report.reasoningRuns = [
          { ...reasoningRun, reportId: report._id.toString() },
        ];
        await appendProjectAgentRun(
          region._id.toString(),
          report.reasoningRuns[0],
          report._id.toString()
        );
      }
      await report.save();
      sseEnd(res, 'error', {
        error: report.errorMessage,
        reportId: report._id.toString(),
        reasoningRun,
      });
    }
  }
);

/** Generate a new report from a completed calculation (blocking JSON — legacy / API) */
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

    const { org, calculation, region } = await loadReportGenerationContext(
      req.user!,
      body
    );
    const { recordReportGenerated } = await import('../services/usage');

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
      reasoningRuns: [],
    });

    try {
      const narrative = await runReportAgent({
        org,
        region,
        calculation,
        reportId: report._id.toString(),
      });

      const run = {
        ...narrative.reasoningRun,
        reportId: report._id.toString(),
      };

      report.title = body.title || narrative.title;
      report.summary = narrative.summary;
      report.bodyMarkdown = narrative.bodyMarkdown;
      report.aiInsights = narrative.aiInsights;
      report.package = narrative.package as unknown as Record<string, unknown>;
      report.reasoningRuns = [run];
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
          reasoningRunId: run.runId,
        },
      ];
      await report.save();
      await recordReportGenerated(org._id.toString());
      await appendProjectAgentRun(region._id.toString(), run, report._id.toString());
    } catch (err) {
      const reasoningRun = (
        err as Error & { reasoningRun?: ReasoningRun }
      ).reasoningRun;
      report.status = 'failed';
      report.errorMessage = err instanceof Error ? err.message : 'Report generation failed';
      if (reasoningRun) {
        report.reasoningRuns = [
          { ...reasoningRun, reportId: report._id.toString() },
        ];
        await appendProjectAgentRun(
          region._id.toString(),
          report.reasoningRuns[0],
          report._id.toString()
        );
      }
      await report.save();
      // Failed attempts do not consume quota (lifetime only increments on success)
      throw new AppError(report.errorMessage, 500, 'REPORT_FAILED');
    }

    res.status(201).json({ report });
  }
);

/** Regenerate report with live SSE agent log (stay on report page) */
router.post(
  '/:id/regenerate-stream',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const report = await Report.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!report) throw new NotFoundError('Report not found');

    const org = await Organization.findById(req.user!.organizationId);
    const region = await Region.findById(report.regionId);
    const calculation = await Calculation.findById(report.calculationId);
    if (!org || !region || !calculation?.result) {
      throw new AppError('Cannot regenerate: missing linked data', 400);
    }

    initSse(res);
    const onEntry = sseLogListener(res);

    try {
      sseSend(res, 'status', {
        message: 'Regenerating report with agent pipeline…',
        reportId: report._id.toString(),
      });
      report.status = 'generating';
      await report.save();

      const narrative = await runReportAgent({
        org,
        region,
        calculation,
        reportId: report._id.toString(),
        onEntry,
      });
      const run = {
        ...narrative.reasoningRun,
        reportId: report._id.toString(),
      };
      report.title = narrative.title;
      report.summary = narrative.summary;
      report.bodyMarkdown = narrative.bodyMarkdown;
      report.aiInsights = narrative.aiInsights;
      report.package = narrative.package as unknown as Record<string, unknown>;
      report.reasoningRuns = [
        ...(report.reasoningRuns || []),
        run,
      ].slice(-MAX_REASONING_RUNS_PER_REPORT);
      report.status = 'ready';
      report.errorMessage = undefined;
      report.currentVersion += 1;
      report.versions.push({
        version: report.currentVersion,
        title: report.title,
        summary: report.summary,
        bodyMarkdown: report.bodyMarkdown,
        generatedBy: narrative.generatedBy,
        createdAt: new Date(),
        createdBy: req.user!.id as unknown as import('mongoose').Types.ObjectId,
        reasoningRunId: run.runId,
      });
      await report.save();
      await appendProjectAgentRun(region._id.toString(), run, report._id.toString());

      sseEnd(res, 'complete', {
        reportId: report._id.toString(),
        report,
        title: report.title,
        summary: report.summary,
      });
    } catch (err) {
      const reasoningRun = (
        err as Error & { reasoningRun?: ReasoningRun }
      ).reasoningRun;
      if (reasoningRun) {
        report.reasoningRuns = [
          ...(report.reasoningRuns || []),
          { ...reasoningRun, reportId: report._id.toString() },
        ].slice(-MAX_REASONING_RUNS_PER_REPORT);
        await appendProjectAgentRun(
          region._id.toString(),
          report.reasoningRuns[report.reasoningRuns.length - 1],
          report._id.toString()
        );
      }
      report.status = 'failed';
      report.errorMessage =
        err instanceof Error ? err.message : 'Regenerate failed';
      await report.save();
      sseEnd(res, 'error', {
        error: report.errorMessage,
        reportId: report._id.toString(),
        reasoningRun,
      });
    }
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
      try {
        const narrative = await runReportAgent({
          org,
          region,
          calculation,
          reportId: report._id.toString(),
        });
        const run = {
          ...narrative.reasoningRun,
          reportId: report._id.toString(),
        };
        report.title = body.title || narrative.title;
        report.summary = narrative.summary;
        report.bodyMarkdown = narrative.bodyMarkdown;
        report.aiInsights = narrative.aiInsights;
        report.package = narrative.package as unknown as Record<string, unknown>;
        report.reasoningRuns = [
          ...(report.reasoningRuns || []),
          run,
        ].slice(-MAX_REASONING_RUNS_PER_REPORT);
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
          reasoningRunId: run.runId,
        });
        await report.save();
        await appendProjectAgentRun(region._id.toString(), run, report._id.toString());
      } catch (err) {
        const reasoningRun = (
          err as Error & { reasoningRun?: ReasoningRun }
        ).reasoningRun;
        if (reasoningRun) {
          report.reasoningRuns = [
            ...(report.reasoningRuns || []),
            { ...reasoningRun, reportId: report._id.toString() },
          ].slice(-MAX_REASONING_RUNS_PER_REPORT);
          await appendProjectAgentRun(
            region._id.toString(),
            report.reasoningRuns[report.reasoningRuns.length - 1],
            report._id.toString()
          );
        }
        report.status = 'failed';
        report.errorMessage = err instanceof Error ? err.message : 'Regenerate failed';
        await report.save();
        throw new AppError(report.errorMessage, 500, 'REPORT_FAILED');
      }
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
      await report.save();
    }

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

/** Export multi-page PDF with maps, charts, coordinates, computation */
router.get(
  '/:id/pdf',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst', 'viewer'),
  async (req, res) => {
  const report = await Report.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  });
  if (!report) throw new NotFoundError('Report not found');

  const org = await Organization.findById(req.user!.organizationId);
  if (!org) throw new NotFoundError('Organization not found');
  const { assertCanExportPdf } = await import('../services/usage');
  await assertCanExportPdf(org);

  let pkg = report.package as unknown as ReportPackage | undefined;
  if (!pkg?.site || !pkg?.carbon || !pkg?.computation) {
    const org = await Organization.findById(report.organizationId);
    const region = await Region.findById(report.regionId);
    const calculation = await Calculation.findById(report.calculationId);
    if (org && region && calculation?.result) {
      const narrative = await runReportAgent({
        org,
        region,
        calculation,
        reportId: report._id.toString(),
      });
      pkg = narrative.package;
      report.package = narrative.package as unknown as Record<string, unknown>;
      report.reasoningRuns = [
        ...(report.reasoningRuns || []),
        { ...narrative.reasoningRun, reportId: report._id.toString() },
      ].slice(-MAX_REASONING_RUNS_PER_REPORT);
      if (!report.bodyMarkdown) report.bodyMarkdown = narrative.bodyMarkdown;
      await report.save();
      await appendProjectAgentRun(
        region._id.toString(),
        report.reasoningRuns[report.reasoningRuns.length - 1],
        report._id.toString()
      );
    }
  }

  if (!pkg?.site || !pkg?.carbon) {
    throw new AppError(
      'Report package incomplete — regenerate the report from a completed calculation',
      400
    );
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="carbon-report-${report._id}.pdf"`
  );

  const doc = buildReportPdf(pkg, report.title, report.summary, report.aiInsights);
  doc.pipe(res);
  doc.end();
  }
);

export default router;
