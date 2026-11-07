import PDFDocument from 'pdfkit';
import type { ReforestationReportPackage } from './report';

const MARGIN = 42;
const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_Y = PAGE_H - 28;
const CONTENT_BOTTOM = PAGE_H - 48;

type Ctx = {
  doc: PDFKit.PDFDocument;
  page: number;
  orgName: string;
  title: string;
  generatedAt: string;
};

/**
 * Professional multi-page reforestation PDF:
 * dense layout, KPI cards, color legends, charts with keys, page chrome.
 */
export function buildReforestationPdf(
  title: string,
  summary: string,
  bodyMarkdown: string,
  orgName: string,
  pkg?: ReforestationReportPackage
): PDFKit.PDFDocument {
  // margin: 0 — we layout manually. Non-zero bottom margin makes footer
  // text auto-create trailing blank pages (PDFKit page-break on margin).
  const doc = new PDFDocument({
    margin: 0,
    size: 'A4',
    bufferPages: true,
    autoFirstPage: true,
    info: {
      Title: title,
      Author: orgName,
      Subject: 'Reforestation planting screening report',
      Creator: 'Carbon Capture Estimator',
    },
  });
  doc.x = MARGIN;
  doc.y = MARGIN;

  const ctx: Ctx = {
    doc,
    page: 1,
    orgName,
    title,
    generatedAt: pkg?.generatedAt || new Date().toISOString(),
  };

  if (!pkg) {
    drawCoverHeader(ctx, title, orgName, 'Reforestation report');
    doc.y = 118;
    doc
      .fillColor('#334155')
      .fontSize(9)
      .text(summary, MARGIN, doc.y, { width: CONTENT_W });
    doc.moveDown(0.6);
    doc
      .fontSize(8)
      .text(bodyMarkdown.replace(/^#{1,6}\s+/gm, '').slice(0, 12000), {
        width: CONTENT_W,
      });
    finalizePages(ctx);
    return doc;
  }

  // ═══ PAGE 1: Cover + KPIs ═══
  const locationSubtitle =
    pkg.site.locationSubtitle ||
    pkg.site.locationLabel ||
    pkg.documentControl.reportType;
  drawCoverHeader(ctx, title, orgName, locationSubtitle);
  doc.y = 112;

  metaLine(
    ctx,
    [
      `Generated ${formatDate(pkg.generatedAt)}`,
      pkg.site.locationLabel ? `Area: ${pkg.site.locationLabel}` : null,
      `Climate ${pkg.site.climateZone}`,
      `Primary cover ${pkg.site.primaryCover}`,
    ]
      .filter(Boolean)
      .join('  ·  ')
  );

  sectionHead(ctx, 'Executive summary');
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(summary, MARGIN, doc.y, { width: CONTENT_W, lineGap: 2 });
  doc.moveDown(0.45);

  if (pkg.speciesAnalysis.narrative) {
    doc
      .fontSize(8)
      .fillColor('#475569')
      .text(pkg.speciesAnalysis.narrative, MARGIN, doc.y, {
        width: CONTENT_W,
        lineGap: 1.5,
      });
    doc.moveDown(0.4);
  }

  callout(
    ctx,
    'SCREENING-LEVEL DOCUMENT',
    'For prioritization and planting design only — not carbon credit issuance. Field validation of land cover, hydrology, and survival is required before implementation or investment decisions.'
  );

  sectionHead(ctx, 'Key metrics');
  const kpis: Array<{ label: string; value: string; sub: string }> = [
    {
      label: 'Plantable area',
      value: `${pkg.plantableLand.plantableHa.toFixed(1)} ha`,
      sub: `${(pkg.plantableLand.plantableFraction * 100).toFixed(0)}% of AOI`,
    },
    {
      label: 'Trees planned',
      value: pkg.planting.totalTrees.toLocaleString(),
      sub: `max ${pkg.planting.maxTrees.toLocaleString()}`,
    },
    {
      label: 'Est. survival',
      value: `~${pkg.planting.weightedSurvivalPct}%`,
      sub: `${pkg.planting.expectedSurvivingTrees.toLocaleString()} trees`,
    },
    {
      label: `${pkg.carbon.horizonYears}-yr cumulative`,
      value: `${Math.round(pkg.carbon.cumulativeTco2e).toLocaleString()}`,
      sub: 't CO₂e (growth model)',
    },
  ];
  drawKpiRow(ctx, kpis);

  // compact site strip
  sectionHead(ctx, 'Site snapshot');
  drawKvGrid(ctx, [
    ['Project', pkg.site.name],
    ['AOI area', `${pkg.site.areaHa.toFixed(2)} ha`],
    [
      'Centroid',
      pkg.site.centroid
        ? `${pkg.site.centroid.lat.toFixed(5)}, ${pkg.site.centroid.lng.toFixed(5)}`
        : '—',
    ],
    [
      'Mean annual CO₂e',
      `${(pkg.carbon.meanAnnualTco2e ?? 0).toFixed(1)} t/yr`,
    ],
    ['Planted area', `${pkg.planting.plantedHa.toFixed(2)} ha`],
    ['Coverage of plantable', `${pkg.planting.coveragePct}%`],
  ]);

  // ═══ PAGE 2: Land classes ═══
  addContentPage(ctx);
  sectionHead(ctx, '1. Land cover & plantable capacity');
  doc
    .fontSize(8)
    .fillColor('#475569')
    .text(
      'Stocking is limited to convertible covers. Built and open water are not plantable. Wetland is excluded for dryland plantation species (mangrove programs use a wet share only).',
      MARGIN,
      doc.y,
      { width: CONTENT_W }
    );
  doc.moveDown(0.4);

  // Two-column: table left, pie + legend right
  const splitY = doc.y;
  const leftW = CONTENT_W * 0.58;
  const rightX = MARGIN + leftW + 12;
  const rightW = CONTENT_W - leftW - 12;

  const tableEndY = drawClassTableCompact(
    ctx,
    pkg.plantableLand.classes,
    MARGIN,
    splitY,
    leftW
  );

  let rightY = splitY;
  rightY = drawMiniPie(
    ctx,
    pkg.plantableLand.classes,
    rightX,
    rightY,
    Math.min(rightW, 150)
  );
  rightY = drawColorLegend(
    ctx,
    pkg.plantableLand.classes.map((c) => ({
      color: c.color,
      label: c.label,
      detail: `${c.areaHa.toFixed(1)} ha · plantable ${c.plantableHa.toFixed(1)}`,
    })),
    rightX,
    rightY + 6,
    rightW,
    'Land-class legend'
  );

  doc.y = Math.max(tableEndY, rightY) + 10;

  sectionHead(ctx, 'Exclusion rules');
  for (const r of pkg.plantableLand.exclusionRules.slice(0, 6)) {
    bullet(ctx, r);
  }
  if (pkg.plantableLand.constraints.length) {
    doc.moveDown(0.25);
    sectionHead(ctx, 'Site constraints');
    for (const c of pkg.plantableLand.constraints.slice(0, 5)) {
      bullet(ctx, c, '#b45309');
    }
  }

  // ═══ PAGE 3: Imagery + RS legend ═══
  addContentPage(ctx);
  sectionHead(ctx, '2. Classified land-cover map');
  doc
    .fontSize(8)
    .fillColor('#475569')
    .text(
      'Pixel colors are Dynamic World mode classes (typically 2023–2025). Use the legend to read trees, flooded vegetation, crops, built area, and water inside the AOI.',
      MARGIN,
      doc.y,
      { width: CONTENT_W }
    );
  doc.moveDown(0.35);

  const hasMap = Boolean(pkg.imagery.classifiedMapBase64);
  if (hasMap) {
    try {
      const b64 = pkg.imagery.classifiedMapBase64!.replace(
        /^data:image\/\w+;base64,/,
        ''
      );
      const buf = Buffer.from(b64, 'base64');
      const maxH = 240;
      const yImg = doc.y;
      doc.image(buf, MARGIN, yImg, { fit: [CONTENT_W * 0.62, maxH], align: 'center' });
      // legend beside / below map
      const legendX = MARGIN + CONTENT_W * 0.64;
      const legendItems = (pkg.imagery.landCoverLegend || []).map((l) => ({
        color: l.color,
        label: l.label,
        detail: `→ ${l.carbonClass}`,
      }));
      if (legendItems.length) {
        drawColorLegend(
          ctx,
          legendItems,
          legendX,
          yImg,
          CONTENT_W * 0.36,
          'Map legend'
        );
      }
      doc.y = yImg + maxH + 8;
    } catch {
      doc
        .fontSize(8)
        .fillColor('#94a3b8')
        .text('Map image could not be embedded.', MARGIN, doc.y);
      doc.moveDown();
    }
  } else {
    doc
      .fontSize(8)
      .fillColor('#94a3b8')
      .text(
        'Classified map not available for this run. Land-class fractions below still apply.',
        MARGIN,
        doc.y
      );
    doc.moveDown(0.4);
  }

  // Always print full RS legend if present
  if (pkg.imagery.landCoverLegend?.length) {
    ensureSpace(ctx, 100);
    sectionHead(ctx, 'Remote-sensing class legend');
    drawLegendGrid(
      ctx,
      pkg.imagery.landCoverLegend.map((l) => ({
        color: l.color,
        label: l.label,
        detail: l.carbonClass,
      }))
    );
  }

  // Optional true-color thumb
  if (pkg.imagery.satelliteThumbBase64 || pkg.imagery.overviewMapUrl) {
    ensureSpace(ctx, 140);
    sectionHead(ctx, 'Context imagery');
    const y0 = doc.y;
    let x = MARGIN;
    if (pkg.imagery.satelliteThumbBase64) {
      try {
        const b64 = pkg.imagery.satelliteThumbBase64.replace(
          /^data:image\/\w+;base64,/,
          ''
        );
        doc.image(Buffer.from(b64, 'base64'), x, y0, {
          fit: [CONTENT_W / 2 - 8, 120],
        });
        doc
          .fontSize(7)
          .fillColor('#64748b')
          .text('Sentinel-2 true-color', x, y0 + 122, { width: CONTENT_W / 2 - 8 });
        x += CONTENT_W / 2;
      } catch {
        /* skip */
      }
    }
    if (pkg.imagery.overviewMapUrl && !pkg.imagery.satelliteThumbBase64) {
      doc
        .fontSize(8)
        .fillColor('#64748b')
        .text(`Basemap reference: ${pkg.imagery.overviewMapUrl.slice(0, 80)}…`, {
          width: CONTENT_W,
        });
    }
    doc.y = y0 + 140;
  }

  // ═══ PAGE 4: Species + planting ═══
  addContentPage(ctx);
  sectionHead(ctx, '3. Climate fit & species recommendations');
  doc
    .fontSize(8)
    .fillColor('#475569')
    .text(
      `Site climate prior: ${pkg.speciesAnalysis.siteClimate}. Species are scored for climate fit, land-cover fit, and expected establishment survival.`,
      MARGIN,
      doc.y,
      { width: CONTENT_W }
    );
  doc.moveDown(0.35);

  // Primary / alternate cards
  const cardW = (CONTENT_W - 10) / 2;
  const cardY = doc.y;
  if (pkg.speciesAnalysis.primary) {
    const p = pkg.speciesAnalysis.primary;
    drawInfoCard(
      ctx,
      MARGIN,
      cardY,
      cardW,
      'Primary suggestion',
      String(p.name),
      [
        `Score ${p.score}/100`,
        `Climate: ${p.climateFit}`,
        `Survival ~${p.survivalPct}%`,
        `Max trees ~${Number(p.maxTreesOnPlantable || 0).toLocaleString()}`,
      ],
      '#ecfdf5',
      '#059669'
    );
  }
  if (pkg.speciesAnalysis.alternate) {
    const a = pkg.speciesAnalysis.alternate;
    drawInfoCard(
      ctx,
      MARGIN + cardW + 10,
      cardY,
      cardW,
      'Comparison alternative',
      String(a.name),
      [
        `Score ${a.score}/100`,
        `Climate: ${a.climateFit}`,
        `Survival ~${a.survivalPct}%`,
        `At coverage ~${Number(a.recommendedTreesAtCoverage || 0).toLocaleString()} trees`,
      ],
      '#eff6ff',
      '#2563eb'
    );
  }
  doc.y = cardY + 92;

  sectionHead(ctx, 'Ranked species candidates');
  drawSpeciesTable(ctx, pkg.speciesAnalysis.candidates);

  // Score bar legend
  ensureSpace(ctx, 28);
  doc
    .fontSize(7)
    .fillColor('#64748b')
    .text(
      'Legend: Score 0–100 combines climate fit, land-cover fit, survival, and productivity. Climate fit: excellent / good / marginal / unsuitable.',
      MARGIN,
      doc.y,
      { width: CONTENT_W }
    );
  doc.y += 14;

  sectionHead(ctx, '4. Planting plan (stocking)');
  drawKvGrid(ctx, [
    ['Trees to plant', pkg.planting.totalTrees.toLocaleString()],
    ['Max capacity', pkg.planting.maxTrees.toLocaleString()],
    ['Planted ha', pkg.planting.plantedHa.toFixed(2)],
    ['Coverage', `${pkg.planting.coveragePct}% of plantable`],
    [
      'Expected surviving',
      `${pkg.planting.expectedSurvivingTrees.toLocaleString()} (~${pkg.planting.weightedSurvivalPct}%)`,
    ],
    ['Utilization of max', `${pkg.planting.utilizationOfMaxPct}%`],
  ]);

  drawPlantingTable(ctx, pkg.planting.bySpecies);

  // ═══ PAGE 5: Carbon over time ═══
  addContentPage(ctx);
  sectionHead(ctx, '5. Carbon capture over time');
  doc
    .fontSize(8)
    .fillColor('#475569')
    .text(
      'Yearly sequestration uses species growth curves (ramp to mature rate over establishment years) and climate-adjusted survival. Cumulative is the sum of yearly capture — not mature-rate × years.',
      MARGIN,
      doc.y,
      { width: CONTENT_W }
    );
  doc.moveDown(0.35);

  drawKvGrid(ctx, [
    [
      'Mature-rate annual (ref.)',
      `${pkg.carbon.annualSequestrationTco2e.toFixed(1)} t CO₂e/yr`,
    ],
    [
      'Mean annual (model)',
      `${(pkg.carbon.meanAnnualTco2e ?? 0).toFixed(1)} t CO₂e/yr`,
    ],
    [
      `${pkg.carbon.horizonYears}-yr cumulative`,
      `${pkg.carbon.cumulativeTco2e.toFixed(0)} t CO₂e`,
    ],
    [
      'Uncertainty band',
      `${pkg.carbon.cumulativeTco2eLow?.toFixed(0) ?? '—'} – ${pkg.carbon.cumulativeTco2eHigh?.toFixed(0) ?? '—'}`,
    ],
  ]);

  // Cumulative chart
  ensureSpace(ctx, 210);
  drawLineChart(
    ctx,
    {
      title: `Cumulative carbon capture — ${pkg.carbon.horizonYears} yr`,
      unit: 't CO₂e',
      xAxis: pkg.charts.cumulativeProjection.xAxis || {
        label: 'Year',
        unit: 'yr',
        min: 0,
        max: pkg.carbon.horizonYears,
      },
      yAxis: pkg.charts.cumulativeProjection.yAxis || {
        label: 'Cumulative sequestration',
        unit: 't CO₂e',
        min: 0,
      },
      series: pkg.charts.cumulativeProjection.series,
    },
    MARGIN,
    doc.y,
    CONTENT_W,
    155,
    '#059669',
    [
      { color: '#059669', label: 'Cumulative mid', kind: 'line' },
      { color: '#86efac', label: 'Low–high band', kind: 'band' },
    ]
  );

  // Annual chart
  ensureSpace(ctx, 200);
  drawLineChart(
    ctx,
    {
      title: `Annual carbon capture — ${pkg.carbon.horizonYears} yr`,
      unit: 't CO₂e/yr',
      xAxis: pkg.charts.annualProjection.xAxis || {
        label: 'Year',
        unit: 'yr',
        min: 0,
        max: pkg.carbon.horizonYears,
      },
      yAxis: pkg.charts.annualProjection.yAxis || {
        label: 'Annual sequestration',
        unit: 't CO₂e/yr',
        min: 0,
      },
      series: pkg.charts.annualProjection.series,
    },
    MARGIN,
    doc.y,
    CONTENT_W,
    150,
    '#2563eb',
    [
      { color: '#2563eb', label: 'Annual mid', kind: 'line' },
      { color: '#93c5fd', label: 'Low–high band', kind: 'band' },
    ]
  );

  // Milestones
  ensureSpace(ctx, 90);
  sectionHead(ctx, 'Projection milestones');
  drawMilestoneTable(ctx, pkg);

  // ═══ PAGE 6: Workplan + checklist ═══
  addContentPage(ctx);
  sectionHead(ctx, '6. Implementation workplan');
  for (const w of pkg.workplan) {
    ensureSpace(ctx, 36 + w.actions.length * 11);
    const phaseY = doc.y;
    absText(doc, `Phase ${w.phase}: ${w.title}`, MARGIN, phaseY, {
      width: CONTENT_W * 0.68,
      fontSize: 9,
      color: '#065f46',
      ellipsis: true,
    });
    absText(doc, w.timing, MARGIN + CONTENT_W * 0.7, phaseY, {
      width: CONTENT_W * 0.3,
      fontSize: 8,
      color: '#94a3b8',
      align: 'right',
    });
    doc.x = MARGIN;
    doc.y = phaseY + 13;
    for (const a of w.actions) {
      bullet(ctx, a);
    }
    doc.y += 4;
  }

  ensureSpace(ctx, 80);
  sectionHead(ctx, 'Client checklist');
  for (const c of pkg.clientChecklist) {
    ensureSpace(ctx, 14);
    doc
      .fontSize(8)
      .fillColor('#334155')
      .text(`☐  ${c}`, MARGIN, doc.y, { width: CONTENT_W });
    doc.y += 12;
  }

  ensureSpace(ctx, 60);
  sectionHead(ctx, 'Key caveats');
  for (const c of pkg.caveats.slice(0, 8)) {
    bullet(ctx, c, '#64748b');
  }

  finalizePages(ctx);
  return doc;
}

