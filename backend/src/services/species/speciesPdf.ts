import PDFDocument from 'pdfkit';
import {
  fetchSiteBasemap,
  latToWorldY,
  lngToWorldX,
  metersPerPixel,
  type SiteBasemap,
} from './siteMap';
import {
  CAT_COLORS,
  CREAM,
  groupByTaxonomicClass,
  INK,
  LINE,
  PA_FILL,
  PA_STROKE,
  PAPER,
  RING_COLORS,
} from './visuals';

const MARGIN = 42;
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_Y = PAGE_H - 28;
const CONTENT_BOTTOM = PAGE_H - 48;
const ACCENT = INK;
const ACCENT_SOFT = '#5C5348';

type SpeciesPdfPackage = {
  generatedAt?: string;
  documentControl?: {
    reportType?: string;
    geography?: string;
    screeningLevel?: boolean;
    intendedUse?: string;
    notFor?: string[];
    datasetVersion?: string;
  };
  site?: {
    name?: string;
    locationLabel?: string;
    lat?: number;
    lng?: number;
    radiiKm?: number[];
  };
  rings?: Array<{
    radiusKm: number;
    speciesCount: number;
    newSpeciesCount: number;
    byCategory: { CR: number; EN: number; VU: number };
    protectedAreaCount: number;
    areaHa?: number;
  }>;
  totals?: {
    species?: number;
    CR?: number;
    EN?: number;
    VU?: number;
    protectedAreas?: number;
    cellsQueried?: number;
  };
  species?: Array<{
    canonical: string;
    cat: string;
    className?: string;
    family?: string;
    kingdom?: string;
    innermostKm: number;
    occurrenceCount: number;
    sources: Array<{ title: string; license?: string }>;
  }>;
  protectedAreas?: Array<{
    name: string;
    kind: string;
    lat?: number;
    lng?: number;
    distanceKm: number;
    osmUrl?: string;
    license?: string;
  }>;
  charts?: {
    categorySlices?: Array<{ label: string; value: number; color: string }>;
    ringBars?: Array<{ label: string; value: number; color: string }>;
  };
  sources?: Array<{
    name: string;
    url: string;
    license: string;
    role: string;
    citation?: string;
  }>;
  datasetsUsed?: Array<{ key: string; title: string; license: string }>;
  disclaimer?: string;
};

type Ctx = {
  doc: PDFKit.PDFDocument;
  page: number;
  orgName: string;
  title: string;
};

export type IucnCat = 'CR' | 'EN' | 'VU';

export type SpeciesPdfOptions = {
  categories?: IucnCat[];
  includeSources?: boolean;
  includeLegal?: boolean;
};

const CAT_LABEL: Record<IucnCat, string> = {
  CR: 'Critically Endangered',
  EN: 'Endangered',
  VU: 'Vulnerable',
};

const MUTED = '#6B6358';
const HAIR = '#E4DCD0';

const CELL_SIZE = 8;
const CELL_PAD_X = 5.5;
const CELL_PAD_Y = 3;
const CELL_GAP = 2.5;
const CELL_H = CELL_SIZE + CELL_PAD_Y * 2;
const TYPE_COL = 112;
const TYPE_GAP = 8;
const TYPE_ROW_GAP = 5;

type SpeciesRow = NonNullable<SpeciesPdfPackage['species']>[number];
type TypeGroup = { key: string; label: string; rows: SpeciesRow[] };

function groupByType(rows: SpeciesRow[]): TypeGroup[] {
  return groupByTaxonomicClass(rows);
}

function parseCats(categories?: IucnCat[]): IucnCat[] {
  const allowed: IucnCat[] = ['CR', 'EN', 'VU'];
  const picked = (categories || allowed).filter((c): c is IucnCat =>
    allowed.includes(c)
  );
  return picked.length ? picked : allowed;
}

