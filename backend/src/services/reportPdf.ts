import PDFDocument from 'pdfkit';
import type { ReportPackage, ChartSpec } from './reportPackage';

/**
 * Multi-page client-grade PDF:
 * cover, site/coords, imagery, area breakdown + pie, carbon + bars,
 * computation steps, caveats.
 */
export function buildReportPdf(
  pkg: ReportPackage,
  title: string,
  summary: string,
  aiInsights?: string
): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    margin: 48,
    size: 'A4',
    info: {
      Title: title,
      Author: pkg.organization.name,
      Subject: 'Carbon sequestration screening report',
      Creator: 'Carbon Capture Estimator',
    },
  });

  const pageWidth = doc.page.width;
  const margin = 48;
  const contentW = pageWidth - margin * 2;

  // —— Cover ——
  doc.rect(0, 0, pageWidth, 120).fill('#064e3b');
  doc.fillColor('#ffffff').fontSize(20).text(title, margin, 36, { width: contentW });
  doc.fontSize(11).fillColor('#a7f3d0').text(pkg.documentControl.reportType, margin, 78, {
    width: contentW,
  });
  // Explicit cursor below header band (avoids overlap with green bar)
  doc.y = 140;
  doc.fillColor('#334155').fontSize(10);
  doc.text(`Organization: ${pkg.organization.name}`, margin, doc.y, { width: contentW });
  doc.text(`Generated: ${new Date(pkg.generatedAt).toUTCString()}`, { width: contentW });
  doc.text(`Site: ${pkg.site.name}`, { width: contentW });
  doc.moveDown(1);
  doc.fontSize(11).fillColor('#0f172a').text('Executive summary', { underline: true });
  doc.moveDown(0.35);
  doc.fontSize(10).fillColor('#334155').text(summary, { width: contentW, align: 'left' });
  doc.moveDown(0.8);
  box(
    doc,
    margin,
    doc.y,
    contentW,
    72,
    'SCREENING-LEVEL DOCUMENT',
    'This report is for prioritization and planning only. It is not a carbon credit issuance package and must not be used alone for regulatory or investment decisions without field validation and independent due diligence.'
  );

  // —— Site & coordinates ——
  doc.addPage();
  sectionTitle(doc, '1. Site identity & coordinates');
  keyValueTable(doc, [
    ['Site name', pkg.site.name],
    ['Land type (detected)', pkg.site.landType],
    ['AOI source', pkg.site.source],
    ['Declared area (ha)', pkg.site.areaHaDeclared.toFixed(4)],
    ['Geometry area (ha)', pkg.site.areaHaFromGeometry.toFixed(4)],
    [
      'Centroid (lat, lng)',
      pkg.site.centroid
        ? `${pkg.site.centroid.lat.toFixed(6)}, ${pkg.site.centroid.lng.toFixed(6)}`
        : 'n/a',
    ],
    [
      'BBox W/S/E/N',
      pkg.site.bbox
        ? `${pkg.site.bbox.west.toFixed(5)} / ${pkg.site.bbox.south.toFixed(5)} / ${pkg.site.bbox.east.toFixed(5)} / ${pkg.site.bbox.north.toFixed(5)}`
        : 'n/a',
    ],
  ]);

  doc.moveDown(0.6);
  ensureSpace(doc, 40);
  doc.fontSize(11).fillColor('#0f172a').text('Vertex list (WGS84)', { underline: true });
  doc.moveDown(0.3);
  drawVertexTable(doc, pkg.site.vertices);

  doc.moveDown(0.8);
  ensureSpace(doc, 220);
  doc.fontSize(11).fillColor('#0f172a').text('AOI sketch (relative coordinates)', {
    underline: true,
  });
  doc.moveDown(0.3);
  drawAoiMap(doc, pkg, margin, doc.y, contentW, 180);

  // —— Classified land-cover map (own page to avoid overlap) ——
  doc.addPage();
  sectionTitle(doc, '2. Classified land-cover map');
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(
      'Pixel colors show Dynamic World land-cover classes (mode 2023–2025) inside the AOI. Use the legend below to read which parts are trees, flooded vegetation (wetland), crops, built area, etc.',
      { width: contentW }
    );
  doc.moveDown(0.6);

  if (pkg.imagery.classifiedMapBase64) {
    placePng(doc, pkg.imagery.classifiedMapBase64, contentW, 300, margin);
  } else {
    doc.fillColor('#64748b').fontSize(9).text('Classified map not available for this run.');
    doc.moveDown(0.5);
  }

  doc.moveDown(0.4);
  ensureSpace(doc, 160);
  doc.fontSize(11).fillColor('#0f172a').text('Legend', { underline: true });
  doc.moveDown(0.35);
  drawLandCoverLegend(doc, pkg.imagery.landCoverLegend || [], margin, contentW);

  doc.moveDown(0.5);
  doc.fillColor('#64748b').fontSize(8);
  (pkg.imagery.notes || []).forEach((n) => {
    ensureSpace(doc, 16);
    doc.text(`• ${n}`, { width: contentW });
  });

  // —— True-color + allocation panels ——
  doc.addPage();
  sectionTitle(doc, '3. Satellite true-color & carbon allocation panels');
  if (pkg.imagery.satelliteThumbBase64) {
    doc.fontSize(10).fillColor('#0f172a').text('Sentinel-2 true-color (GEE)', { underline: true });
    doc.moveDown(0.3);
    placePng(doc, pkg.imagery.satelliteThumbBase64, contentW, 260, margin);
  } else {
    doc.fillColor('#64748b').fontSize(9).text('No satellite thumbnail embedded.');
    doc.moveDown(0.5);
  }

  doc.moveDown(0.5);
  ensureSpace(doc, 40);
  doc
    .fontSize(11)
    .fillColor('#0f172a')
    .text('Carbon allocation by class / subtype', { underline: true });
  doc.moveDown(0.4);
  for (const panel of pkg.imagery.landTypePanels) {
    ensureSpace(doc, 52);
    const y = doc.y;
    doc.rect(margin, y, 12, 12).fill(panel.color);
    doc
      .fillColor('#0f172a')
      .fontSize(10)
      .text(
        `${panel.label} — ${panel.areaHa.toFixed(2)} ha (${panel.sharePct}%)`,
        margin + 18,
        y,
        { width: contentW - 18 }
      );
    const afterTitle = doc.y;
    doc
      .fillColor('#64748b')
      .fontSize(8)
      .text(panel.visualNote, margin + 18, afterTitle + 2, { width: contentW - 18 });
    doc.y = Math.max(doc.y, y + 12) + 10;
  }

  // —— Area + pie ——
  doc.addPage();
  sectionTitle(doc, '4. Area breakdown');
  drawAreaTable(doc, pkg);
  doc.moveDown(0.8);
  ensureSpace(doc, 360);
  drawPieChart(doc, pkg.charts.areaPie, margin, doc.y, Math.min(contentW, 280));

  // —— Carbon Section A ——
  doc.addPage();
  sectionTitle(
    doc,
    '5. Section A — Current land-cover carbon'
  );
  doc
    .fontSize(9)
    .fillColor('#64748b')
    .text(
      pkg.sections?.sectionATitle ||
        'Status-quo sequestration from identified land covers (not reforestation).',
      { width: contentW }
    );
  doc.moveDown(0.4);
  keyValueTable(doc, [
    [
      'Annual t C/yr',
      `${pkg.carbon.annualSequestrationTc.toFixed(3)} (${pkg.carbon.annualSequestrationTcLow.toFixed(3)}–${pkg.carbon.annualSequestrationTcHigh.toFixed(3)})`,
    ],
    [
      'Annual t CO₂e/yr',
      `${pkg.carbon.annualSequestrationTco2e.toFixed(3)} (${pkg.carbon.annualSequestrationTco2eLow.toFixed(3)}–${pkg.carbon.annualSequestrationTco2eHigh.toFixed(3)})`,
    ],
    ['Projection years', String(pkg.carbon.projectionYears)],
    ['Projected total t CO₂e', pkg.carbon.projectedTotalTco2e.toFixed(3)],
    ['C → CO₂e factor', String(pkg.carbon.conversionFactorCtoCo2e)],
    ['Method', pkg.carbon.method],
  ]);
  doc.moveDown(0.8);
  ensureSpace(doc, 200);
  drawBarChart(doc, pkg.charts.carbonBars, margin, doc.y, contentW, 160);
  doc.moveDown(0.5);
  ensureSpace(doc, 140);
  drawBarChart(doc, pkg.charts.uncertaintyRange, margin, doc.y, contentW, 90);
  doc.moveDown(0.5);
  ensureSpace(doc, 180);
  drawLineChart(doc, pkg.charts.cumulativeProjection, margin, doc.y, contentW, 140);

  // —— Section B reforestation ——
  doc.addPage();
  sectionTitle(doc, '5b. Section B — Reforestation potential');
  doc
    .fontSize(9)
    .fillColor('#64748b')
    .text(
      pkg.sections?.sectionBTitle ||
        'Additional carbon if convertible covers are planted to forest. Separate from Section A.',
      { width: contentW }
    );
  doc.moveDown(0.5);
  drawReforestationSection(doc, pkg.sections?.reforestationPotential, margin, contentW);

  // —— Computation ——
  doc.addPage();
  sectionTitle(doc, '6. Detailed computation');
  doc.fontSize(10).fillColor('#334155').text(pkg.computation.overview, { width: contentW });
  doc.moveDown(0.6);
  for (const step of pkg.computation.steps) {
    ensureSpace(doc, 90);
    doc.fontSize(11).fillColor('#064e3b').text(`Step ${step.step}: ${step.title}`, {
      width: contentW,
    });
    doc.fontSize(9).fillColor('#0f172a').text(`Formula: ${step.formula}`, { width: contentW });
    doc.fontSize(9).fillColor('#334155').text(`Result: ${step.result}`, { width: contentW });
    if (step.notes) {
      doc.fontSize(8).fillColor('#64748b').text(step.notes, { width: contentW });
    }
    doc.moveDown(0.7);
  }

  if (pkg.remoteSensing) {
    doc.moveDown(0.4);
    ensureSpace(doc, 80);
    sectionTitle(doc, '7. Remote sensing provenance');
    doc.fontSize(9).fillColor('#334155');
    doc.text(`Mode: ${pkg.remoteSensing.mode}`, { width: contentW });
    doc.text(`Wetland fraction: ${pkg.remoteSensing.wetlandFraction ?? 'n/a'}`, {
      width: contentW,
    });
    const feat = JSON.stringify(pkg.remoteSensing.features ?? {});
    doc.text(`Features: ${feat.slice(0, 500)}${feat.length > 500 ? '…' : ''}`, {
      width: contentW,
    });
    (pkg.remoteSensing.notes || []).forEach((n) => {
      ensureSpace(doc, 14);
      doc.text(`• ${n}`, { width: contentW });
    });
  }

  // —— Caveats ——
  doc.addPage();
  sectionTitle(doc, '8. Caveats & client checklist');
  doc.fontSize(10).fillColor('#0f172a').text('Caveats', { underline: true });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor('#334155');
  pkg.caveats.forEach((c) => {
    ensureSpace(doc, 28);
    doc.text(`• ${c}`, { width: contentW });
  });
  doc.moveDown(0.6);
  doc.fontSize(10).fillColor('#0f172a').text('Recommended client actions', { underline: true });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor('#334155');
  pkg.clientChecklist.forEach((c) => {
    ensureSpace(doc, 24);
    doc.text(`☐  ${c}`, { width: contentW });
  });

  if (aiInsights) {
    doc.moveDown(0.6);
    ensureSpace(doc, 60);
    doc.fontSize(10).fillColor('#0f172a').text('AI narrative insights', { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#334155').text(aiInsights, { width: contentW });
  }

  ensureSpace(doc, 30);
  doc.moveDown(1);
  doc.fontSize(8).fillColor('#94a3b8').text(
    '— End of report — Generated by Carbon Capture Estimator',
    { width: contentW, align: 'center' }
  );

  return doc;
}

function sectionTitle(doc: PDFKit.PDFDocument, t: string) {
  ensureSpace(doc, 28);
  doc.fontSize(14).fillColor('#064e3b').text(t, { width: doc.page.width - 96 });
  doc.moveDown(0.5);
}

function drawReforestationSection(
  doc: PDFKit.PDFDocument,
  rp: Record<string, unknown> | undefined,
  margin: number,
  contentW: number
): void {
  if (!rp) {
    doc.fontSize(9).fillColor('#64748b').text('No reforestation potential on this calculation.');
    return;
  }
  keyValueTable(doc, [
    ['Plantable area (ha)', String(Number(rp.plantableHa ?? 0).toFixed(2))],
    [
      'Plantable fraction',
      `${(Number(rp.plantableFraction ?? 0) * 100).toFixed(1)}%`,
    ],
    ['Non-plantable (ha)', String(Number(rp.nonPlantableHa ?? 0).toFixed(2))],
  ]);
  doc.moveDown(0.4);
  const classes = (rp.convertibleClasses || []) as Array<{
    label: string;
    areaHa: number;
    plantableHa: number;
    convertibleShare: number;
  }>;
  doc.fontSize(10).fillColor('#0f172a').text('Convertible covers', { underline: true });
  doc.moveDown(0.3);
  doc.fontSize(8).fillColor('#64748b');
  const y0 = doc.y;
  doc.text('Cover', margin, y0);
  doc.text('Area ha', margin + 140, y0);
  doc.text('Conv %', margin + 200, y0);
  doc.text('Plantable ha', margin + 260, y0);
  doc.y = y0 + 12;
  doc.fillColor('#0f172a');
  for (const c of classes) {
    ensureSpace(doc, 14);
    const y = doc.y;
    doc.text(c.label, margin, y, { width: 130 });
    doc.text(c.areaHa.toFixed(2), margin + 140, y);
    doc.text(`${(c.convertibleShare * 100).toFixed(0)}%`, margin + 200, y);
    doc.text(c.plantableHa.toFixed(2), margin + 260, y);
    doc.y = y + 12;
  }
  const scenario = rp.conversionScenario as
    | {
        description: string;
        speciesName: string;
        trees: number;
        maxTrees: number;
        plantedHa: number;
        annualSequestrationTco2e: number;
        annualLowTco2e: number;
        annualHighTco2e: number;
        cumulativeTco2e: number;
        horizonYears: number;
      }
    | null
    | undefined;
  doc.moveDown(0.5);
  if (scenario) {
    ensureSpace(doc, 80);
    doc.fontSize(10).fillColor('#0f172a').text('Default conversion scenario', {
      underline: true,
    });
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#334155');
    doc.text(scenario.description, { width: contentW });
    doc.text(
      `Species: ${scenario.speciesName} · Trees: ${scenario.trees.toLocaleString()} (max ${scenario.maxTrees.toLocaleString()}) · Planted ${scenario.plantedHa.toFixed(2)} ha`
    );
    doc.text(
      `Additional annual: ${scenario.annualSequestrationTco2e.toFixed(2)} t CO₂e/yr (${scenario.annualLowTco2e.toFixed(1)}–${scenario.annualHighTco2e.toFixed(1)})`
    );
    doc.text(
      `${scenario.horizonYears}-yr cumulative (linear): ${scenario.cumulativeTco2e.toFixed(0)} t CO₂e`
    );
    doc
      .fontSize(8)
      .fillColor('#64748b')
      .text(
        'Section B is not added into Section A totals — it is optional conversion upside only.',
        { width: contentW }
      );
  }
}

function ensureSpace(doc: PDFKit.PDFDocument, h: number) {
  const bottom = doc.page.height - 56;
  if (doc.y + h > bottom) doc.addPage();
}

/** Place PNG and always advance doc.y below the image (fixes text/image overlap). */
function placePng(
  doc: PDFKit.PDFDocument,
  dataUrlOrBase64: string,
  maxW: number,
  maxH: number,
  x: number
): void {
  ensureSpace(doc, maxH + 24);
  const y = doc.y;
  try {
    const b64 = dataUrlOrBase64.replace(/^data:image\/\w+;base64,/, '');
    const img = Buffer.from(b64, 'base64');
    doc.image(img, x, y, { fit: [maxW, maxH], align: 'center' });
  } catch {
    doc.fillColor('#64748b').fontSize(9).text('Image could not be embedded.', x, y);
    doc.y = y + 16;
    return;
  }
  // Explicit cursor past image box — do not rely on PDFKit auto-advance alone
  doc.y = y + maxH + 14;
}

function drawLandCoverLegend(
  doc: PDFKit.PDFDocument,
  legend: Array<{ label: string; color: string; carbonClass: string }>,
  margin: number,
  contentW: number
): void {
  const colW = contentW / 2;
  let col = 0;
  let rowY = doc.y;
  const rowH = 16;
  for (const item of legend) {
    ensureSpace(doc, rowH + 4);
    if (col === 0) rowY = doc.y;
    const x = margin + col * colW;
    doc.rect(x, rowY, 10, 10).fill(item.color);
    doc
      .fillColor('#0f172a')
      .fontSize(8)
      .text(`${item.label} → ${item.carbonClass}`, x + 14, rowY, {
        width: colW - 18,
      });
    col = 1 - col;
    if (col === 0) {
      doc.y = rowY + rowH;
    }
  }
  if (col === 1) doc.y = rowY + rowH;
  doc.moveDown(0.3);
}

function box(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  body: string
) {
  doc.rect(x, y, w, h).fillAndStroke('#fef3c7', '#f59e0b');
  doc.fillColor('#92400e').fontSize(9).text(title, x + 8, y + 8, { width: w - 16 });
  doc.fillColor('#78350f').fontSize(8).text(body, x + 8, y + 24, { width: w - 16 });
  doc.y = y + h + 8;
  doc.fillColor('#000000');
}

function keyValueTable(doc: PDFKit.PDFDocument, rows: Array<[string, string]>) {
  const margin = 48;
  const w = doc.page.width - margin * 2;
  doc.fontSize(9);
  for (const [k, v] of rows) {
    ensureSpace(doc, 18);
    const y = doc.y;
    doc.fillColor('#64748b').text(k, margin, y, { width: w * 0.35 });
    doc.fillColor('#0f172a').text(v, margin + w * 0.35, y, { width: w * 0.65 });
    doc.y = y + 16;
  }
}

function drawVertexTable(
  doc: PDFKit.PDFDocument,
  vertices: Array<{ order: number; lat: number; lng: number }>
) {
  const margin = 48;
  const cols = [40, 120, 120];
  doc.fontSize(8).fillColor('#64748b');
  doc.text('#', margin, doc.y, { continued: false });
  const headerY = doc.y - 10;
  doc.text('Latitude', margin + cols[0], headerY);
  doc.text('Longitude', margin + cols[0] + cols[1], headerY);
  doc.moveDown(0.3);
  doc.fillColor('#0f172a');
  const max = Math.min(vertices.length, 40);
  for (let i = 0; i < max; i++) {
    const v = vertices[i];
    ensureSpace(doc, 12);
    const y = doc.y;
    doc.text(String(v.order), margin, y, { width: cols[0] });
    doc.text(v.lat.toFixed(6), margin + cols[0], y, { width: cols[1] });
    doc.text(v.lng.toFixed(6), margin + cols[0] + cols[1], y, { width: cols[2] });
    doc.y = y + 12;
  }
  if (vertices.length > max) {
    doc.fillColor('#64748b').text(`… ${vertices.length - max} more vertices omitted`);
  }
}

function drawAoiMap(
  doc: PDFKit.PDFDocument,
  pkg: ReportPackage,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const verts = pkg.site.vertices;
  if (verts.length < 3) {
    doc.fontSize(9).fillColor('#64748b').text('Insufficient vertices to draw AOI.', x, y);
    doc.y = y + 20;
    return;
  }
  doc.rect(x, y, w, h).stroke('#cbd5e1');
  const lats = verts.map((v) => v.lat);
  const lngs = verts.map((v) => v.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const pad = 0.05;
  const dLat = Math.max(maxLat - minLat, 1e-6);
  const dLng = Math.max(maxLng - minLng, 1e-6);

  const pts = verts.map((v) => ({
    px: x + ((v.lng - minLng) / dLng) * (1 - 2 * pad) * w + pad * w,
    py: y + h - (((v.lat - minLat) / dLat) * (1 - 2 * pad) * h + pad * h),
  }));

  doc.save();
  doc.path(
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.px},${p.py}`)
      .join(' ') + ' Z'
  );
  doc.fillAndStroke('#bbf7d0', '#047857');
  doc.restore();

  if (pkg.site.centroid) {
    const cx =
      x + ((pkg.site.centroid.lng - minLng) / dLng) * (1 - 2 * pad) * w + pad * w;
    const cy =
      y + h - (((pkg.site.centroid.lat - minLat) / dLat) * (1 - 2 * pad) * h + pad * h);
    doc.circle(cx, cy, 3).fill('#dc2626');
  }

  doc.fontSize(7).fillColor('#64748b');
  doc.text(`N ${maxLat.toFixed(4)}`, x + w / 2 - 20, y + 4);
  doc.text(`S ${minLat.toFixed(4)}`, x + w / 2 - 20, y + h - 12);
  doc.text(`W ${minLng.toFixed(4)}`, x + 4, y + h / 2);
  doc.text(`E ${maxLng.toFixed(4)}`, x + w - 60, y + h / 2);
  doc.y = y + h + 8;
}

function drawAreaTable(doc: PDFKit.PDFDocument, pkg: ReportPackage) {
  const margin = 48;
  doc.fontSize(8).fillColor('#64748b');
  const y0 = doc.y;
  doc.text('Subtype', margin, y0);
  doc.text('ha', margin + 160, y0);
  doc.text('% wet', margin + 210, y0);
  doc.text('Rate', margin + 260, y0);
  doc.text('Range', margin + 310, y0);
  doc.moveDown(0.4);
  doc.fillColor('#0f172a');
  for (const b of pkg.areaBreakdown) {
    ensureSpace(doc, 14);
    const y = doc.y;
    doc.rect(margin, y + 1, 8, 8).fill(b.color);
    doc.fillColor('#0f172a').text(b.label, margin + 12, y, { width: 140 });
    doc.text(b.areaHa.toFixed(2), margin + 160, y);
    doc.text(`${b.shareOfEffectiveWetlandPct}%`, margin + 210, y);
    doc.text(String(b.rateTcPerHaYr), margin + 260, y);
    doc.text(`${b.rateLow}–${b.rateHigh}`, margin + 310, y);
    doc.y = y + 14;
  }
}

function drawPieChart(
  doc: PDFKit.PDFDocument,
  chart: ChartSpec,
  x: number,
  y: number,
  size: number
) {
  ensureSpace(doc, size + 40);
  const slices = chart.slices || [];
  const total = slices.reduce((s, sl) => s + sl.value, 0) || 1;
  const cx = x + size / 2;
  const cy = y + size / 2 + 10;
  const r = size / 2 - 10;
  let angle = -Math.PI / 2;

  doc.fontSize(10).fillColor('#0f172a').text(chart.title, x, y);
  for (const sl of slices) {
    const sweep = (sl.value / total) * Math.PI * 2;
    // Approximate arc with polyline (PDFKit types omit .arc in some versions)
    const steps = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 48));
    let d = `M ${cx} ${cy}`;
    for (let i = 0; i <= steps; i++) {
      const a = angle + (sweep * i) / steps;
      d += ` L ${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
    }
    d += ' Z';
    doc.save();
    doc.path(d).fill(sl.color);
    doc.restore();
    angle += sweep;
  }

  let ly = y + size + 16;
  doc.fontSize(8);
  for (const sl of slices) {
    doc.rect(x, ly, 8, 8).fill(sl.color);
    doc
      .fillColor('#334155')
      .text(
        `${sl.label}: ${sl.value.toFixed(2)} ${chart.unit || ''} (${((sl.value / total) * 100).toFixed(1)}%)`,
        x + 12,
        ly
      );
    ly += 12;
  }
  doc.y = ly + 8;
}

function drawBarChart(
  doc: PDFKit.PDFDocument,
  chart: ChartSpec,
  x: number,
  y: number,
  w: number,
  h: number
) {
  ensureSpace(doc, h + 40);
  const bars = chart.bars || [];
  doc.fontSize(10).fillColor('#0f172a').text(chart.title, x, y);
  const plotY = y + 18;
  const plotH = h - 30;
  const maxV =
    Math.max(
      ...bars.map((b) => Math.max(b.value, b.high ?? b.value, b.low ?? 0)),
      1
    ) * 1.1;
  const barW = Math.min(48, (w - 40) / Math.max(bars.length, 1) - 12);
  const baseY = plotY + plotH;

  doc
    .moveTo(x, baseY)
    .lineTo(x + w, baseY)
    .stroke('#cbd5e1');

  bars.forEach((b, i) => {
    const bx = x + 30 + i * ((w - 40) / bars.length);
    const bh = (b.value / maxV) * plotH;
    doc.rect(bx, baseY - bh, barW, bh).fill(b.color);
    if (b.low != null && b.high != null) {
      const yLow = baseY - (b.low / maxV) * plotH;
      const yHigh = baseY - (b.high / maxV) * plotH;
      doc
        .moveTo(bx + barW / 2, yHigh)
        .lineTo(bx + barW / 2, yLow)
        .stroke('#0f172a');
      doc
        .moveTo(bx + barW / 2 - 4, yHigh)
        .lineTo(bx + barW / 2 + 4, yHigh)
        .stroke('#0f172a');
      doc
        .moveTo(bx + barW / 2 - 4, yLow)
        .lineTo(bx + barW / 2 + 4, yLow)
        .stroke('#0f172a');
    }
    doc.fontSize(7).fillColor('#334155');
    doc.text(b.label.slice(0, 14), bx - 4, baseY + 4, { width: barW + 16, align: 'center' });
    doc.text(b.value.toFixed(1), bx - 4, baseY - bh - 12, {
      width: barW + 16,
      align: 'center',
    });
  });
  doc.y = baseY + 28;
}

function drawLineChart(
  doc: PDFKit.PDFDocument,
  chart: ChartSpec,
  x: number,
  y: number,
  w: number,
  h: number
) {
  ensureSpace(doc, h + 40);
  const series = chart.series || [];
  if (series.length < 2) return;
  doc.fontSize(10).fillColor('#0f172a').text(chart.title, x, y);
  const plotY = y + 18;
  const plotH = h - 28;
  const maxX = Math.max(...series.map((s) => s.x), 1);
  const maxY = Math.max(...series.map((s) => s.yHigh ?? s.y), 1) * 1.05;

  const toPx = (pt: { x: number; y: number }) => ({
    px: x + (pt.x / maxX) * w,
    py: plotY + plotH - (pt.y / maxY) * plotH,
  });

  // uncertainty band
  if (series[0].yLow != null) {
    doc.save();
    const top = series.map((s) => toPx({ x: s.x, y: s.yHigh ?? s.y }));
    const bot = [...series]
      .reverse()
      .map((s) => toPx({ x: s.x, y: s.yLow ?? s.y }));
    const path =
      top.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.px},${p.py}`).join(' ') +
      ' ' +
      bot.map((p) => `L${p.px},${p.py}`).join(' ') +
      ' Z';
    doc.path(path).fillOpacity(0.2).fill('#34d399');
    doc.restore();
  }

  doc.save();
  series.forEach((s, i) => {
    const p = toPx(s);
    if (i === 0) doc.moveTo(p.px, p.py);
    else doc.lineTo(p.px, p.py);
  });
  doc.strokeColor('#047857').lineWidth(1.5).stroke();
  doc.restore();

  doc
    .moveTo(x, plotY + plotH)
    .lineTo(x + w, plotY + plotH)
    .stroke('#cbd5e1');
  doc.fontSize(7).fillColor('#64748b');
  doc.text('0', x, plotY + plotH + 2);
  doc.text(String(maxX), x + w - 20, plotY + plotH + 2);
  doc.text(maxY.toFixed(0), x, plotY);
  doc.y = plotY + plotH + 20;
}