// ─── Page chrome ───────────────────────────────────────────────

function drawCoverHeader(
  ctx: Ctx,
  title: string,
  org: string,
  subtitle: string
) {
  const { doc } = ctx;
  doc.rect(0, 0, PAGE_W, 96).fill('#065f46');
  doc
    .fillColor('#ffffff')
    .fontSize(15)
    .text(title, MARGIN, 22, { width: CONTENT_W, height: 36, ellipsis: true });
  doc.fontSize(9).fillColor('#a7f3d0').text(org, MARGIN, 62, { width: CONTENT_W });
  doc
    .fontSize(8)
    .fillColor('#6ee7b7')
    .text(subtitle, MARGIN, 76, { width: CONTENT_W, height: 12, ellipsis: true });
}

function addContentPage(ctx: Ctx) {
  ctx.doc.addPage();
  ctx.page += 1;
  // thin top accent
  ctx.doc.rect(0, 0, PAGE_W, 4).fill('#065f46');
  ctx.doc
    .fontSize(7)
    .fillColor('#94a3b8')
    .text(ctx.title.slice(0, 70), MARGIN, 12, {
      width: CONTENT_W * 0.7,
      ellipsis: true,
      lineBreak: false,
    });
  ctx.doc
    .fontSize(7)
    .fillColor('#94a3b8')
    .text(ctx.orgName, MARGIN + CONTENT_W * 0.7, 12, {
      width: CONTENT_W * 0.3,
      align: 'right',
      lineBreak: false,
    });
  ctx.doc.y = 28;
}