export async function buildSpeciesPdf(
  title: string,
  summary: string,
  bodyMarkdown: string,
  orgName: string,
  pkg?: SpeciesPdfPackage,
  options: SpeciesPdfOptions = {}
): Promise<PDFKit.PDFDocument> {
  const lat = pkg?.site?.lat;
  const lng = pkg?.site?.lng;
  const radii = pkg?.site?.radiiKm || [];
  const basemap =
    lat != null && lng != null
      ? await fetchSiteBasemap({ lat, lng, radiiKm: radii })
      : null;

  const doc = new PDFDocument({
    margin: 0,
    size: 'A4',
    bufferPages: true,
    autoFirstPage: true,
    info: {
      Title: title,
      Author: orgName,
      Subject: 'India endangered-species screening report',
      Creator: 'Carbon Capture Estimator',
    },
  });
  doc.x = MARGIN;
  doc.y = MARGIN;

  const ctx: Ctx = { doc, page: 1, orgName, title };

  const location =
    pkg?.site?.locationLabel ||
    pkg?.site?.name ||
    'India threatened-species screening';

  drawCoverHeader(ctx, title, orgName, location);
  doc.y = 112;

  metaLine(
    ctx,
    [
      pkg?.generatedAt ? `Generated ${formatDate(pkg.generatedAt)}` : null,
      lat != null && lng != null
        ? `${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E`
        : null,
      radii.length ? `Radii ${radii.join('/')} km` : null,
      pkg?.documentControl?.datasetVersion
        ? `Snapshot ${pkg.documentControl.datasetVersion}`
        : null,
    ]
      .filter(Boolean)
      .join('  ·  ')
  );

  const cats = parseCats(options.categories);
  const includeSources = Boolean(options.includeSources);
  const includeLegal = Boolean(options.includeLegal);
  const allSpecies = pkg?.species || [];
  const species = allSpecies.filter((s) => cats.includes(s.cat as IucnCat));
  const countFor = (cat: IucnCat) => species.filter((s) => s.cat === cat).length;

  sectionHead(ctx, 'Summary');
  const place = pkg?.site?.locationLabel || pkg?.site?.name || 'the site';
  const outer = radii[radii.length - 1];
  const catBits = cats.map((c) => `${c} ${countFor(c)}`).join(', ');
  const short = `${species.length} threatened species (${catBits}) recorded within ${outer ?? '—'} km of ${place}. ${pkg?.protectedAreas?.length ?? pkg?.totals?.protectedAreas ?? 0} nearby protected sites.`;
  doc
    .fontSize(9)
    .fillColor('#334155')
    .text(short || bodyMarkdown.slice(0, 600), MARGIN, doc.y, {
      width: CONTENT_W,
      lineGap: 2,
    });
  doc.moveDown(0.45);

  sectionHead(ctx, 'Key metrics');
  drawKpiStrip(
    ctx,
    species.length,
    cats.map((c) => ({ cat: c, n: countFor(c) })),
    outer
  );

  if (lat != null && lng != null && radii.length) {
    sectionHead(ctx, 'Site map', 220);
    drawSiteMap(ctx, {
      lat,
      lng,
      radiiKm: radii,
      basemap,
      protectedAreas: pkg?.protectedAreas || [],
    });
  }

  const scanMin = cats.reduce((h, cat) => {
    const rows = species.filter((s) => s.cat === cat);
    const groups = groupByType(rows);
    const body = rows.length
      ? groups.reduce(
          (sum, g) => sum + typeBlockHeight(ctx.doc, g, boxInnerWidth()),
          0
        )
      : 14;
    return h + 40 + body;
  }, 24);
  sectionHead(ctx, 'Expert scan', Math.min(scanMin, CONTENT_BOTTOM - 80));
  para(
    ctx,
    'Scientific names grouped by IUCN category, then taxonomic class.'
  );
  for (const cat of cats) {
    drawCategoryTypeBox(ctx, cat, species.filter((s) => s.cat === cat));
  }

  sectionHead(ctx, 'Species list');
  drawSpeciesList(ctx, species, cats, includeSources);

  const pieSlices = cats
    .map((c) => ({
      label: `${c} · ${CAT_LABEL[c]}`,
      value: countFor(c),
      color: CAT_COLORS[c],
    }))
    .filter((s) => s.value > 0);
  if (pieSlices.length) {
    const pieH = 168 + pieSlices.length * 16 + 28;
    sectionHead(ctx, 'Threatened species by IUCN category', pieH);
    drawPieChart(ctx, pieSlices, 'taxa');
  }

  if (pkg?.rings?.length) {
    sectionHead(ctx, 'Concentric buffers');
    drawRingTable(ctx, pkg.rings, cats);
    drawRingBars(ctx, pkg.rings);
  }

  if (pkg?.protectedAreas?.length) {
    sectionHead(ctx, 'Nearby protected sites');
    for (const p of pkg.protectedAreas.slice(0, 40)) {
      bullet(ctx, `${p.name} (${p.kind}) — ${p.distanceKm} km`);
    }
  }

  if (includeSources) {
    sectionHead(ctx, 'Sources');
    if (pkg?.sources?.length) {
      for (const s of pkg.sources) {
        bullet(
          ctx,
          `${s.name} — ${s.role}. License: ${s.license}${s.url ? ` · ${s.url}` : ''}`
        );
      }
    } else {
      para(ctx, 'GBIF threatened-species occurrences and OpenStreetMap protected-site names.');
    }
    if (pkg?.datasetsUsed?.length) {
      para(
        ctx,
        `GBIF datasets in this AOI (${pkg.datasetsUsed.length}): ${pkg.datasetsUsed
          .slice(0, 12)
          .map((d) => d.title)
          .join('; ')}${pkg.datasetsUsed.length > 12 ? '…' : ''}`
      );
    }
  }

  if (includeLegal) {
    sectionHead(ctx, 'Legal notes');
    para(
      ctx,
      pkg?.disclaimer ||
        'Occurrence-based screening of GBIF threatened-species records and OSM protected-site centers. Absence of records is not absence of species.'
    );
    if (pkg?.documentControl?.notFor?.length) {
      para(ctx, `Not a substitute for: ${pkg.documentControl.notFor.join(' · ')}.`);
    }
    para(
      ctx,
      'Uses India GBIF occurrences with IUCN categories CR, EN, or VU (CC0 and CC BY only) and OSM protected-site names (ODbL). Does not use IUCN range polygons, WDPA, KBA, or IBAT.'
    );
  }

  finalizePages(ctx);
  return doc;
}

