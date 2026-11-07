import type { ICalculation, ICalculationResult } from '../models/Calculation';
import type { IRegion } from '../models/Region';
import type { IOrganization } from '../models/Organization';
import { C_TO_CO2E } from '../models/Calculation';
import {
  geometryBbox,
  geometryVertices,
  polygonAreaHa,
  polygonCentroid,
} from '../utils/geo';
import { fetchAoiImagery } from './reportImagery';
import { resolveAreaIdentity } from './areaIdentity';

/**
 * Client-facing screening report package.
 * Built so a carbon buyer / restoration client can audit site identity,
 * land mix, math, uncertainty, and remote-sensing provenance.
 */

export interface ReportPackage {
  generatedAt: string;
  documentControl: {
    reportType: string;
    screeningLevel: boolean;
    intendedUse: string;
    notFor: string[];
  };
  organization: {
    name: string;
    licenseTier?: string;
  };
  site: {
    name: string;
    description?: string;
    landType: string;
    source: string;
    areaHaDeclared: number;
    areaHaFromGeometry: number;
    centroid: { lat: number; lng: number } | null;
    bbox: { west: number; south: number; east: number; north: number } | null;
    vertices: Array<{ lat: number; lng: number; order: number }>;
    geoJson: IRegion['geometry'];
    externalRefs?: IRegion['externalRefs'];
    tags: string[];
    /** Approximate place identity for subtitle / client recognition */
    locationLabel?: string;
    locationSubtitle?: string;
    locationConfidence?: 'high' | 'medium' | 'low';
    locationSource?: string;
  };
  imagery: {
    overviewMapUrl?: string;
    satelliteThumbUrl?: string;
    satelliteThumbBase64?: string;
    /** Pixel-level classified land cover (Dynamic World colors) */
    classifiedMapBase64?: string;
    classifiedMapUrl?: string;
    landCoverLegend: Array<{
      value: number;
      key: string;
      label: string;
      color: string;
      carbonClass: string;
    }>;
    landTypePanels: Array<{
      subtype: string;
      label: string;
      color: string;
      areaHa: number;
      sharePct: number;
      visualNote: string;
      legendSwatch: string;
    }>;
    notes: string[];
  };
  remoteSensing?: {
    mode: string;
    wetlandFraction?: number;
    features?: Record<string, unknown>;
    notes?: string[];
  };
  areaBreakdown: Array<{
    subtype: string;
    label: string;
    color: string;
    areaHa: number;
    shareOfEffectiveWetlandPct: number;
    shareOfAoiPct: number;
    rateTcPerHaYr: number;
    rateLow: number;
    rateHigh: number;
  }>;
  carbon: {
    conversionFactorCtoCo2e: number;
    annualSequestrationTc: number;
    annualSequestrationTcLow: number;
    annualSequestrationTcHigh: number;
    annualSequestrationTco2e: number;
    annualSequestrationTco2eLow: number;
    annualSequestrationTco2eHigh: number;
    projectionYears: number;
    projectedTotalTc: number;
    projectedTotalTco2e: number;
    uncertaintyFraction: number;
    method: string;
    bySubtype: Array<{
      label: string;
      color: string;
      annualTc: number;
      annualTcLow: number;
      annualTcHigh: number;
      annualTco2e: number;
      notes?: string;
    }>;
  };
  computation: {
    overview: string;
    steps: Array<{
      step: number;
      title: string;
      formula: string;
      inputs: Record<string, string | number>;
      result: string;
      notes?: string;
    }>;
  };
  charts: {
    areaPie: ChartSpec;
    carbonBars: ChartSpec;
    uncertaintyRange: ChartSpec;
    cumulativeProjection: ChartSpec;
  };
  /** Section A = main carbon fields; Section B = reforestation potential */
  sections: {
    sectionATitle: string;
    sectionBTitle: string;
    reforestationPotential?: Record<string, unknown>;
  };
  caveats: string[];
  clientChecklist: string[];
}