function finalizePages(ctx: Ctx) {
  const { doc } = ctx;
  const range = doc.bufferedPageRange();
  // Drop trailing blank pages created by accidental margin overflow (keep ≥1).
  // PDFKit cannot delete pages; we only label real pages and avoid writing
  // footers in a way that creates more.
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    // Draw footer with zero-height text box so flow never paginates
    doc.save();
    doc
      .moveTo(MARGIN, FOOTER_Y - 6)
      .lineTo(MARGIN + CONTENT_W, FOOTER_Y - 6)
      .strokeColor('#e2e8f0')
      .lineWidth(0.5)
      .stroke();
    doc
      .fontSize(7)
      .fillColor('#94a3b8')
      .text('Screening-level · Not for credit issuance', MARGIN, FOOTER_Y, {
        width: CONTENT_W * 0.55,
        height: 10,
        lineBreak: false,
        ellipsis: true,
      });
    doc
      .fontSize(7)
      .fillColor('#94a3b8')
      .text(`Page ${i + 1} of ${range.count}`, MARGIN + CONTENT_W * 0.55, FOOTER_Y, {
        width: CONTENT_W * 0.45,
        height: 10,
        align: 'right',
        lineBreak: false,
      });
    doc.restore();
  }
  // Reset cursor on last page so end() does not spill a blank page
  doc.switchToPage(range.start + range.count - 1);
  doc.x = MARGIN;
  doc.y = Math.min(doc.y, CONTENT_BOTTOM);
}