function drawCoverHeader(
  ctx: Ctx,
  title: string,
  org: string,
  subtitle: string
) {
  const { doc } = ctx;
  doc.rect(0, 0, PAGE_W, 96).fill(ACCENT);
  doc
    .fillColor('#ffffff')
    .fontSize(15)
    .text(title, MARGIN, 22, { width: CONTENT_W, height: 36, ellipsis: true });
  doc.fontSize(9).fillColor('#cbd5e1').text(org, MARGIN, 62, { width: CONTENT_W });
  doc
    .fontSize(8)
    .fillColor('#94a3b8')
    .text(subtitle, MARGIN, 76, { width: CONTENT_W, height: 12, ellipsis: true });
}

function addContentPage(ctx: Ctx) {
  ctx.doc.addPage();
  ctx.page += 1;
  ctx.doc.rect(0, 0, PAGE_W, 4).fill(ACCENT);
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
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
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
      .text(
        'India threatened-species screening · GBIF + OSM',
        MARGIN,
        FOOTER_Y,
        {
          width: CONTENT_W * 0.62,
          height: 10,
          lineBreak: false,
          ellipsis: true,
        }
      );
    doc
      .fontSize(7)
      .fillColor('#94a3b8')
      .text(`Page ${i + 1} of ${range.count}`, MARGIN + CONTENT_W * 0.62, FOOTER_Y, {
        width: CONTENT_W * 0.38,
        height: 10,
        align: 'right',
        lineBreak: false,
      });
    doc.restore();
  }
  doc.switchToPage(range.start + range.count - 1);
  doc.x = MARGIN;
  doc.y = Math.min(doc.y, CONTENT_BOTTOM);
}

function ensureSpace(ctx: Ctx, h: number) {
  if (ctx.doc.y + h > CONTENT_BOTTOM) addContentPage(ctx);
}

function sectionHead(ctx: Ctx, title: string, minBody = 0) {
  ensureSpace(ctx, 22 + minBody);
  const y = ctx.doc.y;
  ctx.doc.rect(MARGIN, y, 3, 12).fill(ACCENT_SOFT);
  ctx.doc.fontSize(11).fillColor('#0f172a').text(title, MARGIN + 8, y, {
    width: CONTENT_W - 8,
    lineBreak: false,
  });
  ctx.doc.x = MARGIN;
  ctx.doc.y = y + 16;
}

