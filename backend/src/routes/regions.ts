import { Router } from 'express';
import { z } from 'zod';
import { Region } from '../models/Region';
import { Organization } from '../models/Organization';
import { authenticate, requireRoles } from '../middleware/auth';
import { requireValidLicense } from '../middleware/license';
import { AppError, NotFoundError } from '../utils/errors';
import {
  distanceMeters,
  polygonAreaHa,
  polygonCentroid,
  squareAroundPoint,
} from '../utils/geo';
import { geocodeSearch } from '../services/geocode';
import { refreshPlaceDerivedName } from '../services/areaIdentity';
import {
  assertAoiAreaAllowed,
  maxAoiAreaHaForOrg,
  maxHalfSideKmForAreaHa,
} from '../config/aoiLimits';

const router = Router();
router.use(authenticate);

const geometrySchema = z.object({
  type: z.enum(['Polygon', 'MultiPolygon']),
  coordinates: z.array(z.any()),
});

const createSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().optional(),
  landType: z.string().default('wetland'),
  geometry: geometrySchema.optional(),
  /** Create region from lat/lng + optional buffer km */
  center: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      /** Max enforced against plan AOI area limit (not a free 100 km half-side) */
      halfSideKm: z.number().positive().max(50).optional(),
    })
    .optional(),
  source: z
    .enum(['map_draw', 'geocode', 'google_earth', 'geojson_upload', 'kml_upload'])
    .default('map_draw'),
  externalRefs: z
    .object({
      googleEarthAssetId: z.string().optional(),
      googlePlaceId: z.string().optional(),
      address: z.string().optional(),
    })
    .optional(),
  tags: z.array(z.string()).optional(),
  metadata: z.record(z.unknown()).optional(),
});

router.get('/', async (req, res) => {
  const landType = req.query.landType as string | undefined;
  const filter: Record<string, unknown> = {
    organizationId: req.user!.organizationId,
  };
  if (landType) filter.landType = landType;

  const regions = await Region.find(filter).sort({ updatedAt: -1 });
  res.json({ regions });
});

/** Search locations (Google Maps if key set, else Nominatim) — must be before /:id */
router.get('/tools/geocode', async (req, res) => {
  const q = z.string().min(1).parse(req.query.q);
  const results = await geocodeSearch(q);
  res.json({ results });
});

router.get('/:id', async (req, res) => {
  const region = await Region.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  });
  if (!region) throw new NotFoundError('Region not found');
  res.json({ region });
});

/** Project-level agent run index (reasoning logs stay with the AOI/project) */
router.get('/:id/agent-runs', async (req, res) => {
  const region = await Region.findOne({
    _id: req.params.id,
    organizationId: req.user!.organizationId,
  }).select('name agentRuns');
  if (!region) throw new NotFoundError('Region not found');
  res.json({
    regionId: region._id,
    name: region.name,
    agentRuns: [...(region.agentRuns || [])].reverse(),
  });
});

router.post(
  '/',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = createSchema.parse(req.body);

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    const count = await Region.countDocuments({ organizationId: org._id });
    if (!org.freeUsage && count >= org.features.maxRegions) {
      throw new AppError(
        `Region limit reached (${org.features.maxRegions}). Upgrade license.`,
        402,
        'REGION_LIMIT'
      );
    }

    const maxHa = maxAoiAreaHaForOrg(org);
    const maxHalfKm = maxHalfSideKmForAreaHa(maxHa);

    let geometry = body.geometry;
    if (!geometry && body.center) {
      const half = body.center.halfSideKm ?? 1;
      if (half > maxHalfKm) {
        throw new AppError(
          `Buffer half-side ${half} km exceeds plan max (~${maxHalfKm} km for ${maxHa.toLocaleString()} ha).`,
          400,
          'AOI_TOO_LARGE'
        );
      }
      geometry = squareAroundPoint(body.center.lng, body.center.lat, half);
    }
    if (!geometry) {
      throw new AppError('Provide geometry (GeoJSON) or center lat/lng', 400);
    }

    const areaHa = polygonAreaHa(geometry);
    assertAoiAreaAllowed(areaHa, org);
    const centroid = polygonCentroid(geometry);
    const center = centroid
      ? { type: 'Point' as const, coordinates: centroid }
      : body.center
        ? {
            type: 'Point' as const,
            coordinates: [body.center.lng, body.center.lat] as [number, number],
          }
        : undefined;

    let name = body.name;
    const externalRefs = { ...(body.externalRefs || {}) };
    if (centroid) {
      const refreshed = await refreshPlaceDerivedName({
        currentName: body.name,
        lat: centroid[1],
        lng: centroid[0],
        areaHa,
        addressHint: externalRefs.address,
      });
      if (refreshed.replaced) {
        name = refreshed.name;
        if (refreshed.identity.fullAddress) {
          externalRefs.address = refreshed.identity.fullAddress;
        }
      }
    }

    const region = await Region.create({
      organizationId: req.user!.organizationId,
      createdBy: req.user!.id,
      name,
      description: body.description,
      landType: body.landType,
      geometry,
      center,
      areaHa,
      source: body.source,
      externalRefs,
      tags: body.tags ?? [],
      metadata: body.metadata,
    });

    res.status(201).json({ region });
  }
);