// ─── Layout primitives ─────────────────────────────────────────

function ensureSpace(ctx: Ctx, h: number) {
  if (ctx.doc.y + h > CONTENT_BOTTOM) {
    addContentPage(ctx);
  }
}

function sectionHead(ctx: Ctx, title: string) {
  ensureSpace(ctx, 22);
  const y = ctx.doc.y;
  ctx.doc.rect(MARGIN, y, 3, 12).fill('#059669');
  absText(ctx.doc, title, MARGIN + 8, y, {
    width: CONTENT_W - 8,
    fontSize: 11,
    color: '#064e3b',
  });
  ctx.doc.x = MARGIN;
  ctx.doc.y = y + 16;
}

function metaLine(ctx: Ctx, text: string) {
  ctx.doc
    .fontSize(8)
    .fillColor('#64748b')
    .text(text, MARGIN, ctx.doc.y, { width: CONTENT_W });
  ctx.doc.moveDown(0.35);
}

function callout(ctx: Ctx, title: string, body: string) {
  ensureSpace(ctx, 48);
  const y = ctx.doc.y;
  const h = 44;
  ctx.doc.rect(MARGIN, y, CONTENT_W, h).fillAndStroke('#fffbeb', '#fbbf24');
  ctx.doc
    .fontSize(8)
    .fillColor('#92400e')
    .text(title, MARGIN + 8, y + 6, { width: CONTENT_W - 16 });
  ctx.doc
    .fontSize(7.5)
    .fillColor('#78350f')
    .text(body, MARGIN + 8, y + 18, { width: CONTENT_W - 16, height: 22 });
  ctx.doc.y = y + h + 8;
}