function metaLine(ctx: Ctx, text: string) {
  if (!text) return;
  ctx.doc
    .fontSize(8)
    .fillColor('#64748b')
    .text(text, MARGIN, ctx.doc.y, { width: CONTENT_W });
  ctx.doc.moveDown(0.35);
}

function para(ctx: Ctx, text: string) {
  ensureSpace(ctx, 18);
  ctx.doc
    .fontSize(8)
    .fillColor('#475569')
    .text(text, MARGIN, ctx.doc.y, { width: CONTENT_W });
  ctx.doc.moveDown(0.3);
}

function boxInnerWidth(): number {
  return CONTENT_W - 22;
}

type NameCell = { text: string; w: number };

function measureNameCells(
  doc: PDFKit.PDFDocument,
  names: string[],
  width: number
): { rows: NameCell[][]; height: number } {
  doc.font('Helvetica-Oblique').fontSize(CELL_SIZE);
  const cells: NameCell[] = names.map((text) => {
    const tw = doc.widthOfString(text);
    return { text, w: Math.min(width, Math.ceil(tw + CELL_PAD_X * 2)) };
  });
  const rows: NameCell[][] = [];
  let row: NameCell[] = [];
  let used = 0;
  for (const c of cells) {
    const extra = row.length ? CELL_GAP : 0;
    if (row.length && used + extra + c.w > width) {
      rows.push(row);
      row = [];
      used = 0;
    }
    if (row.length) used += CELL_GAP;
    row.push(c);
    used += c.w;
  }
  if (row.length) rows.push(row);
  const height = rows.length
    ? rows.length * CELL_H + (rows.length - 1) * CELL_GAP
    : 0;
  return { rows, height };
}

function typeBlockHeight(
  doc: PDFKit.PDFDocument,
  group: TypeGroup,
  width: number
): number {
  const cellW = Math.max(80, width - TYPE_COL - TYPE_GAP);
  const names = group.rows.map((s) => s.canonical);
  const { height } = measureNameCells(doc, names, cellW);
  return Math.max(CELL_H, height) + TYPE_ROW_GAP;
}

function paintCategoryPanel(
  doc: PDFKit.PDFDocument,
  y0: number,
  boxH: number,
  cat: IucnCat
) {
  const color = CAT_COLORS[cat];
  doc.save();
  doc.rect(MARGIN, y0, CONTENT_W, boxH).fill(CREAM);
  doc.rect(MARGIN, y0, 3.5, boxH).fill(color);
  doc.lineWidth(0.7).strokeColor(LINE).rect(MARGIN, y0, CONTENT_W, boxH).stroke();
  doc.restore();
}

function drawCategoryHeaderText(
  doc: PDFKit.PDFDocument,
  cat: IucnCat,
  n: number,
  y0: number,
  innerX: number,
  innerW: number,
  continued: boolean
) {
  const color = CAT_COLORS[cat];
  const label = continued ? `${CAT_LABEL[cat]}  (continued)` : CAT_LABEL[cat];
  doc
    .font('Helvetica-Bold')
    .fontSize(8)
    .fillColor(color)
    .text(cat, innerX, y0 + 8, { width: 28, lineBreak: false });
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor(INK)
    .text(label, innerX + 30, y0 + 7, {
      width: innerW - 80,
      lineBreak: false,
    });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor(MUTED)
    .text(n ? `${n} taxa` : 'none', innerX + innerW - 56, y0 + 8, {
      width: 56,
      align: 'right',
      lineBreak: false,
    });
}

