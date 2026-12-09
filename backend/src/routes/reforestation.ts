import { Router } from 'express';
import { z } from 'zod';
import { ReforestationProject } from '../models/ReforestationProject';
import { Region } from '../models/Region';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import { polygonAreaHa, polygonCentroid } from '../utils/geo';
import { refreshPlaceDerivedName } from '../services/areaIdentity';
import { assertAoiAreaAllowed } from '../config/aoiLimits';
import { listSpecies } from '../services/reforestation/speciesCatalog';
import { runRequirementsAgent } from '../services/reforestation/requirementsAgent';
import { runActionAgent } from '../services/reforestation/actionAgent';
import {
  generateReforestationReport,
  buildReforestationPdf,
} from '../services/reforestation/report';
import { Organization } from '../models/Organization';
import type { ReasoningRun } from '../services/agentTrace';
import { initSse, sseLogListener, sseSend, sseEnd } from '../utils/sse';

const router = Router();
router.use(authenticate);

const geometrySchema = z.object({
  type: z.enum(['Polygon', 'MultiPolygon']),
  coordinates: z.array(z.any()),
});

const intentSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  targetCoveragePct: z.number().min(1).max(100).optional(),
  targetTreeCount: z.number().int().positive().optional(),
  speciesMix: z
    .array(
      z.object({
        slug: z.string(),
        weightPct: z.number().min(0).max(100),
      })
    )
    .optional(),
  primarySpeciesSlug: z.string().optional(),
  horizonYears: z.number().int().min(1).max(100).optional(),
  offsetGoalTco2ePerYear: z.number().positive().optional(),
  climateHint: z
    .enum(['tropical', 'subtropical', 'temperate', 'boreal', 'coastal'])
    .optional(),
});

router.get('/species', (_req, res) => {
  res.json({ species: listSpecies() });
});

router.get('/', async (req, res) => {
  const projects = await ReforestationProject.find({
    organizationId: req.user!.organizationId,
  })
    .sort({ updatedAt: -1 })
    .limit(100)
    .select('-reasoningRuns.entries');
  res.json({ projects });
});

router.get('/:id', async (req, res) => {
  const project = await ReforestationProject.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  });
  if (!project) throw new NotFoundError('Reforestation project not found');
  res.json({ project });
});

router.get('/:id/reasoning', async (req, res) => {
  const project = await ReforestationProject.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).select('name reasoningRuns status');
  if (!project) throw new NotFoundError('Reforestation project not found');
  res.json({ projectId: project._id, name: project.name, runs: project.reasoningRuns || [] });
});

/** Create project with AOI (geometry or existing region) */
router.post(
  '/',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1),
        description: z.string().optional(),
        regionId: z.string().optional(),
        geometry: geometrySchema.optional(),
        intent: intentSchema.optional(),
      })
      .parse(req.body);

    let geometry = body.geometry;
    let regionId = body.regionId;

    if (body.regionId && !geometry) {
      const region = await Region.findOne({
        _id: body.regionId,
        organizationId: req.user!.organizationId,
      });
      if (!region) throw new NotFoundError('Region not found');
      geometry = region.geometry as z.infer<typeof geometrySchema>;
      regionId = region._id.toString();
    }

    if (!geometry) {
      throw new AppError('Provide geometry or regionId', 400);
    }

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    const areaHa = polygonAreaHa(geometry);
    // Reuse of an existing region already passed limits at create time;
    // re-check so oversized legacy AOIs cannot start new GEE-heavy projects.
    assertAoiAreaAllowed(areaHa, org);

    let name = body.name;
    const centroid = polygonCentroid(geometry);
    if (centroid) {
      const refreshed = await refreshPlaceDerivedName({
        currentName: body.name,
        lat: centroid[1],
        lng: centroid[0],
        areaHa,
      });
      if (refreshed.replaced) name = refreshed.name;
    }

    const project = await ReforestationProject.create({
      organizationId: req.user!.organizationId,
      createdBy: req.user!.id,
      name,
      description: body.description,
      regionId,
      geometry,
      areaHa,
      status: 'draft',
      intent: { name, description: body.description, ...body.intent },
      reasoningRuns: [],
    });

    res.status(201).json({ project });
  }
);

/**
 * Agent 1: gather requirements from intent + live site scan.
 */