function bullet(ctx: Ctx, text: string, color = '#334155') {
  ctx.doc.fontSize(8);
  const textH = Math.max(
    11,
    Math.ceil(ctx.doc.heightOfString(text, { width: CONTENT_W - 10 }))
  );
  ensureSpace(ctx, textH + 4);
  const y = ctx.doc.y;
  ctx.doc.circle(MARGIN + 3, y + 4, 1.5).fill(color);
  ctx.doc.fontSize(8).fillColor(color).text(text, MARGIN + 10, y, {
    width: CONTENT_W - 10,
    height: textH + 2,
    lineBreak: true,
  });
  ctx.doc.x = MARGIN;
  ctx.doc.y = y + textH + 3;
}

function drawKpiRow(
  ctx: Ctx,
  kpis: Array<{ label: string; value: string; sub: string }>
) {
  ensureSpace(ctx, 58);
  const gap = 8;
  const n = kpis.length;
  const cardW = (CONTENT_W - gap * (n - 1)) / n;
  const y = ctx.doc.y;
  const h = 52;
  kpis.forEach((k, i) => {
    const x = MARGIN + i * (cardW + gap);
    ctx.doc.roundedRect(x, y, cardW, h, 4).fillAndStroke('#f8fafc', '#e2e8f0');
    ctx.doc
      .fontSize(7)
      .fillColor('#64748b')
      .text(k.label.toUpperCase(), x + 6, y + 6, {
        width: cardW - 12,
        lineBreak: false,
      });
    ctx.doc
      .fontSize(13)
      .fillColor('#0f172a')
      .text(k.value, x + 6, y + 18, {
        width: cardW - 12,
        lineBreak: false,
        ellipsis: true,
      });
    ctx.doc
      .fontSize(7)
      .fillColor('#94a3b8')
      .text(k.sub, x + 6, y + 36, {
        width: cardW - 12,
        lineBreak: false,
        ellipsis: true,
      });
  });
  ctx.doc.y = y + h + 10;
}

function drawKvGrid(ctx: Ctx, rows: Array<[string, string]>) {
  const cols = 2;
  const colW = CONTENT_W / cols;
  const rowH = 16;
  const rowsNeeded = Math.ceil(rows.length / cols);
  ensureSpace(ctx, rowsNeeded * rowH + 4);
  let y = ctx.doc.y;
  rows.forEach((row, i) => {
    const col = i % cols;
    const r = Math.floor(i / cols);
    const x = MARGIN + col * colW;
    const yy = y + r * rowH;
    if (r > 0 && col === 0) {
      // already accounted
    }
    ctx.doc
      .fontSize(8)
      .fillColor('#64748b')
      .text(row[0], x, yy, { width: colW * 0.42, lineBreak: false });
    ctx.doc
      .fontSize(8)
      .fillColor('#0f172a')
      .text(row[1], x + colW * 0.42, yy, {
        width: colW * 0.55,
        lineBreak: false,
        ellipsis: true,
      });
  });
  ctx.doc.y = y + rowsNeeded * rowH + 6;
}

function drawInfoCard(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  eyebrow: string,
  title: string,
  lines: string[],
  bg: string,
  accent: string
) {
  const h = 86;
  ctx.doc.roundedRect(x, y, w, h, 4).fillAndStroke(bg, accent);
  ctx.doc.rect(x, y, 3, h).fill(accent);
  ctx.doc
    .fontSize(7)
    .fillColor(accent)
    .text(eyebrow.toUpperCase(), x + 10, y + 8, { width: w - 16 });
  ctx.doc
    .fontSize(10)
    .fillColor('#0f172a')
    .text(title, x + 10, y + 22, { width: w - 16, ellipsis: true, lineBreak: false });
  let ly = y + 38;
  for (const line of lines) {
    ctx.doc
      .fontSize(8)
      .fillColor('#334155')
      .text(line, x + 10, ly, { width: w - 16, lineBreak: false });
    ly += 11;
  }
}

// ─── Tables & legends ──────────────────────────────────────────