function drawTypeCells(
  doc: PDFKit.PDFDocument,
  group: TypeGroup,
  x: number,
  w: number,
  y: number
): number {
  const cellW = Math.max(80, w - TYPE_COL - TYPE_GAP);
  const { rows, height } = measureNameCells(
    doc,
    group.rows.map((s) => s.canonical),
    cellW
  );
  doc
    .font('Helvetica-Bold')
    .fontSize(7)
    .fillColor(MUTED)
    .text(`${group.label.toUpperCase()}  ·  ${group.rows.length}`, x, y + CELL_PAD_Y, {
      width: TYPE_COL,
      lineBreak: false,
      ellipsis: true,
    });
  let cy = y;
  for (const row of rows) {
    let cx = x + TYPE_COL + TYPE_GAP;
    for (const cell of row) {
      doc.save();
      doc
        .lineWidth(0.55)
        .strokeColor(LINE)
        .rect(cx, cy, cell.w, CELL_H)
        .stroke();
      doc.restore();
      doc
        .font('Helvetica-Oblique')
        .fontSize(CELL_SIZE)
        .fillColor(INK)
        .text(cell.text, cx + CELL_PAD_X, cy + CELL_PAD_Y, {
          width: cell.w - CELL_PAD_X * 2,
          lineBreak: false,
          ellipsis: true,
        });
      cx += cell.w + CELL_GAP;
    }
    cy += CELL_H + CELL_GAP;
  }
  return y + Math.max(CELL_H, height) + TYPE_ROW_GAP;
}

function drawCategoryTypeBox(ctx: Ctx, cat: IucnCat, rows: SpeciesRow[]) {
  const { doc } = ctx;
  const groups = groupByType(rows);
  const headerH = 20;
  const padTop = 6;
  const padBot = 6;
  const innerX = MARGIN + 12;
  const innerW = boxInnerWidth();

  if (!rows.length) {
    const boxH = padTop + headerH + 14 + padBot;
    ensureSpace(ctx, boxH + 8);
    const y0 = doc.y;
    paintCategoryPanel(doc, y0, boxH, cat);
    drawCategoryHeaderText(doc, cat, 0, y0, innerX, innerW, false);
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text('None in this snapshot for the outer radius.', innerX, y0 + padTop + headerH, {
        width: innerW,
      });
    doc.font('Helvetica');
    doc.x = MARGIN;
    doc.y = y0 + boxH + 8;
    return;
  }

  const fullBody = groups.reduce(
    (sum, g) => sum + typeBlockHeight(doc, g, innerW),
    0
  );
  const fullBoxH = padTop + headerH + fullBody + padBot;
  const pageBody = CONTENT_BOTTOM - 28;
  if (fullBoxH <= pageBody && doc.y + fullBoxH + 8 > CONTENT_BOTTOM) {
    addContentPage(ctx);
  }

  let idx = 0;
  let continued = false;
  while (idx < groups.length) {
    const minChunk = headerH + padTop + padBot + 36;
    if (CONTENT_BOTTOM - doc.y < minChunk) addContentPage(ctx);
    const y0 = doc.y;
    const availBody = CONTENT_BOTTOM - y0 - padTop - headerH - padBot;
    let take = 0;
    let bodyH = 0;
    while (idx + take < groups.length) {
      const h = typeBlockHeight(doc, groups[idx + take], innerW);
      if (take > 0 && bodyH + h > availBody) break;
      if (take === 0 && h > availBody) {
        take = 1;
        bodyH = h;
        break;
      }
      bodyH += h;
      take += 1;
    }
    if (take === 0) {
      addContentPage(ctx);
      continue;
    }
    const boxH = padTop + headerH + bodyH + padBot;
    paintCategoryPanel(doc, y0, boxH, cat);
    drawCategoryHeaderText(doc, cat, rows.length, y0, innerX, innerW, continued);
    let y = y0 + padTop + headerH;
    for (let t = 0; t < take; t++) {
      y = drawTypeCells(doc, groups[idx + t], innerX, innerW, y);
    }
    doc.x = MARGIN;
    doc.y = y0 + boxH + 8;
    idx += take;
    continued = true;
  }
  doc.font('Helvetica');
}

