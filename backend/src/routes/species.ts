import { Router } from 'express';
import { z } from 'zod';
import { SpeciesScreening } from '../models/SpeciesScreening';
import { Organization } from '../models/Organization';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import {
  circleAreaHa,
  circlePolygon,
  isPointInIndiaBbox,
} from '../utils/geo';
import { refreshPlaceDerivedName } from '../services/areaIdentity';
import {
  occupancyForSpeciesKey,
  speciesDatasetStatus,
} from '../services/species/dataset';
import { mediaForKeys, mediaStatus } from '../services/species/media';
import { runSpeciesScreenAgent } from '../services/species/screenAgent';
import { applySpeciesSite } from '../services/species/site';
import { buildSpeciesPdf } from '../services/species/speciesPdf';
import type { ReasoningRun } from '../services/agentTrace';
import { initSse, sseLogListener, sseSend, sseEnd } from '../utils/sse';

const router = Router();
router.use(authenticate);

const MIN_RADIUS_KM = 1;
const MAX_RADIUS_KM = 50;

const radiiSchema = z
  .array(z.number().min(MIN_RADIUS_KM).max(MAX_RADIUS_KM))
  .min(2)
  .max(3)
  .refine((arr) => new Set(arr).size === arr.length, {
    message: 'Radii must be unique',
  });

const siteBodySchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  radiiKm: radiiSchema.optional(),
  locationLabel: z.string().optional(),
  name: z.string().min(1).optional(),
});

router.get('/dataset', (_req, res) => {
  res.json(speciesDatasetStatus());
});

router.get('/dataset/media', (req, res) => {
  const raw = String(req.query.keys || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .slice(0, 400);
  const status = mediaStatus();
  res.json({
    ...status,
    byKey: raw.length ? mediaForKeys(raw) : {},
  });
});

router.get('/dataset/occupancy/:speciesKey', (req, res) => {
  const speciesKey = Number(req.params.speciesKey);
  if (!Number.isFinite(speciesKey) || speciesKey <= 0) {
    throw new AppError('speciesKey must be a positive GBIF key', 400);
  }
  const occ = occupancyForSpeciesKey(speciesKey);
  if (!occ) throw new NotFoundError('Species not in this snapshot');
  res.json(occ);
});

router.get('/', async (req, res) => {
  const projects = await SpeciesScreening.find({
    organizationId: req.user!.organizationId,
  })
    .sort({ updatedAt: -1 })
    .limit(100)
    .select('-reasoningRuns.entries -result.species');
  res.json({ projects });
});

router.get('/:id', async (req, res) => {
  const project = await SpeciesScreening.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  });
  if (!project) throw new NotFoundError('Species screening not found');
  res.json({ project });
});

router.get('/:id/reasoning', async (req, res) => {
  const project = await SpeciesScreening.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).select('name reasoningRuns status');
  if (!project) throw new NotFoundError('Species screening not found');
  res.json({
    projectId: project._id,
    name: project.name,
    runs: project.reasoningRuns || [],
  });
});

router.post(
  '/',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1),
        description: z.string().optional(),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        radiiKm: radiiSchema,
        locationLabel: z.string().optional(),
      })
      .parse(req.body);

    if (!isPointInIndiaBbox(body.lat, body.lng)) {
      throw new AppError(
        'This product only screens sites in India (6.5–35.7°N, 68–97.5°E).',
        400
      );
    }

    const radiiKm = [...body.radiiKm].sort((a, b) => a - b);
    const outer = radiiKm[radiiKm.length - 1];
    const geometry = circlePolygon(body.lng, body.lat, outer);
    const areaHa = circleAreaHa(outer);

    let name = body.name;
    let locationLabel = body.locationLabel;
    try {
      const refreshed = await refreshPlaceDerivedName({
        currentName: body.name,
        lat: body.lat,
        lng: body.lng,
        areaHa,
      });
      if (refreshed.replaced) name = refreshed.name;
      if (!locationLabel) locationLabel = refreshed.name;
    } catch {
      /* geocode optional */
    }

    const project = await SpeciesScreening.create({
      organizationId: req.user!.organizationId,
      createdBy: req.user!.id,
      name,
      description: body.description,
      center: { type: 'Point', coordinates: [body.lng, body.lat] },
      radiiKm,
      geometry,
      areaHa,
      status: 'draft',
      locationLabel: locationLabel || name,
      reasoningRuns: [],
    });

    res.status(201).json({ project });
  }
);