function drawClassTableCompact(
  ctx: Ctx,
  classes: ReforestationReportPackage['plantableLand']['classes'],
  x: number,
  y: number,
  w: number
): number {
  const { doc } = ctx;
  let yy = y;
  doc.fontSize(7).fillColor('#64748b');
  doc.text('Class', x, yy, { width: w * 0.32 });
  doc.text('AOI ha', x + w * 0.32, yy, { width: w * 0.18 });
  doc.text('Plant. ha', x + w * 0.5, yy, { width: w * 0.2 });
  doc.text('OK', x + w * 0.7, yy, { width: w * 0.12 });
  doc.text('%', x + w * 0.82, yy, { width: w * 0.18 });
  yy += 11;
  doc
    .moveTo(x, yy)
    .lineTo(x + w, yy)
    .strokeColor('#e2e8f0')
    .lineWidth(0.5)
    .stroke();
  yy += 3;
  for (const c of classes) {
    if (yy > CONTENT_BOTTOM - 20) break;
    // zebra
    if (classes.indexOf(c) % 2 === 0) {
      doc.rect(x, yy - 1, w, 13).fill('#f8fafc');
    }
    doc.rect(x, yy + 2, 7, 7).fill(c.color);
    doc.fontSize(7.5).fillColor('#0f172a');
    doc.text(c.label.slice(0, 16), x + 10, yy, {
      width: w * 0.32 - 10,
      lineBreak: false,
    });
    doc.text(c.areaHa.toFixed(2), x + w * 0.32, yy, { width: w * 0.18 });
    doc.text(c.plantableHa.toFixed(2), x + w * 0.5, yy, { width: w * 0.2 });
    doc.fillColor(c.plantable ? '#059669' : '#94a3b8');
    doc.text(c.plantable ? 'Yes' : 'No', x + w * 0.7, yy, { width: w * 0.12 });
    doc.fillColor('#64748b');
    doc.text(`${(c.fractionOfAoi * 100).toFixed(0)}%`, x + w * 0.82, yy, {
      width: w * 0.18,
    });
    yy += 13;
  }
  return yy;
}

function drawColorLegend(
  ctx: Ctx,
  items: Array<{ color: string; label: string; detail?: string }>,
  x: number,
  y: number,
  w: number,
  title: string
): number {
  const { doc } = ctx;
  let yy = y;
  doc.fontSize(8).fillColor('#0f172a').text(title, x, yy, { width: w });
  yy += 12;
  for (const it of items.slice(0, 12)) {
    doc.roundedRect(x, yy, 8, 8, 1).fill(it.color);
    doc
      .fontSize(7)
      .fillColor('#0f172a')
      .text(it.label, x + 12, yy, { width: w - 14, lineBreak: false });
    if (it.detail) {
      yy += 9;
      doc
        .fontSize(6.5)
        .fillColor('#94a3b8')
        .text(it.detail, x + 12, yy, { width: w - 14, lineBreak: false });
    }
    yy += 11;
  }
  return yy;
}

function drawLegendGrid(
  ctx: Ctx,
  items: Array<{ color: string; label: string; detail?: string }>
) {
  const cols = 3;
  const colW = CONTENT_W / cols;
  const rowH = 16;
  ensureSpace(ctx, Math.ceil(items.length / cols) * rowH + 4);
  const y0 = ctx.doc.y;
  items.forEach((it, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = MARGIN + col * colW;
    const y = y0 + row * rowH;
    ctx.doc.roundedRect(x, y + 1, 8, 8, 1).fill(it.color);
    ctx.doc
      .fontSize(7)
      .fillColor('#0f172a')
      .text(
        it.detail ? `${it.label} (${it.detail})` : it.label,
        x + 11,
        y,
        { width: colW - 14, lineBreak: false, ellipsis: true }
      );
  });
  ctx.doc.y = y0 + Math.ceil(items.length / cols) * rowH + 6;
}