router.post(
  '/:id/requirements',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const intentPatch = intentSchema.parse(req.body?.intent ?? req.body ?? {});

    const project = await ReforestationProject.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');

    const intent = {
      name: intentPatch.name || project.name,
      description: intentPatch.description ?? project.description,
      ...(project.intent || {}),
      ...intentPatch,
    };
    project.intent = intent;

    try {
      const { requirements, reasoningRun } = await runRequirementsAgent({
        organizationId: req.user!.organizationId,
        geometry: project.geometry as import('../models/Region').IRegionGeometry,
        intent: intent as import('../services/reforestation/requirementsAgent').ReforestationUserIntent,
        projectId: project._id.toString(),
      });

      project.requirements = requirements as unknown as Record<string, unknown>;
      project.status = 'requirements_ready';
      project.reasoningRuns = [
        ...(project.reasoningRuns || []),
        { ...reasoningRun, reportId: project._id.toString() },
      ].slice(-20);
      project.errorMessage = undefined;
      await project.save();
      res.json({ project, requirements, reasoningRun });
    } catch (err) {
      const reasoningRun = (err as Error & { reasoningRun?: ReasoningRun }).reasoningRun;
      project.status = 'failed';
      project.errorMessage = err instanceof Error ? err.message : 'Requirements agent failed';
      if (reasoningRun) {
        project.reasoningRuns = [
          ...(project.reasoningRuns || []),
          { ...reasoningRun, reportId: project._id.toString() },
        ].slice(-20);
      }
      await project.save();
      throw new AppError(project.errorMessage, 500, 'REQUIREMENTS_FAILED');
    }
  }
);

/**
 * Agent 2: convert requirements → actionable planting plan.
 */
router.post(
  '/:id/plan',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        coveragePctOverride: z.number().min(1).max(100).optional(),
        treeCountOverride: z.number().int().positive().optional(),
      })
      .parse(req.body ?? {});

    const project = await ReforestationProject.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');
    if (!project.requirements) {
      throw new AppError('Run requirements agent first', 400, 'REQUIREMENTS_REQUIRED');
    }

    try {
      const { plan, reasoningRun } = await runActionAgent({
        organizationId: req.user!.organizationId,
        requirements:
          project.requirements as unknown as import('../services/reforestation/requirementsAgent').ReforestationRequirements,
        projectId: project._id.toString(),
        coveragePctOverride: body.coveragePctOverride,
        treeCountOverride: body.treeCountOverride,
      });

      project.actionPlan = plan as unknown as Record<string, unknown>;
      project.status = 'plan_ready';
      project.reasoningRuns = [
        ...(project.reasoningRuns || []),
        { ...reasoningRun, reportId: project._id.toString() },
      ].slice(-20);
      project.errorMessage = undefined;
      await project.save();
      res.json({ project, plan, reasoningRun });
    } catch (err) {
      const reasoningRun = (err as Error & { reasoningRun?: ReasoningRun }).reasoningRun;
      project.status = 'failed';
      project.errorMessage = err instanceof Error ? err.message : 'Action agent failed';
      if (reasoningRun) {
        project.reasoningRuns = [
          ...(project.reasoningRuns || []),
          { ...reasoningRun, reportId: project._id.toString() },
        ].slice(-20);
      }
      await project.save();
      throw new AppError(project.errorMessage, 500, 'PLAN_FAILED');
    }
  }
);

router.post(
  '/:id/approve',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const project = await ReforestationProject.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');
    if (!project.actionPlan) {
      throw new AppError('Build planting plan before approval', 400);
    }
    project.status = 'approved';
    await project.save();
    res.json({ project });
  }
);

/**
 * Full analysis with live SSE audit log stream:
 * site capacity → planting plan. Events: log, phase, complete, error.
 */