router.patch(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = siteBodySchema.parse(req.body);
    const project = await SpeciesScreening.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Species screening not found');

    const [curLng, curLat] = project.center.coordinates;
    const lat = body.lat ?? curLat;
    const lng = body.lng ?? curLng;
    if ((body.lat != null) !== (body.lng != null)) {
      throw new AppError('lat and lng must be sent together', 400);
    }
    await applySpeciesSite(project, {
      lat,
      lng,
      radiiKm: body.radiiKm ?? project.radiiKm,
      locationLabel: body.locationLabel,
      name: body.name,
    });
    await project.save();
    res.json({ project });
  }
);

router.get(
  '/:id/report/pdf',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst', 'viewer'),
  async (req, res) => {
    const project = await SpeciesScreening.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Species screening not found');
    if (!project.report) {
      throw new AppError('Run a screening before exporting PDF', 400);
    }
    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');
    const { assertCanExportPdf } = await import('../services/usage');
    await assertCanExportPdf(org);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="species-screening-${project._id}.pdf"`
    );
    const q = req.query as Record<string, unknown>;
    const catRaw = String(q.categories || 'CR,EN,VU');
    const categories = catRaw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((c): c is 'CR' | 'EN' | 'VU' =>
        c === 'CR' || c === 'EN' || c === 'VU'
      );
    const truthy = (v: unknown) => v === '1' || v === 'true';
    const doc = await buildSpeciesPdf(
      project.report.title,
      project.report.summary,
      project.report.bodyMarkdown,
      org.name || 'Organization',
      project.report.package as Parameters<typeof buildSpeciesPdf>[4],
      {
        categories: categories.length ? categories : ['CR', 'EN', 'VU'],
        includeSources: truthy(q.sources),
        includeLegal: truthy(q.legal),
      }
    );
    doc.pipe(res);
    doc.end();
  }
);

router.post(
  '/:id/screen-stream',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const project = await SpeciesScreening.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!project) throw new NotFoundError('Species screening not found');

    const ds = speciesDatasetStatus();
    if (!ds.ready) {
      throw new AppError(
        ds.error || 'Species dataset is not built on this server',
        503
      );
    }

    const body = siteBodySchema.parse(req.body || {});
    const [curLng, curLat] = project.center.coordinates;
    if (body.lat != null || body.lng != null || body.radiiKm || body.name || body.locationLabel) {
      if ((body.lat != null) !== (body.lng != null)) {
        throw new AppError('lat and lng must be sent together', 400);
      }
      await applySpeciesSite(project, {
        lat: body.lat ?? curLat,
        lng: body.lng ?? curLng,
        radiiKm: body.radiiKm ?? project.radiiKm,
        locationLabel: body.locationLabel,
        name: body.name,
      });
    }

    const [lng, lat] = project.center.coordinates;
    project.status = 'screening';
    project.errorMessage = undefined;
    await project.save();

    initSse(res);
    const onEntry = sseLogListener(res);
    try {
      sseSend(res, 'status', { message: 'Starting India species screening…' });
      const { result, report, reasoningRun } = await runSpeciesScreenAgent({
        name: project.name,
        lat,
        lng,
        radiiKm: project.radiiKm,
        locationLabel: project.locationLabel,
        organizationId: req.user!.organizationId,
        onEntry,
      });
      project.result = result as unknown as Record<string, unknown>;
      project.report = {
        ...report,
        generatedAt: new Date().toISOString(),
      };
      project.datasetVersion = result.datasetVersion;
      project.status = 'ready';
      project.reasoningRuns = [
        ...(project.reasoningRuns || []),
        { ...reasoningRun, reportId: project._id.toString() },
      ];
      await project.save();
      sseEnd(res, 'complete', {
        projectId: project._id,
        status: project.status,
        speciesCount: result.species.length,
      });
    } catch (err) {
      const reasoningRun = (err as Error & { reasoningRun?: ReasoningRun })
        .reasoningRun;
      project.status = 'failed';
      project.errorMessage = err instanceof Error ? err.message : String(err);
      if (reasoningRun) {
        project.reasoningRuns = [
          ...(project.reasoningRuns || []),
          { ...reasoningRun, reportId: project._id.toString() },
        ];
      }
      await project.save();
      sseEnd(res, 'error', {
        error: project.errorMessage,
        reasoningRun,
      });
    }
  }
);

export default router;
