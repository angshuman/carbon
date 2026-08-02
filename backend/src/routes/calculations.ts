import { Router } from 'express';
import { z } from 'zod';
import { Calculation } from '../models/Calculation';
import { Region } from '../models/Region';
import { User } from '../models/User';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import { runCalculationAgent } from '../services/calculationAgent';
import type { ReasoningRun } from '../services/agentTrace';
import {
  buildAdjustmentRecords,
  recomputeFromBreakdown,
} from '../services/recomputeResult';
import { fetchAoiImagery } from '../services/reportImagery';
import { polygonCentroid, geometryBbox } from '../utils/geo';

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
    .select('-reasoningRuns.entries')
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

router.get('/:id/reasoning', async (req, res) => {
  const calc = await Calculation.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).select('landType priorLandType reasoningRuns status result.method');
  if (!calc) throw new NotFoundError('Calculation not found');
  res.json({
    calculationId: calc._id,
    landType: calc.landType,
    priorLandType: calc.priorLandType,
    runs: calc.reasoningRuns || [],
  });
});

/**
 * Run RS land-cover identification + carbon estimate.
 * Does not assume wetland — detects cover via live GEE then routes pathways.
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
        includeMethaneNote: z.boolean().default(true),
        regionalOverrides: z.record(z.number()).optional(),
        /** Persist detected land type onto the region (default true) */
        updateRegionLandType: z.boolean().default(true),
      })
      .parse(req.body);

    const region = await Region.findOne({
      _id: body.regionId,
      organizationId: req.user!.organizationId,
    });
    if (!region) throw new NotFoundError('Region not found');

    const calc = await Calculation.create({
      organizationId: req.user!.organizationId,
      regionId: region._id,
      createdBy: req.user!.id,
      landType: 'detecting',
      priorLandType: region.landType,
      status: 'running',
      startedAt: new Date(),
      parameters: {
        projectionYears: body.projectionYears,
        useGee: true,
        includeMethaneNote: body.includeMethaneNote,
        regionalOverrides: body.regionalOverrides,
      },
      reasoningRuns: [],
    });

    try {
      const agentResult = await runCalculationAgent({
        region,
        organizationId: req.user!.organizationId,
        projectionYears: body.projectionYears,
        includeMethaneNote: body.includeMethaneNote,
        regionalOverrides: body.regionalOverrides,
        calculationId: calc._id.toString(),
      });

      calc.landType = agentResult.detectedLandType;
      calc.priorLandType = agentResult.previousLandType;
      calc.result = agentResult.result;
      calc.originalResult = agentResult.result;
      calc.reviewStatus = 'pending_review';
      calc.adjustments = [];
      calc.reasoningRuns = [agentResult.reasoningRun];
      calc.status = 'completed';
      calc.completedAt = new Date();
      await calc.save();

      // Update project land type to detected classification
      if (body.updateRegionLandType) {
        region.landType = agentResult.detectedLandType;
        region.metadata = {
          ...(region.metadata || {}),
          lastDetection: {
            at: new Date().toISOString(),
            primary: agentResult.analysis.decision.primaryLandType,
            confidence: agentResult.analysis.decision.primaryConfidence,
            isMosaic: agentResult.analysis.decision.isMosaic,
            calculationId: calc._id.toString(),
            fractions: agentResult.analysis.decision.landClassFractions,
          },
        };
        // Append lightweight agent index on region
        const run = agentResult.reasoningRun;
        const summary = {
          runId: run.runId,
          reportId: undefined as string | undefined,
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
        const prev = region.agentRuns || [];
        region.agentRuns = [...prev, summary].slice(-50);
        await region.save();
      }
    } catch (err) {
      const reasoningRun = (err as Error & { reasoningRun?: ReasoningRun })
        .reasoningRun;
      calc.status = 'failed';
      calc.errorMessage = err instanceof Error ? err.message : 'Calculation failed';
      calc.completedAt = new Date();
      if (reasoningRun) {
        calc.reasoningRuns = [reasoningRun];
      }
      await calc.save();
      throw new AppError(calc.errorMessage, 500, 'CALCULATION_FAILED');
    }

    const populated = await Calculation.findById(calc._id).populate(
      'regionId',
      'name landType areaHa'
    );
    res.status(201).json({ calculation: populated });
  }
);

/**
 * Review payload: calc + classified map/legend for analyst QA before report.
 */