function drawMiniPie(
  ctx: Ctx,
  classes: ReforestationReportPackage['plantableLand']['classes'],
  x: number,
  y: number,
  size: number
): number {
  const { doc } = ctx;
  const slices = classes.filter((c) => c.areaHa > 0);
  const total = slices.reduce((s, c) => s + c.areaHa, 0) || 1;
  const cx = x + size / 2;
  const cy = y + size / 2 + 8;
  const r = size / 2 - 8;
  let angle = -Math.PI / 2;
  doc.fontSize(8).fillColor('#0f172a').text('AOI mix', x, y, { width: size });
  for (const sl of slices) {
    const sweep = (sl.areaHa / total) * Math.PI * 2;
    const steps = Math.max(6, Math.ceil((sweep / (Math.PI * 2)) * 40));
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
  return y + size + 16;
}

function drawSpeciesTable(
  ctx: Ctx,
  candidates: Array<Record<string, unknown>>
) {
  ensureSpace(ctx, 20 + candidates.slice(0, 6).length * 14);
  const cols = [
    { label: 'Species', w: 120 },
    { label: 'Score', w: 40 },
    { label: 'Climate', w: 60 },
    { label: 'Surv%', w: 40 },
    { label: 'Max trees', w: 60 },
    { label: 'Land fit', w: CONTENT_W - 320 },
  ];
  let x = MARGIN;
  const y0 = ctx.doc.y;
  ctx.doc.rect(MARGIN, y0, CONTENT_W, 12).fill('#f1f5f9');
  ctx.doc.fontSize(7).fillColor('#64748b');
  for (const c of cols) {
    ctx.doc.text(c.label, x, y0 + 2, { width: c.w, lineBreak: false });
    x += c.w;
  }
  let y = y0 + 14;
  for (const row of candidates.slice(0, 6)) {
    x = MARGIN;
    const vals = [
      String(row.name).slice(0, 24),
      String(row.score),
      String(row.climateFit),
      `${row.survivalPct}%`,
      Number(row.maxTreesOnPlantable || 0).toLocaleString(),
      String(row.landCoverFit),
    ];
    ctx.doc.fontSize(7.5).fillColor('#0f172a');
    cols.forEach((c, i) => {
      ctx.doc.text(vals[i], x, y, { width: c.w, lineBreak: false, ellipsis: true });
      x += c.w;
    });
    y += 13;
  }
  ctx.doc.y = y + 4;
}

function drawPlantingTable(
  ctx: Ctx,
  rows: ReforestationReportPackage['planting']['bySpecies']
) {
  ensureSpace(ctx, 18 + rows.length * 14);
  const headers = [
    { l: 'Species', w: 130 },
    { l: 'Trees', w: 55 },
    { l: 'Surviving', w: 60 },
    { l: 'Surv%', w: 40 },
    { l: 'Area ha', w: 50 },
    { l: 'Spacing', w: 50 },
    { l: 'Climate', w: CONTENT_W - 385 },
  ];
  const y0 = ctx.doc.y;
  ctx.doc.rect(MARGIN, y0, CONTENT_W, 12).fill('#ecfdf5');
  let x = MARGIN;
  ctx.doc.fontSize(7).fillColor('#065f46');
  for (const h of headers) {
    ctx.doc.text(h.l, x, y0 + 2, { width: h.w, lineBreak: false });
    x += h.w;
  }
  let y = y0 + 14;
  for (const s of rows) {
    x = MARGIN;
    const vals = [
      s.name.slice(0, 22),
      s.trees.toLocaleString(),
      (s.expectedSurviving ?? 0).toLocaleString(),
      `~${s.survivalPct ?? '—'}%`,
      s.areaHa.toFixed(2),
      `${s.spacingM} m`,
      s.climateFit || '—',
    ];
    ctx.doc.fontSize(7.5).fillColor('#0f172a');
    headers.forEach((h, i) => {
      ctx.doc.text(vals[i], x, y, { width: h.w, lineBreak: false });
      x += h.w;
    });
    y += 13;
  }
  ctx.doc.y = y + 6;
}

function drawMilestoneTable(ctx: Ctx, pkg: ReforestationReportPackage) {
  const yearly = pkg.carbon.yearly || [];
  const picks = yearly.filter(
    (y) =>
      y.year === 0 ||
      y.year === 1 ||
      y.year === 5 ||
      y.year === 10 ||
      y.year === pkg.carbon.horizonYears ||
      (y.year > 0 && y.year % 5 === 0)
  );
  const seen = new Set<number>();
  const rows = picks.filter((y) => {
    if (seen.has(y.year)) return false;
    seen.add(y.year);
    return true;
  });

  ensureSpace(ctx, 16 + rows.length * 12);
  const y0 = ctx.doc.y;
  ctx.doc.rect(MARGIN, y0, CONTENT_W, 12).fill('#f1f5f9');
  const heads = [
    ['Year', 40],
    ['Annual t CO₂e', 80],
    ['Cumulative', 80],
    ['Living %', 60],
    ['Growth factor', 70],
  ] as const;
  let x = MARGIN;
  ctx.doc.fontSize(7).fillColor('#64748b');
  for (const [l, w] of heads) {
    ctx.doc.text(l, x + 4, y0 + 2, { width: w, lineBreak: false });
    x += w;
  }
  let y = y0 + 14;
  for (const r of rows) {
    x = MARGIN;
    const vals = [
      String(r.year),
      r.annualTco2e.toFixed(1),
      r.cumulativeTco2e.toFixed(0),
      `${(r.livingFraction * 100).toFixed(0)}%`,
      r.growthFactor.toFixed(2),
    ];
    ctx.doc.fontSize(7.5).fillColor('#0f172a');
    heads.forEach(([, w], i) => {
      ctx.doc.text(vals[i], x + 4, y, { width: w, lineBreak: false });
      x += w;
    });
    y += 12;
  }
  ctx.doc.y = y + 4;
}

// ─── Charts ────────────────────────────────────────────────────

/** Absolute text that never triggers PDFKit auto page-break */
function absText(
  doc: PDFKit.PDFDocument,
  str: string,
  x: number,
  y: number,
  opts: {
    fontSize?: number;
    color?: string;
    width?: number;
    align?: 'left' | 'center' | 'right' | 'justify';
    ellipsis?: boolean;
    height?: number;
  } = {}
) {
  const { fontSize = 8, color = '#0f172a', height, ...rest } = opts;
  doc.fontSize(fontSize).fillColor(color);
  doc.text(str, x, y, {
    lineBreak: false,
    ...rest,
    // height cap stops pagination into margin / past page edge
    height: height ?? fontSize + 2,
  });
}

function drawLineChart(
  ctx: Ctx,
  chart: {
    title: string;
    unit?: string;
    xAxis?: { label: string; unit?: string; min?: number; max?: number };
    yAxis?: { label: string; unit?: string; min?: number; max?: number };
    series: Array<{ x: number; y: number; yLow?: number; yHigh?: number }>;
  },
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  legend: Array<{ color: string; label: string; kind: 'line' | 'band' }>
) {
  const { doc } = ctx;
  const series = chart.series || [];
  if (series.length < 2) {
    absText(doc, `${chart.title}: no series data`, x, y, {
      width: w,
      fontSize: 8,
      color: '#94a3b8',
    });
    doc.y = y + 16;
    doc.x = MARGIN;
    return;
  }

  const xUnit = chart.xAxis?.unit || 'yr';
  const yUnit = chart.yAxis?.unit || chart.unit || 't CO₂e';
  const xAxisLabel = chart.xAxis?.label
    ? `${chart.xAxis.label} (${xUnit})`
    : `Year (${xUnit})`;
  const yAxisLabel = chart.yAxis?.label
    ? `${chart.yAxis.label} (${yUnit})`
    : yUnit;

  const dataMaxY = Math.max(
    ...series.map((s) => Math.max(s.yHigh ?? s.y, s.y, s.yLow ?? 0)),
    0
  );
  const dataMaxX = Math.max(...series.map((s) => s.x), 1);
  const xMin = chart.xAxis?.min ?? 0;
  const xMax = chart.xAxis?.max ?? dataMaxX;
  const yMin = chart.yAxis?.min ?? 0;
  const yMax =
    chart.yAxis?.max ?? Math.max(dataMaxY * 1.08, 1);

  // ── Header: title + axis range caption ──
  absText(doc, chart.title, x, y, {
    width: w,
    fontSize: 10,
    color: '#0f172a',
    ellipsis: true,
  });
  absText(
    doc,
    `X: ${xAxisLabel} · ${formatAxis(xMin)} – ${formatAxis(xMax)} ${xUnit}   Y: ${yAxisLabel} · ${formatAxis(yMin)} – ${formatAxis(yMax)} ${yUnit}`,
    x,
    y + 12,
    { width: w, fontSize: 6.5, color: '#64748b', ellipsis: true }
  );

  const legendY = y + 24;
  let lx = x;
  for (const leg of legend) {
    if (leg.kind === 'band') {
      doc.save();
      doc.rect(lx, legendY + 1, 12, 7).fillOpacity(0.35).fill(leg.color);
      doc.restore();
    } else {
      doc
        .moveTo(lx, legendY + 5)
        .lineTo(lx + 14, legendY + 5)
        .strokeColor(leg.color)
        .lineWidth(1.6)
        .stroke();
      doc.circle(lx + 7, legendY + 5, 1.8).fill(leg.color);
    }
    absText(doc, leg.label, lx + 18, legendY, {
      width: 100,
      fontSize: 7,
      color: '#64748b',
    });
    lx += 120;
  }

  const plotTop = y + 38;
  const plotH = h - 62;
  const plotLeft = x + 44;
  const plotW = w - 52;

  // Plot background
  doc.rect(plotLeft, plotTop, plotW, plotH).fill('#f8fafc');

  const toPx = (pt: { x: number; y: number }) => ({
    px: plotLeft + ((pt.x - xMin) / (xMax - xMin || 1)) * plotW,
    py: plotTop + plotH - ((pt.y - yMin) / (yMax - yMin || 1)) * plotH,
  });

  // Grid
  doc.strokeColor('#e2e8f0').lineWidth(0.4);
  for (let i = 0; i <= 4; i++) {
    const py = plotTop + (plotH * i) / 4;
    doc
      .moveTo(plotLeft, py)
      .lineTo(plotLeft + plotW, py)
      .stroke();
  }

  // Axes
  doc
    .moveTo(plotLeft, plotTop)
    .lineTo(plotLeft, plotTop + plotH)
    .lineTo(plotLeft + plotW, plotTop + plotH)
    .strokeColor('#94a3b8')
    .lineWidth(0.8)
    .stroke();

  // Y labels + unit on top of axis
  absText(doc, yUnit, x, plotTop - 1, {
    width: 40,
    align: 'right',
    fontSize: 6,
    color: '#94a3b8',
  });
  for (let i = 0; i <= 4; i++) {
    const val = yMin + ((yMax - yMin) * (4 - i)) / 4;
    const py = plotTop + (plotH * i) / 4;
    absText(doc, formatAxis(val), x, py - 3, {
      width: 40,
      align: 'right',
      fontSize: 6.5,
      color: '#64748b',
    });
  }

  // X labels
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) =>
    Math.round(xMin + (xMax - xMin) * f)
  );
  for (const t of [...new Set(xTicks)]) {
    const px = toPx({ x: t, y: yMin }).px;
    absText(doc, String(t), px - 10, plotTop + plotH + 3, {
      width: 20,
      align: 'center',
      fontSize: 6.5,
      color: '#64748b',
    });
  }
  absText(doc, xAxisLabel, plotLeft + plotW / 2 - 40, plotTop + plotH + 13, {
    width: 80,
    align: 'center',
    fontSize: 6.5,
    color: '#64748b',
  });

  // Uncertainty band
  if (series.some((s) => s.yLow != null)) {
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
    doc.path(path).fillOpacity(0.22).fill(color);
    doc.restore();
  }

  // Main line
  doc.save();
  series.forEach((s, i) => {
    const p = toPx(s);
    if (i === 0) doc.moveTo(p.px, p.py);
    else doc.lineTo(p.px, p.py);
  });
  doc.strokeColor(color).lineWidth(1.6).stroke();
  doc.restore();

  // End value callout with unit
  const last = series[series.length - 1];
  const lp = toPx(last);
  doc.circle(lp.px, lp.py, 2.5).fill(color);
  const label = `${formatAxis(last.y)} ${yUnit}`;
  const labelX = Math.min(lp.px - 28, plotLeft + plotW - 56);
  absText(doc, label, labelX, lp.py - 12, {
    width: 56,
    align: 'center',
    fontSize: 6.5,
    color,
  });

  // Pin cursor below chart — never past content bottom (prevents blank page)
  const endY = plotTop + plotH + 26;
  doc.x = MARGIN;
  doc.y = Math.min(endY, CONTENT_BOTTOM - 4);
}

function formatAxis(n: number): string {
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}k`;
  if (Math.abs(n) >= 100) return n.toFixed(0);
  if (Math.abs(n) >= 10) return n.toFixed(1);
  return n.toFixed(2);
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toUTCString().replace(/:00 GMT$/, ' UTC');
  } catch {
    return iso;
  }
}