router.patch(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        landType: z.string().optional(),
        geometry: geometrySchema.optional(),
        tags: z.array(z.string()).optional(),
        metadata: z.record(z.unknown()).optional(),
      })
      .parse(req.body);

    const region = await Region.findOne({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!region) throw new NotFoundError('Region not found');

    if (body.name !== undefined) region.name = body.name;
    if (body.description !== undefined) region.description = body.description;
    if (body.landType !== undefined) region.landType = body.landType;
    if (body.tags !== undefined) region.tags = body.tags;
    if (body.metadata !== undefined) region.metadata = body.metadata;
    if (body.geometry) {
      const org = await Organization.findById(req.user!.organizationId);
      const areaHa = polygonAreaHa(body.geometry);
      assertAoiAreaAllowed(areaHa, org);
      const prevCenter = region.center?.coordinates as
        | [number, number]
        | undefined;
      region.geometry = body.geometry;
      region.areaHa = areaHa;
      const c = polygonCentroid(body.geometry);
      if (c) region.center = { type: 'Point', coordinates: c };
      if (body.name === undefined && c) {
        const shift =
          prevCenter && prevCenter.length >= 2
            ? distanceMeters(prevCenter, c)
            : undefined;
        const refreshed = await refreshPlaceDerivedName({
          currentName: region.name,
          lat: c[1],
          lng: c[0],
          areaHa,
          addressHint: region.externalRefs?.address,
          centroidShiftMeters: shift,
        });
        if (refreshed.replaced) {
          region.name = refreshed.name;
          if (refreshed.identity.fullAddress) {
            if (!region.externalRefs) {
              region.externalRefs = {
                address: refreshed.identity.fullAddress,
              };
            } else {
              region.externalRefs.address = refreshed.identity.fullAddress;
            }
          }
        }
      }
    }
    await region.save();
    res.json({ region });
  }
);

router.delete(
  '/:id',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const region = await Region.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.user!.organizationId,
    });
    if (!region) throw new NotFoundError('Region not found');
    res.json({ ok: true });
  }
);

/**
 * Import a region from Google Earth style payload.
 * Accepts GeoJSON geometry (user exports from Earth) + optional asset id.
 */
router.post(
  '/import/google-earth',
  requireValidLicense,
  requireRoles('owner', 'admin', 'analyst'),
  async (req, res) => {
    const body = z
      .object({
        name: z.string().min(1),
        description: z.string().optional(),
        landType: z.string().default('wetland'),
        geometry: geometrySchema,
        googleEarthAssetId: z.string().optional(),
        tags: z.array(z.string()).optional(),
      })
      .parse(req.body);

    const org = await Organization.findById(req.user!.organizationId);
    if (!org) throw new NotFoundError('Organization not found');

    const count = await Region.countDocuments({ organizationId: org._id });
    if (!org.freeUsage && count >= org.features.maxRegions) {
      throw new AppError(
        `Region limit reached (${org.features.maxRegions}). Upgrade license.`,
        402,
        'REGION_LIMIT'
      );
    }

    const areaHa = polygonAreaHa(body.geometry);
    assertAoiAreaAllowed(areaHa, org);
    const centroid = polygonCentroid(body.geometry);

    const region = await Region.create({
      organizationId: req.user!.organizationId,
      createdBy: req.user!.id,
      name: body.name,
      description: body.description,
      landType: body.landType,
      geometry: body.geometry,
      center: centroid
        ? { type: 'Point', coordinates: centroid }
        : undefined,
      areaHa,
      source: 'google_earth',
      externalRefs: {
        googleEarthAssetId: body.googleEarthAssetId,
      },
      tags: body.tags ?? [],
    });

    res.status(201).json({ region });
  }
);

export default router;