router.get(
  '/:id/review',
  requireRoles('owner', 'admin', 'analyst', 'viewer'),
  async (req, res) => {
    const calc = await Calculation.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    }).populate('regionId');
    if (!calc) throw new NotFoundError('Calculation not found');
    if (calc.status !== 'completed' || !calc.result) {
      throw new AppError('Calculation must be completed before review', 400);
    }

    const region = calc.regionId as unknown as import('../models/Region').IRegion & {
      _id: import('mongoose').Types.ObjectId;
    };

    // Cache classified map for review UX
    if (!calc.reviewMap?.classifiedMapBase64 && region?.geometry) {
      try {
        const centroidCoords = polygonCentroid(region.geometry);
        const centroid = centroidCoords
          ? { lng: centroidCoords[0], lat: centroidCoords[1] }
          : null;
        const bbox = geometryBbox(region.geometry);
        const imagery = await fetchAoiImagery({
          geometry: region.geometry,
          centroid,
          bbox,
          regionName: region.name,
        });
        calc.reviewMap = {
          classifiedMapBase64: imagery.classifiedMapBase64,
          classifiedMapUrl: imagery.classifiedMapUrl,
          satelliteThumbBase64: imagery.satelliteThumbBase64,
          landCoverLegend: imagery.landCoverLegend,
          fetchedAt: new Date().toISOString(),
        };
        await calc.save();
      } catch (err) {
        console.warn('Review map fetch failed:', err);
      }
    }

    res.json({
      calculation: calc,
      review: {
        status: calc.reviewStatus || 'pending_review',
        canEdit: calc.reviewStatus !== 'approved',
        map: calc.reviewMap || null,
        originalResult: calc.originalResult || calc.result,
        currentResult: calc.result,
        adjustments: calc.adjustments || [],
        reviewNotes: calc.reviewNotes,
        policy: {
          rateChangeRequiresJustification: true,
          areaChangeRequiresJustificationPct: 10,
          reportRequiresApproval: true,
          guidance:
            'Compare the classified map to field knowledge. Adjust areas/rates only when you have a reason; rate changes always need justification. Approve when ready for report generation.',
        },
      },
    });
  }
);

/**
 * Apply analyst adjustments to breakdown rows; recompute totals.
 * Justification required for rate changes and large area changes.
 */
router.patch(
  '/:id/adjustments',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        edits: z
          .array(
            z.object({
              subtype: z.string(),
              areaHa: z.number().optional(),
              rateTcPerHaYr: z.number().optional(),
              rateLow: z.number().optional(),
              rateHigh: z.number().optional(),
              label: z.string().optional(),
              justification: z.string().optional(),
            })
          )
          .min(1),
        reviewNotes: z.string().optional(),
      })
      .parse(req.body);

    const calc = await Calculation.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!calc) throw new NotFoundError('Calculation not found');
    if (calc.status !== 'completed' || !calc.result) {
      throw new AppError('Calculation not ready for adjustments', 400);
    }
    if (calc.reviewStatus === 'approved') {
      throw new AppError(
        'Calculation is approved and locked. Create a new calculation to change numbers.',
        400,
        'REVIEW_LOCKED'
      );
    }

    if (!calc.originalResult) {
      calc.originalResult = calc.result;
    }

    const user = await User.findById(req.user!.id);
    let records;
    let merged;
    try {
      // Stack on current result so successive patches compose
      const builtCurrent = buildAdjustmentRecords(
        calc.result.breakdown.map((b) => ({ ...b })),
        body.edits,
        { id: req.user!.id, name: user?.name }
      );
      records = builtCurrent.records;
      merged = builtCurrent.merged;
    } catch (err) {
      throw new AppError(
        err instanceof Error ? err.message : 'Invalid adjustments',
        400,
        'ADJUSTMENT_INVALID'
      );
    }

    if (!records.length) {
      throw new AppError('No numeric changes detected in edits', 400);
    }

    const recomputed = recomputeFromBreakdown(merged, {
      totalAreaHa: calc.originalResult.totalAreaHa,
      projectionYears: calc.result.projectionYears,
      method: calc.originalResult.method,
      caveats: calc.originalResult.caveats,
      remoteSensingSummary: calc.originalResult.remoteSensingSummary,
      uncertaintyFraction: calc.originalResult.uncertaintyFraction,
      adjusted: true,
    });

    calc.result = recomputed;
    calc.adjustments = [...(calc.adjustments || []), ...records];
    calc.reviewStatus = 'adjusted';
    if (body.reviewNotes !== undefined) calc.reviewNotes = body.reviewNotes;
    await calc.save();

    res.json({
      calculation: calc,
      applied: records,
      message: `${records.length} field change(s) applied; totals recomputed.`,
    });
  }
);

/** Reset result to original RS baseline; clear adjustments */
router.post(
  '/:id/reset-adjustments',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const calc = await Calculation.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!calc) throw new NotFoundError('Calculation not found');
    if (calc.reviewStatus === 'approved') {
      throw new AppError('Approved calculation is locked', 400, 'REVIEW_LOCKED');
    }
    if (!calc.originalResult) {
      throw new AppError('No original baseline stored', 400);
    }
    calc.result = calc.originalResult;
    calc.adjustments = [];
    calc.reviewStatus = 'pending_review';
    calc.reviewNotes = undefined;
    await calc.save();
    res.json({ calculation: calc });
  }
);

/** Approve calculation for report generation */
router.post(
  '/:id/approve',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        reviewNotes: z.string().optional(),
      })
      .parse(req.body ?? {});

    const calc = await Calculation.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!calc) throw new NotFoundError('Calculation not found');
    if (calc.status !== 'completed' || !calc.result) {
      throw new AppError('Calculation must be completed before approval', 400);
    }

    calc.reviewStatus = 'approved';
    calc.approvedAt = new Date();
    calc.approvedBy = req.user!.id as unknown as import('mongoose').Types.ObjectId;
    if (body.reviewNotes) calc.reviewNotes = body.reviewNotes;
    await calc.save();

    res.json({
      calculation: calc,
      message: 'Calculation approved. You can generate a report.',
    });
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