/** Axis metadata so UX + PDF always show label, unit, and numeric range. */
export interface AxisSpec {
  /** Short axis title, e.g. "Year" or "Subtype" */
  label: string;
  /** Unit string shown with the axis, e.g. "t CO₂e" or "ha" */
  unit?: string;
  /** Explicit domain min (defaults to 0 for quantitative axes) */
  min?: number;
  /** Explicit domain max (defaults to data max) */
  max?: number;
}

export interface ChartSpec {
  type: 'pie' | 'bar' | 'range' | 'line';
  title: string;
  /** Primary measure unit (pie values / default Y for bar & line) */
  unit?: string;
  xAxis?: AxisSpec;
  yAxis?: AxisSpec;
  slices?: Array<{ label: string; value: number; color: string }>;
  bars?: Array<{ label: string; value: number; color: string; low?: number; high?: number }>;
  series?: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
}

const SUBTYPE_COLORS: Record<string, string> = {
  mangroves: '#0f766e',
  tidal_salt_marshes: '#0369a1',
  seagrasses: '#0284c7',
  peatlands: '#7c3aed',
  freshwater_marshes: '#16a34a',
};

function colorFor(subtype: string, i: number): string {
  if (SUBTYPE_COLORS[subtype]) return SUBTYPE_COLORS[subtype];
  const fallback = ['#059669', '#2563eb', '#d97706', '#db2777', '#4f46e5', '#65a30d'];
  return fallback[i % fallback.length];
}

/** Optional agent logger so package build can stream API/fetch steps live. */
export type PackageBuildLog = {
  fetch?: (label: string, detail?: Record<string, unknown>) => void;
  analyze?: (label: string, detail?: Record<string, unknown>) => void;
  apiCall?: (
    method: string,
    target: string,
    detail?: Record<string, unknown>
  ) => void;
  observe?: (message: string, data?: Record<string, unknown>) => void;
  thought?: (message: string, data?: Record<string, unknown>) => void;
};