router.post(
  '/:id/analyze-stream',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        intent: intentSchema.optional(),
        coveragePctOverride: z.number().min(1).max(100).optional(),
        treeCountOverride: z.number().int().positive().optional(),
      })
      .parse(req.body ?? {});

    const project = await ReforestationProject.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');

    initSse(res);
    const onEntry = sseLogListener(res);

    try {
      sseSend(res, 'status', { message: 'Starting reforestation analysis…' });

      const intent = {
        name: project.name,
        description: project.description,
        ...(project.intent || {}),
        ...(body.intent || {}),
      };
      project.intent = intent;

      const { requirements, reasoningRun: run1 } = await runRequirementsAgent({
        organizationId: req.user!.organizationId,
        geometry: project.geometry as import('../models/Region').IRegionGeometry,
        intent:
          intent as import('../services/reforestation/requirementsAgent').ReforestationUserIntent,
        projectId: project._id.toString(),
        onEntry,
      });

      project.requirements = requirements as unknown as Record<string, unknown>;
      project.status = 'requirements_ready';
      project.reasoningRuns = [
        ...(project.reasoningRuns || []),
        { ...run1, reportId: project._id.toString() },
      ].slice(-20);
      await project.save();
      sseSend(res, 'phase', { phase: 'site_done', requirements });

      const { plan, reasoningRun: run2 } = await runActionAgent({
        organizationId: req.user!.organizationId,
        requirements,
        projectId: project._id.toString(),
        coveragePctOverride: body.coveragePctOverride,
        treeCountOverride: body.treeCountOverride,
        onEntry,
      });

      project.actionPlan = plan as unknown as Record<string, unknown>;
      project.status = 'plan_ready';
      project.reasoningRuns = [
        ...(project.reasoningRuns || []),
        { ...run2, reportId: project._id.toString() },
      ].slice(-20);
      project.errorMessage = undefined;
      await project.save();

      sseEnd(res, 'complete', { project, plan, requirements });
    } catch (err) {
      const reasoningRun = (err as Error & { reasoningRun?: ReasoningRun }).reasoningRun;
      project.status = 'failed';
      project.errorMessage = err instanceof Error ? err.message : 'Analysis failed';
      if (reasoningRun) {
        project.reasoningRuns = [
          ...(project.reasoningRuns || []),
          { ...reasoningRun, reportId: project._id.toString() },
        ].slice(-20);
      }
      await project.save();
      sseEnd(res, 'error', {
        error: project.errorMessage,
        reasoningRun,
      });
    }
  }
);

/** Generate reforestation report with live SSE logs */
router.post(
  '/:id/report-stream',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const project = await ReforestationProject.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');
    if (!project.actionPlan) {
      throw new AppError('Build planting plan before generating a report', 400);
    }

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    // First-time reforestation report counts toward shared lifetime report quota
    const { assertCanCreateReport, recordReportGenerated } = await import(
      '../services/usage'
    );
    const hadReport = Boolean(project.report?.generatedAt);
    await assertCanCreateReport(org, { isUpdateExisting: hadReport });

    initSse(res);
    const onEntry = sseLogListener(res);

    try {
      sseSend(res, 'status', { message: 'Generating reforestation report…' });
      const content = await generateReforestationReport({
        org,
        project,
        onEntry,
      });
      project.report = {
        title: content.title,
        summary: content.summary,
        bodyMarkdown: content.bodyMarkdown,
        package: content.package,
        generatedAt: new Date().toISOString(),
      };
      project.reasoningRuns = [
        ...(project.reasoningRuns || []),
        { ...content.reasoningRun, reportId: project._id.toString() },
      ].slice(-20);
      await project.save();
      if (!hadReport) {
        await recordReportGenerated(org._id.toString());
      }
      sseEnd(res, 'complete', { project, report: project.report });
    } catch (err) {
      const reasoningRun = (err as Error & { reasoningRun?: ReasoningRun }).reasoningRun;
      if (reasoningRun) {
        project.reasoningRuns = [
          ...(project.reasoningRuns || []),
          { ...reasoningRun, reportId: project._id.toString() },
        ].slice(-20);
        await project.save();
      }
      sseEnd(res, 'error', {
        error: err instanceof Error ? err.message : 'Report failed',
        reasoningRun,
      });
    }
  }
);

/** PDF export for reforestation report */
router.get(
  '/:id/report/pdf',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst', 'viewer'),
  async (req, res) => {
    const project = await ReforestationProject.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');
    if (!project.report) {
      throw new AppError('Generate a report first', 400);
    }
    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');
    const { assertCanExportPdf } = await import('../services/usage');
    await assertCanExportPdf(org);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="reforestation-${project._id}.pdf"`
    );
    const doc = buildReforestationPdf(
      project.report.title,
      project.report.summary,
      project.report.bodyMarkdown,
      org?.name || 'Organization',
      project.report.package as import('../services/reforestation/report').ReforestationReportPackage | undefined
    );
    doc.pipe(res);
    doc.end();
  }
);

router.delete(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin'),
  async (req, res) => {
    const project = await ReforestationProject.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Reforestation project not found');
    res.json({ ok: true });
  }
);

export default router;
