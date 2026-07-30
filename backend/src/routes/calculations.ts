import { Router } from 'express';
import { z } from 'zod';
import { Calculation } from '../models/Calculation';
import { Region } from '../models/Region';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import { requireLandTypeProvider } from '../services/landTypes/registry';
import { analyzeWetlandAoi } from '../services/gee';
import { polygonAreaHa } from '../utils/geo';

const router = Router();
router.use(authenticate);

router.get('/', async (req, res) => {
  const regionId = req.query.regionId as string | undefined;
  const filter: Record<string, unknown> = {
    organizationId: req.user!.organizationId,
  };
  if (regionId) filter.regionId = regionId;

  const calculations = await Calculation.find(filter)
    .sort({ createdAt: -1 })
    .limit(100)
    .populate('regionId', 'name landType areaHa');
  res.json({ calculations });
});

router.get('/:id', async (req, res) => {
  const calc = await Calculation.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).populate('regionId');
  if (!calc) throw new NotFoundError('Calculation not found');
  res.json({ calculation: calc });
});

/**
 * Run a carbon sequestration estimate for a region.
 * Uses land-type provider + optional GEE classification.
 */
router.post(
  '/',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        regionId: z.string().min(1),
        projectionYears: z.number().int().min(1).max(200).default(20),
        useGee: z.boolean().default(true),
        includeMethaneNote: z.boolean().default(true),
        regionalOverrides: z.record(z.number()).optional(),
      })
      .parse(req.body);

    const region = await Region.findOne({
      _id: body.regionId,
      organizationId: req.user!.organizationId,
    });
    if (!region) throw new NotFoundError('Region not found');

    let provider;
    try {
      provider = requireLandTypeProvider(region.landType);
    } catch {
      throw new AppError(
        `Land type "${region.landType}" is not supported yet. Available providers are registered in the land-type registry.`,
        400,
        'UNSUPPORTED_LAND_TYPE'
      );
    }

    const calc = await Calculation.create({
      organizationId: req.user!.organizationId,
      regionId: region._id,
      createdBy: req.user!.id,
      landType: region.landType,
      status: 'running',
      startedAt: new Date(),
      parameters: {
        projectionYears: body.projectionYears,
        useGee: body.useGee,
        includeMethaneNote: body.includeMethaneNote,
        regionalOverrides: body.regionalOverrides,
      },
    });

    try {
      const areaHa =
        region.areaHa && region.areaHa > 0
          ? region.areaHa
          : polygonAreaHa(region.geometry);

      let subtypeFractions: Record<string, number> | undefined;
      let remoteSensingSummary: Record<string, unknown> | undefined;

      if (body.useGee && region.landType === 'wetland') {
        const gee = await analyzeWetlandAoi(region.geometry, areaHa);
        subtypeFractions = gee.subtypeFractions;
        remoteSensingSummary = {
          mode: gee.mode,
          wetlandFraction: gee.wetlandFraction,
          features: gee.features,
          notes: gee.notes,
        };
        // Scale area by detected wetland fraction when mock/live provides it
        const effectiveArea = areaHa * (gee.wetlandFraction ?? 1);
        const result = provider.estimate({
          geometry: region.geometry,
          areaHa: effectiveArea,
          projectionYears: body.projectionYears,
          includeMethaneNote: body.includeMethaneNote,
          subtypeFractions,
          remoteSensingSummary,
          regionalOverrides: body.regionalOverrides,
        });
        // Keep total AOI for transparency
        result.totalAreaHa = Math.round(areaHa * 10000) / 10000;
        calc.result = result;
      } else {
        calc.result = provider.estimate({
          geometry: region.geometry,
          areaHa,
          projectionYears: body.projectionYears,
          includeMethaneNote: body.includeMethaneNote,
          regionalOverrides: body.regionalOverrides,
        });
      }

      calc.status = 'completed';
      calc.completedAt = new Date();
      await calc.save();
    } catch (err) {
      calc.status = 'failed';
      calc.errorMessage = err instanceof Error ? err.message : 'Calculation failed';
      calc.completedAt = new Date();
      await calc.save();
      throw new AppError(calc.errorMessage, 500, 'CALCULATION_FAILED');
    }

    res.status(201).json({ calculation: calc });
  }
);

router.delete(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const calc = await Calculation.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!calc) throw new NotFoundError('Calculation not found');
    res.json({ ok: true });
  }
);

export default router;