export async function buildReportPackage(input: {
  org: IOrganization;
  region: IRegion;
  calculation: ICalculation;
  log?: PackageBuildLog;
}): Promise<ReportPackage> {
  const { org, region, calculation, log } = input;
  const result = calculation.result as ICalculationResult;
  if (!result) throw new Error('Calculation has no result');

  log?.fetch?.('Calculation result + region geometry from database', {
    calculationId: calculation._id.toString(),
    regionId: region._id.toString(),
    landType: calculation.landType,
    annualTco2e: result.annualSequestrationTco2e,
    areaHa: result.totalAreaHa,
  });

  const geomArea = polygonAreaHa(region.geometry);
  const centroidCoords = polygonCentroid(region.geometry);
  const centroid = centroidCoords
    ? { lng: centroidCoords[0], lat: centroidCoords[1] }
    : region.center?.coordinates
      ? { lng: region.center.coordinates[0], lat: region.center.coordinates[1] }
      : null;
  const bbox = geometryBbox(region.geometry);
  const verts = geometryVertices(region.geometry).map((v, i) => ({
    order: i + 1,
    lat: v.lat,
    lng: v.lng,
  }));

  const rs = result.remoteSensingSummary as
    | {
        mode?: string;
        wetlandFraction?: number;
        features?: Record<string, unknown>;
        notes?: string[];
        landCoverDecision?: { primaryLandType?: string };
      }
    | undefined;

  const wetlandFraction = rs?.wetlandFraction ?? 1;
  const effectiveWetlandHa = result.breakdown.reduce((s, b) => s + b.areaHa, 0);
  const aoiHa = result.totalAreaHa || geomArea;

  const areaBreakdown = result.breakdown.map((b, i) => {
    const color = colorFor(b.subtype, i);
    return {
      subtype: b.subtype,
      label: b.label,
      color,
      areaHa: b.areaHa,
      shareOfEffectiveWetlandPct:
        effectiveWetlandHa > 0 ? round2((b.areaHa / effectiveWetlandHa) * 100) : 0,
      shareOfAoiPct: aoiHa > 0 ? round2((b.areaHa / aoiHa) * 100) : 0,
      rateTcPerHaYr: b.rateTcPerHaYr,
      rateLow: b.rateLow,
      rateHigh: b.rateHigh,
    };
  });

  const landTypePanels = areaBreakdown.map((b) => ({
    subtype: b.subtype,
    label: b.label,
    color: b.color,
    areaHa: b.areaHa,
    sharePct: b.shareOfEffectiveWetlandPct,
    visualNote: `Estimated ${b.areaHa.toFixed(2)} ha (${b.shareOfEffectiveWetlandPct}% of classified wetland area) at literature rate ${b.rateTcPerHaYr} t C/ha/yr (range ${b.rateLow}–${b.rateHigh}).`,
    legendSwatch: b.color,
  }));

  log?.analyze?.('Area breakdown by land subtype', {
    subtypes: areaBreakdown.map((b) => ({
      label: b.label,
      areaHa: b.areaHa,
      sharePct: b.shareOfEffectiveWetlandPct,
    })),
  });

  if (centroid) {
    log?.apiCall?.(
      'GET',
      'staticmap.openstreetmap.de (basemap thumbnail)',
      { lat: centroid.lat, lng: centroid.lng }
    );
  }
  log?.fetch?.('AOI imagery — basemap, satellite, classified land-cover (GEE if configured)', {
    hasCentroid: Boolean(centroid),
    hasBbox: Boolean(bbox),
  });
  const imagery = await fetchAoiImagery({
    geometry: region.geometry,
    centroid,
    bbox,
    regionName: region.name,
  });
  log?.observe?.('Imagery fetch complete', {
    hasClassifiedMap: Boolean(imagery.classifiedMapBase64 || imagery.classifiedMapUrl),
    hasSatellite: Boolean(imagery.satelliteThumbBase64 || imagery.satelliteThumbUrl),
    hasBasemap: Boolean(imagery.overviewMapUrl),
    notes: imagery.notes,
  });

  if (region.externalRefs?.address) {
    log?.fetch?.('Using stored place-search address for location identity', {
      address: region.externalRefs.address,
    });
  } else if (centroid) {
    log?.apiCall?.('GET', 'reverse-geocode (Nominatim or Google)', {
      lat: centroid.lat,
      lng: centroid.lng,
      purpose: 'approximate area name for report subtitle',
    });
  }
  log?.analyze?.('Resolve approximate area identity for report subtitle');
  const areaIdentity = await resolveAreaIdentity({
    name: region.name,
    lat: centroid?.lat,
    lng: centroid?.lng,
    areaHa: aoiHa,
    landType: region.landType,
    coverHint:
      rs?.landCoverDecision?.primaryLandType ||
      calculation.landType ||
      result.breakdown?.[0]?.label,
    addressHint: region.externalRefs?.address,
  });
  log?.observe?.('Area identity resolved', {
    shortLabel: areaIdentity.shortLabel,
    source: areaIdentity.source,
    confidence: areaIdentity.confidence,
    subtitle: areaIdentity.subtitle,
  });

  log?.analyze?.('Rebuild computation steps trail for client audit package');
  const computation = buildComputationSteps({
    result,
    aoiHa,
    geomArea,
    wetlandFraction,
    effectiveWetlandHa,
    areaBreakdown,
  });

  log?.analyze?.('Build chart specs (pie, bars, cumulative projection)', {
    projectionYears: result.projectionYears,
    subtypeCount: result.breakdown.length,
  });

  const carbonBarMax =
    Math.max(
      ...result.breakdown.map((b) =>
        Math.max(
          b.annualSequestrationTco2e,
          (b.annualSequestrationTcHigh ?? 0) * C_TO_CO2E
        )
      ),
      result.annualSequestrationTco2eHigh,
      1
    ) * 1.1;

  const cumMax =
    Math.max(
      result.annualSequestrationTco2eHigh * result.projectionYears,
      result.annualSequestrationTco2e * result.projectionYears,
      1
    ) * 1.05;

  const charts: ReportPackage['charts'] = {
    areaPie: {
      type: 'pie',
      title: 'Wetland area by subtype',
      unit: 'ha',
      slices: areaBreakdown.map((b) => ({
        label: b.label,
        value: b.areaHa,
        color: b.color,
      })),
    },
    carbonBars: {
      type: 'bar',
      title: 'Annual sequestration by subtype',
      unit: 't CO₂e/yr',
      xAxis: { label: 'Land subtype' },
      yAxis: {
        label: 'Annual sequestration',
        unit: 't CO₂e/yr',
        min: 0,
        max: carbonBarMax,
      },
      bars: result.breakdown.map((b, i) => ({
        label: b.label,
        value: b.annualSequestrationTco2e,
        color: colorFor(b.subtype, i),
        low: b.annualSequestrationTcLow * C_TO_CO2E,
        high: b.annualSequestrationTcHigh * C_TO_CO2E,
      })),
    },
    uncertaintyRange: {
      type: 'range',
      title: 'Site total annual sequestration uncertainty',
      unit: 't CO₂e/yr',
      xAxis: { label: 'Site total' },
      yAxis: {
        label: 'Annual sequestration',
        unit: 't CO₂e/yr',
        min: 0,
        max:
          Math.max(
            result.annualSequestrationTco2eHigh,
            result.annualSequestrationTco2e,
            1
          ) * 1.15,
      },
      bars: [
        {
          label: 'Total',
          value: result.annualSequestrationTco2e,
          color: '#059669',
          low: result.annualSequestrationTco2eLow,
          high: result.annualSequestrationTco2eHigh,
        },
      ],
    },
    cumulativeProjection: {
      type: 'line',
      title: `Cumulative CO₂e projection (${result.projectionYears} years, linear)`,
      unit: 't CO₂e',
      xAxis: {
        label: 'Year',
        unit: 'yr',
        min: 0,
        max: result.projectionYears,
      },
      yAxis: {
        label: 'Cumulative sequestration',
        unit: 't CO₂e',
        min: 0,
        max: cumMax,
      },
      series: Array.from({ length: result.projectionYears + 1 }, (_, yr) => ({
        x: yr,
        y: result.annualSequestrationTco2e * yr,
        yLow: result.annualSequestrationTco2eLow * yr,
        yHigh: result.annualSequestrationTco2eHigh * yr,
      })),
    },
  };

  return {
    generatedAt: new Date().toISOString(),
    documentControl: {
      reportType: 'Nature-based carbon screening report',
      screeningLevel: true,
      intendedUse:
        'Prioritization, feasibility screening, internal planning, and discussion with technical advisors.',
      notFor: [
        'Issuance of carbon credits without field validation',
        'Regulatory compliance filing as a sole evidence package',
        'Financial investment decisions without independent due diligence',
      ],
    },
    organization: {
      name: org.name,
      licenseTier: org.licenseTier,
    },
    site: {
      name: region.name,
      description: region.description,
      landType: region.landType,
      source: region.source,
      locationLabel: areaIdentity.shortLabel,
      locationSubtitle: areaIdentity.subtitle,
      locationConfidence: areaIdentity.confidence,
      locationSource: areaIdentity.source,
      areaHaDeclared: region.areaHa ?? aoiHa,
      areaHaFromGeometry: round4(geomArea),
      centroid,
      bbox,
      vertices: verts,
      geoJson: region.geometry,
      externalRefs: region.externalRefs,
      tags: region.tags ?? [],
    },
    imagery: {
      overviewMapUrl: imagery.overviewMapUrl,
      satelliteThumbUrl: imagery.satelliteThumbUrl,
      satelliteThumbBase64: imagery.satelliteThumbBase64,
      classifiedMapBase64: imagery.classifiedMapBase64,
      classifiedMapUrl: imagery.classifiedMapUrl,
      landCoverLegend: imagery.landCoverLegend,
      landTypePanels,
      notes: imagery.notes,
    },
    remoteSensing: rs
      ? {
          mode: rs.mode || 'unknown',
          wetlandFraction: rs.wetlandFraction,
          features: rs.features,
          notes: rs.notes,
        }
      : undefined,
    areaBreakdown,
    carbon: {
      conversionFactorCtoCo2e: C_TO_CO2E,
      annualSequestrationTc: result.annualSequestrationTc,
      annualSequestrationTcLow: result.annualSequestrationTcLow,
      annualSequestrationTcHigh: result.annualSequestrationTcHigh,
      annualSequestrationTco2e: result.annualSequestrationTco2e,
      annualSequestrationTco2eLow: result.annualSequestrationTco2eLow,
      annualSequestrationTco2eHigh: result.annualSequestrationTco2eHigh,
      projectionYears: result.projectionYears,
      projectedTotalTc: result.projectedTotalTc,
      projectedTotalTco2e: result.projectedTotalTco2e,
      uncertaintyFraction: result.uncertaintyFraction,
      method: result.method,
      bySubtype: result.breakdown.map((b, i) => ({
        label: b.label,
        color: colorFor(b.subtype, i),
        annualTc: b.annualSequestrationTc,
        annualTcLow: b.annualSequestrationTcLow,
        annualTcHigh: b.annualSequestrationTcHigh,
        annualTco2e: b.annualSequestrationTco2e,
        notes: b.notes,
      })),
    },
    computation,
    charts,
    sections: {
      sectionATitle:
        result.sectionALabel ||
        'Section A — Current land-cover carbon sequestration',
      sectionBTitle:
        result.sectionBLabel ||
        'Section B — Reforestation potential on convertible covers',
      reforestationPotential: result.reforestationPotential,
    },
    caveats: result.caveats,
    clientChecklist: [
      'Confirm AOI boundary against land title / project GIS layers',
      'Review wetland subtype mix vs local ecology knowledge',
      'Compare rates to regional literature or IPCC defaults',
      'Plan field cores / bulk density for credit-grade accounting',
      'Assess CH₄ / net GHG, permanence, leakage, and additionality',
      'Document MRV plan if pursuing standards (e.g. Verra, Gold Standard)',
    ],
  };
}