function drawSpeciesList(
  ctx: Ctx,
  species: SpeciesRow[],
  cats: IucnCat[],
  includeSources: boolean
) {
  const { doc } = ctx;
  for (const cat of cats) {
    const rows = species.filter((s) => s.cat === cat);
    if (!rows.length) continue;
    const groups = groupByType(rows);
    ensureSpace(ctx, 52);
    const headY = doc.y;
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor(CAT_COLORS[cat])
      .text(cat, MARGIN, headY, { width: 22, lineBreak: false });
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(INK)
      .text(`${CAT_LABEL[cat]}  ·  ${rows.length}`, MARGIN + 24, headY, {
        width: CONTENT_W - 24,
        lineBreak: false,
      });
    const ruleY = headY + 14;
    doc
      .moveTo(MARGIN, ruleY)
      .lineTo(MARGIN + CONTENT_W, ruleY)
      .strokeColor(LINE)
      .lineWidth(0.5)
      .stroke();
    doc.y = ruleY + 8;

    for (const g of groups) {
      ensureSpace(ctx, 38);
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(MUTED)
        .text(g.label.toUpperCase(), MARGIN, doc.y, {
          width: CONTENT_W,
          lineBreak: false,
        });
      doc.y += 13;
      for (const s of g.rows.slice(0, 80)) {
        const bits = [
          `first ${s.innermostKm} km`,
          `${formatInt(s.occurrenceCount)} rec.`,
          s.family || '',
        ].filter(Boolean);
        const meta = bits.join('  ·  ');
        const src =
          includeSources && s.sources?.length
            ? s.sources
                .slice(0, 2)
                .map((x) => x.title)
                .join('; ')
            : '';
        const rowH = src ? 26 : 16;
        const pageBefore = ctx.page;
        ensureSpace(ctx, rowH + 2);
        if (ctx.page !== pageBefore) {
          doc
            .font('Helvetica')
            .fontSize(7.5)
            .fillColor(MUTED)
            .text(`${g.label.toUpperCase()}  (continued)`, MARGIN, doc.y, {
              width: CONTENT_W,
              lineBreak: false,
            });
          doc.y += 13;
        }
        const y = doc.y;
        const nameW = CONTENT_W * 0.52;
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(INK)
          .text(s.canonical, MARGIN, y, {
            width: nameW,
            lineBreak: false,
            ellipsis: true,
          });
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(MUTED)
          .text(meta, MARGIN + nameW, y + 0.5, {
            width: CONTENT_W - nameW,
            align: 'right',
            lineBreak: false,
            ellipsis: true,
          });
        if (src) {
          doc
            .font('Helvetica')
            .fontSize(7)
            .fillColor(MUTED)
            .text(src, MARGIN, y + 13, {
              width: CONTENT_W,
              lineBreak: false,
              ellipsis: true,
            });
        }
        const lineY = y + rowH - 1;
        doc
          .moveTo(MARGIN, lineY)
          .lineTo(MARGIN + CONTENT_W, lineY)
          .strokeColor(HAIR)
          .lineWidth(0.4)
          .stroke();
        doc.y = y + rowH;
      }
      if (g.rows.length > 80) {
        para(ctx, `${g.rows.length - 80} further ${g.label.toLowerCase()} omitted.`);
      }
      doc.y += 6;
    }
    doc.y += 4;
  }
  doc.font('Helvetica');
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

function drawKpiStrip(
  ctx: Ctx,
  total: number,
  cats: Array<{ cat: IucnCat; n: number }>,
  outerKm?: number
) {
  const { doc } = ctx;
  ensureSpace(ctx, 44);
  const y = doc.y;
  const h = 36;
  doc.save();
  doc.rect(MARGIN, y, CONTENT_W, h).fill(CREAM);
  doc.lineWidth(0.7).strokeColor(LINE).rect(MARGIN, y, CONTENT_W, h).stroke();
  doc.restore();
  const items: Array<{ value: string; label: string; color: string }> = [
    {
      value: String(total),
      label: outerKm != null ? `taxa · ${outerKm} km` : 'taxa',
      color: INK,
    },
    ...cats.map((c) => ({
      value: String(c.n),
      label: c.cat,
      color: CAT_COLORS[c.cat],
    })),
  ];
  const segW = CONTENT_W / items.length;
  items.forEach((it, i) => {
    const x = MARGIN + i * segW;
    if (i > 0) {
      doc
        .moveTo(x, y + 8)
        .lineTo(x, y + h - 8)
        .strokeColor(LINE)
        .lineWidth(0.5)
        .stroke();
    }
    doc
      .font('Helvetica-Bold')
      .fontSize(14)
      .fillColor(it.color)
      .text(it.value, x + 10, y + 5, {
        width: segW - 16,
        lineBreak: false,
      });
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(MUTED)
      .text(it.label, x + 10, y + 22, {
        width: segW - 16,
        lineBreak: false,
      });
  });
  doc.font('Helvetica');
  doc.x = MARGIN;
  doc.y = y + h + 10;
}

function drawRingTable(
  ctx: Ctx,
  rings: NonNullable<SpeciesPdfPackage['rings']>,
  cats: IucnCat[] = ['CR', 'EN', 'VU']
) {
  const catHead = cats.join(' / ');
  const heads: Array<[string, number]> = [
    ['Radius', 70],
    ['Species', 70],
    ['New in ring', 80],
    [catHead, 110],
    ['OSM sites', 70],
    ['Area', CONTENT_W - 400],
  ];
  ensureSpace(ctx, 16 + rings.length * 14);
  let y = ctx.doc.y;
  let x = MARGIN;
  ctx.doc.fontSize(7).fillColor('#64748b');
  for (const [label, w] of heads) {
    ctx.doc.text(label, x, y, { width: w, lineBreak: false });
    x += w;
  }
  y += 12;
  ctx.doc
    .moveTo(MARGIN, y)
    .lineTo(MARGIN + CONTENT_W, y)
    .strokeColor('#e2e8f0')
    .lineWidth(0.5)
    .stroke();
  y += 4;
  rings.forEach((r, i) => {
    if (i % 2 === 0) ctx.doc.rect(MARGIN, y - 2, CONTENT_W, 14).fill('#f8fafc');
    x = MARGIN;
    const vals = [
      `${r.radiusKm} km`,
      String(r.speciesCount),
      String(r.newSpeciesCount),
      cats.map((c) => String(r.byCategory[c] ?? 0)).join(' / '),
      String(r.protectedAreaCount),
      r.areaHa != null ? `${Math.round(r.areaHa).toLocaleString()} ha` : '—',
    ];
    ctx.doc.fontSize(8).fillColor('#0f172a');
    heads.forEach(([, w], j) => {
      ctx.doc.text(vals[j], x, y, { width: w, lineBreak: false });
      x += w;
    });
    y += 14;
  });
  ctx.doc.y = y + 6;
}

function drawRingBars(
  ctx: Ctx,
  rings: NonNullable<SpeciesPdfPackage['rings']>
) {
  const max = Math.max(...rings.map((r) => r.speciesCount), 1);
  const h = 14;
  ensureSpace(ctx, rings.length * (h + 6) + 8);
  let y = ctx.doc.y;
  rings.forEach((r, i) => {
    const barW = Math.max(4, (r.speciesCount / max) * (CONTENT_W - 90));
    const color = RING_COLORS[i] || RING_COLORS[0];
    ctx.doc
      .fontSize(7.5)
      .fillColor('#64748b')
      .text(`${r.radiusKm} km`, MARGIN, y, { width: 50, lineBreak: false });
    ctx.doc.roundedRect(MARGIN + 54, y, barW, 10, 2).fill(color);
    ctx.doc
      .fontSize(7.5)
      .fillColor(INK)
      .text(String(r.speciesCount), MARGIN + 58 + barW, y, {
        width: 32,
        lineBreak: false,
      });
    y += h + 4;
  });
  ctx.doc.y = y + 4;
}

function drawPieChart(
  ctx: Ctx,
  slices: Array<{ label: string; value: number; color: string }>,
  unit: string
) {
  const size = 168;
  const legendH = slices.length * 14;
  ensureSpace(ctx, size + legendH + 28);
  const { doc } = ctx;
  const x = MARGIN;
  const y = doc.y;
  const total = slices.reduce((s, sl) => s + sl.value, 0) || 1;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const r = size / 2 - 8;
  let angle = -Math.PI / 2;

  for (const sl of slices) {
    const sweep = (sl.value / total) * Math.PI * 2;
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
  doc.circle(cx, cy, r).lineWidth(0.8).strokeColor(INK).stroke();

  const lx = x + size + 16;
  let ly = y + 12;
  doc.fontSize(8);
  for (const sl of slices) {
    doc.rect(lx, ly, 9, 9).fill(sl.color);
    doc
      .fillColor(INK)
      .text(
        `${sl.label}: ${formatCount(sl.value)} ${unit} (${((sl.value / total) * 100).toFixed(1)}%)`,
        lx + 14,
        ly,
        { width: CONTENT_W - size - 30, lineBreak: false }
      );
    ly += 16;
  }
  doc.y = Math.max(y + size, ly) + 10;
}

function drawSiteMap(
  ctx: Ctx,
  input: {
    lat: number;
    lng: number;
    radiiKm: number[];
    basemap: SiteBasemap | null;
    protectedAreas: NonNullable<SpeciesPdfPackage['protectedAreas']>;
  }
) {
  const drawnW = CONTENT_W;
  const drawnH = input.basemap
    ? (CONTENT_W * input.basemap.mapPxH) / input.basemap.mapPxW
    : 220;
  const legendH = 18;
  ensureSpace(ctx, drawnH + legendH + 12);
  const { doc } = ctx;
  const x = MARGIN;
  const y = doc.y;
  const scale = input.basemap ? drawnW / input.basemap.mapPxW : 1;
  const cx = x + drawnW / 2;
  const cy = y + drawnH / 2;

  doc.save();
  doc.rect(x, y, drawnW, drawnH).clip();
  doc.rect(x, y, drawnW, drawnH).fill(PAPER);

  if (input.basemap) {
    for (const tile of input.basemap.tiles) {
      try {
        doc.image(tile.png, x + tile.x * scale, y + tile.y * scale, {
          width: 256 * scale,
          height: 256 * scale,
        });
      } catch {
        /* skip a bad tile */
      }
    }
  }

  const radiiAsc = [...input.radiiKm].filter((r) => r > 0).sort((a, b) => a - b);
  const radiiDesc = [...radiiAsc].reverse();
  const zoom = input.basemap?.zoom ?? 10;
  const mpp = metersPerPixel(input.lat, zoom);

  for (const rKm of radiiDesc) {
    const color = RING_COLORS[radiiAsc.indexOf(rKm)] || RING_COLORS[0];
    const rPdf = input.basemap
      ? ((rKm * 1000) / mpp) * scale
      : (rKm / Math.max(...radiiAsc, 1)) * (Math.min(drawnW, drawnH) * 0.42);
    doc.save();
    doc.circle(cx, cy, rPdf);
    doc.fillColor(color).fillOpacity(0.1).fill();
    doc.restore();
    doc.circle(cx, cy, rPdf).lineWidth(1.6).strokeColor(color).stroke();
  }

  if (input.basemap) {
    for (const p of input.protectedAreas) {
      if (p.lat == null || p.lng == null) continue;
      const px =
        x + (lngToWorldX(p.lng, input.basemap.zoom) - input.basemap.originX) * scale;
      const py =
        y + (latToWorldY(p.lat, input.basemap.zoom) - input.basemap.originY) * scale;
      if (px < x - 4 || px > x + drawnW + 4 || py < y - 4 || py > y + drawnH + 4) {
        continue;
      }
      doc.circle(px, py, 3).fillAndStroke(PA_FILL, PA_STROKE);
    }
  }

  doc.circle(cx, cy, 3.5).fill(INK);
  doc.circle(cx, cy, 5).lineWidth(1).strokeColor(CREAM).stroke();
  doc.restore();

  doc.rect(x, y, drawnW, drawnH).lineWidth(0.8).strokeColor(LINE).stroke();

  let lx = x;
  const ly = y + drawnH + 4;
  doc.fontSize(7);
  radiiAsc.forEach((rKm, i) => {
    const color = RING_COLORS[i] || RING_COLORS[0];
    doc.circle(lx + 4, ly + 5, 3.5).fill(color);
    const label = `${rKm} km`;
    doc.fillColor(INK).text(label, lx + 10, ly, {
      width: 48,
      lineBreak: false,
    });
    lx += 62;
  });
  doc.circle(lx + 4, ly + 5, 3).fillAndStroke(PA_FILL, PA_STROKE);
  doc.fillColor(INK).text('OSM protected sites', lx + 10, ly, {
    width: 110,
    lineBreak: false,
  });
  doc
    .fontSize(6.5)
    .fillColor('#6B6358')
    .text('Basemap © OpenStreetMap', x + drawnW - 120, ly, {
      width: 120,
      align: 'right',
      lineBreak: false,
    });

  doc.y = y + drawnH + legendH + 6;
}

function formatCount(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function formatInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toUTCString().replace(/:00 GMT$/, ' UTC');
  } catch {
    return iso;
  }
}