function buildComputationSteps(input: {
  result: ICalculationResult;
  aoiHa: number;
  geomArea: number;
  wetlandFraction: number;
  effectiveWetlandHa: number;
  areaBreakdown: ReportPackage['areaBreakdown'];
}): ReportPackage['computation'] {
  const {
    result,
    aoiHa,
    geomArea,
    wetlandFraction,
    effectiveWetlandHa,
    areaBreakdown,
  } = input;

  const steps: ReportPackage['computation']['steps'] = [
    {
      step: 1,
      title: 'Delineate AOI and compute geometric area',
      formula: 'A_aoi = spherical_polygon_area(GeoJSON)',
      inputs: {
        geometryType: 'Polygon/MultiPolygon',
        areaHa_geometry: round4(geomArea),
        areaHa_stored: round4(aoiHa),
      },
      result: `AOI area used = ${round4(aoiHa)} ha`,
      notes: 'Area from WGS84 spherical excess approximation.',
    },
    {
      step: 2,
      title: 'Estimate wetland fraction from remote sensing',
      formula: 'f_wet ≈ flooded_vegetation + 0.55·water + 0.15·grass + 0.1·scrub (± spectral boosts)',
      inputs: {
        wetlandFraction: wetlandFraction,
        source: result.remoteSensingSummary
          ? 'Google Earth Engine Dynamic World + Sentinel-2'
          : 'default (no RS summary)',
      },
      result: `f_wet = ${round4(wetlandFraction)}`,
      notes: 'Screening proxy, not a certified wetland delineation.',
    },
    {
      step: 3,
      title: 'Effective wetland area',
      formula: 'A_wet = A_aoi × f_wet',
      inputs: {
        A_aoi_ha: round4(aoiHa),
        f_wet: round4(wetlandFraction),
      },
      result: `A_wet ≈ ${round4(effectiveWetlandHa)} ha (sum of subtype areas)`,
    },
    {
      step: 4,
      title: 'Allocate area to wetland subtypes',
      formula: 'A_i = A_wet × w_i   (w_i from RS-informed mix, Σ w_i = 1)',
      inputs: Object.fromEntries(
        areaBreakdown.map((b) => [
          b.subtype,
          `${b.areaHa.toFixed(4)} ha (${b.shareOfEffectiveWetlandPct}%)`,
        ])
      ),
      result: `${areaBreakdown.length} subtypes allocated`,
    },
    {
      step: 5,
      title: 'Apply literature sequestration rates',
      formula: 'C_i = A_i × r_i    (r_i in t C · ha⁻¹ · yr⁻¹)',
      inputs: Object.fromEntries(
        areaBreakdown.map((b) => [
          b.label,
          `r=${b.rateTcPerHaYr} (range ${b.rateLow}–${b.rateHigh})`,
        ])
      ),
      result: 'Per-subtype annual soil C burial',
      notes: 'Rates synthesized from peer-reviewed blue carbon / wetland literature (e.g. Alongi, IPCC Wetlands Supplement syntheses).',
    },
    {
      step: 6,
      title: 'Aggregate annual carbon',
      formula: 'C_tot = Σ C_i',
      inputs: {
        annual_tC: result.annualSequestrationTc,
        low_tC: result.annualSequestrationTcLow,
        high_tC: result.annualSequestrationTcHigh,
      },
      result: `${result.annualSequestrationTc.toFixed(4)} t C/yr (range ${result.annualSequestrationTcLow.toFixed(4)}–${result.annualSequestrationTcHigh.toFixed(4)})`,
    },
    {
      step: 7,
      title: 'Convert to CO₂-equivalent mass',
      formula: 'CO2e = C × 44/12 ≈ C × 3.67',
      inputs: {
        factor: C_TO_CO2E,
        annual_tC: result.annualSequestrationTc,
      },
      result: `${result.annualSequestrationTco2e.toFixed(4)} t CO₂e/yr (range ${result.annualSequestrationTco2eLow.toFixed(4)}–${result.annualSequestrationTco2eHigh.toFixed(4)})`,
      notes: 'Mass conversion only — not a full GWP / CH₄ net balance.',
    },
    {
      step: 8,
      title: 'Linear multi-year screening projection',
      formula: 'Cumul_CO2e(Y) = CO2e_annual × Y',
      inputs: {
        years: result.projectionYears,
        annual_tCO2e: result.annualSequestrationTco2e,
      },
      result: `${result.projectedTotalTco2e.toFixed(4)} t CO₂e over ${result.projectionYears} years`,
      notes: 'Linear projection ignores saturation, disturbance, sea-level rise, and management change.',
    },
  ];

  return {
    overview:
      'Screening workflow: AOI geometry → live remote-sensing wetland fraction & subtype mix → literature rates → aggregate C → CO₂e → multi-year linear projection with uncertainty bounds from rate ranges.',
    steps,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Full markdown narrative body from package (deterministic; AI can enhance separately). */
export function packageToMarkdown(pkg: ReportPackage): string {
  const site = pkg.site;
  const carb = pkg.carbon;
  const vertTable = site.vertices
    .map((v) => `| ${v.order} | ${v.lat.toFixed(6)} | ${v.lng.toFixed(6)} |`)
    .join('\n');
  const areaTable = pkg.areaBreakdown
    .map(
      (b) =>
        `| ${b.label} | ${b.areaHa.toFixed(3)} | ${b.shareOfEffectiveWetlandPct.toFixed(1)}% | ${b.rateTcPerHaYr} | ${b.rateLow}–${b.rateHigh} |`
    )
    .join('\n');
  const carbonTable = carb.bySubtype
    .map(
      (b) =>
        `| ${b.label} | ${b.annualTc.toFixed(3)} | ${b.annualTcLow.toFixed(3)}–${b.annualTcHigh.toFixed(3)} | ${b.annualTco2e.toFixed(3)} |`
    )
    .join('\n');
  const steps = pkg.computation.steps
    .map(
      (s) =>
        `### Step ${s.step}: ${s.title}\n\n**Formula:** \`${s.formula}\`\n\n**Result:** ${s.result}\n\n${s.notes ? `*${s.notes}*\n` : ''}`
    )
    .join('\n');

  const centroidStr = site.centroid
    ? `${site.centroid.lat.toFixed(6)}°N, ${site.centroid.lng.toFixed(6)}°E`
    : 'n/a';
  const bboxStr = site.bbox
    ? `W ${site.bbox.west.toFixed(6)}, S ${site.bbox.south.toFixed(6)}, E ${site.bbox.east.toFixed(6)}, N ${site.bbox.north.toFixed(6)}`
    : 'n/a';

  return `# ${pkg.documentControl.reportType}

## Document control

- **Organization:** ${pkg.organization.name}
- **Generated:** ${pkg.generatedAt}
- **Level:** Screening (not credit-issuance grade)
- **Intended use:** ${pkg.documentControl.intendedUse}
- **Not for:** ${pkg.documentControl.notFor.join('; ')}

## 1. Site identity & coordinates

| Field | Value |
|-------|-------|
| Site name | ${site.name} |
| Land type | ${site.landType} |
| AOI source | ${site.source} |
| Declared area | ${site.areaHaDeclared.toFixed(4)} ha |
| Geometry area | ${site.areaHaFromGeometry.toFixed(4)} ha |
| Centroid | ${centroidStr} |
| Bounding box | ${bboxStr} |

### Vertex list (lat/lng, WGS84)

| # | Latitude | Longitude |
|---|----------|-----------|
${vertTable || '| — | — | — |'}

\`\`\`geojson
${JSON.stringify(site.geoJson, null, 2)}
\`\`\`

## 2. Site imagery & classified land-cover map

${pkg.imagery.overviewMapUrl ? `**Basemap (centroid):** ${pkg.imagery.overviewMapUrl}\n` : ''}
${pkg.imagery.satelliteThumbUrl ? `**Satellite thumbnail:** ${pkg.imagery.satelliteThumbUrl}\n` : ''}
${pkg.imagery.classifiedMapUrl ? `**Classified land-cover map:** ${pkg.imagery.classifiedMapUrl}\n` : ''}
${pkg.imagery.notes.map((n) => `- ${n}`).join('\n')}

### Land-cover legend (map colors)

| Color | Dynamic World class | Carbon pathway |
|-------|---------------------|----------------|
${(pkg.imagery.landCoverLegend || [])
  .map((l) => `| ${l.color} | ${l.label} | ${l.carbonClass} |`)
  .join('\n')}

### Carbon allocation panels (rates applied)

${pkg.imagery.landTypePanels
  .map(
    (p) =>
      `- **${p.label}** (${p.color}): ${p.areaHa.toFixed(3)} ha · ${p.sharePct}% — ${p.visualNote}`
  )
  .join('\n')}

## 3. Area breakdown

| Subtype | Area (ha) | Share of wetland | Rate (t C/ha/yr) | Rate range |
|---------|-----------|------------------|------------------|------------|
${areaTable}

## 4. Section A — Current land-cover carbon

${pkg.sections.sectionATitle}

| Metric | Value |
|--------|-------|
| Annual (t C/yr) | **${carb.annualSequestrationTc.toFixed(3)}** (${carb.annualSequestrationTcLow.toFixed(3)}–${carb.annualSequestrationTcHigh.toFixed(3)}) |
| Annual (t CO₂e/yr) | **${carb.annualSequestrationTco2e.toFixed(3)}** (${carb.annualSequestrationTco2eLow.toFixed(3)}–${carb.annualSequestrationTco2eHigh.toFixed(3)}) |
| Projection years | ${carb.projectionYears} |
| Projected total (t CO₂e) | **${carb.projectedTotalTco2e.toFixed(3)}** |
| C→CO₂e factor | ${carb.conversionFactorCtoCo2e} |
| Method | ${carb.method} |

### By subtype (t C/yr and t CO₂e/yr)

| Subtype | t C/yr | Range t C/yr | t CO₂e/yr |
|---------|--------|--------------|-----------|
${carbonTable}

## 4b. Section B — Reforestation / conversion potential

${pkg.sections.sectionBTitle}

${formatReforestationMarkdown(pkg.sections.reforestationPotential)}

## 5. Detailed computation

${pkg.computation.overview}

${steps}

## 6. Remote sensing provenance

${
  pkg.remoteSensing
    ? `- Mode: **${pkg.remoteSensing.mode}**
- Wetland fraction: ${pkg.remoteSensing.wetlandFraction ?? 'n/a'}
- Features: \`${JSON.stringify(pkg.remoteSensing.features ?? {})}\`
${(pkg.remoteSensing.notes || []).map((n) => `- ${n}`).join('\n')}`
    : '_No remote-sensing summary attached to this calculation._'
}

## 7. Caveats & client checklist

### Caveats
${pkg.caveats.map((c) => `- ${c}`).join('\n')}

### Recommended next steps
${pkg.clientChecklist.map((c) => `- [ ] ${c}`).join('\n')}
`;
}

function formatReforestationMarkdown(rp: Record<string, unknown> | undefined): string {
  if (!rp) {
    return '_No reforestation potential computed for this calculation._';
  }
  const plantableHa = Number(rp.plantableHa ?? 0);
  const plantableFraction = Number(rp.plantableFraction ?? 0);
  const nonPlantableHa = Number(rp.nonPlantableHa ?? 0);
  const classes = (rp.convertibleClasses || []) as Array<{
    label: string;
    areaHa: number;
    plantableHa: number;
    convertibleShare: number;
    notes: string;
  }>;
  const scenario = rp.conversionScenario as
    | {
        description: string;
        speciesName: string;
        plantedHa: number;
        trees: number;
        maxTrees: number;
        coveragePct: number;
        annualSequestrationTco2e: number;
        annualLowTco2e: number;
        annualHighTco2e: number;
        cumulativeTco2e: number;
        horizonYears: number;
      }
    | null
    | undefined;
  const classRows = classes
    .map(
      (c) =>
        `| ${c.label} | ${c.areaHa.toFixed(2)} | ${(c.convertibleShare * 100).toFixed(0)}% | ${c.plantableHa.toFixed(2)} | ${c.notes} |`
    )
    .join('\n');

  return `
**Plantable area:** ${plantableHa.toFixed(2)} ha (${(plantableFraction * 100).toFixed(1)}% of AOI)  
**Non-plantable:** ${nonPlantableHa.toFixed(2)} ha  

### Convertible cover classes

| Cover | Area (ha) | Convertible share | Plantable ha | Notes |
|-------|-----------|-------------------|--------------|-------|
${classRows || '| — | — | — | — | — |'}

${
  scenario
    ? `### Default conversion scenario
- ${scenario.description}
- Species: **${scenario.speciesName}**
- Trees: **${scenario.trees.toLocaleString()}** (max capacity ${scenario.maxTrees.toLocaleString()})
- Additional annual sequestration: **${scenario.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr** (range ${scenario.annualLowTco2e.toFixed(2)}–${scenario.annualHighTco2e.toFixed(2)})
- ${scenario.horizonYears}-yr cumulative (linear): **${scenario.cumulativeTco2e.toFixed(0)} t CO₂e**

*Section B is additive potential only if land use is changed; it is not included in Section A totals.*`
    : '_No default conversion scenario (insufficient plantable area)._'
}
`;
}
