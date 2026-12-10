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
  CAT_TINTS,
  CREAM,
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
  drawKpiRow(ctx, [
    {
      label: 'Threatened taxa',
      value: String(species.length),
      sub: `within ${outer ?? '—'} km`,
    },
    ...cats.map((c) => ({
      label: CAT_LABEL[c],
      value: String(countFor(c)),
      sub: `IUCN ${c}`,
    })),
  ]);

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

  for (const cat of cats) {
    const rows = species.filter((s) => s.cat === cat);
    drawCategoryHighlight(ctx, cat, rows);
    if (!rows.length) continue;
    const listed = rows.slice(0, 50);
    ensureSpace(ctx, 16);
    ctx.doc
      .fontSize(8)
      .fillColor('#6B6358')
      .text('Occurrence records', MARGIN, ctx.doc.y, { width: CONTENT_W });
    ctx.doc.moveDown(0.25);
    for (const s of listed) {
      const src =
        includeSources
          ? s.sources
              .slice(0, 2)
              .map((x) => x.title)
              .join('; ')
          : '';
      bullet(
        ctx,
        `${s.canonical} (${s.className || 'taxon'}) — first at ${s.innermostKm} km · ${s.occurrenceCount} GBIF India records${src ? ` · ${src}` : ''}`,
        CAT_COLORS[cat]
      );
    }
    if (rows.length > 50) {
      para(ctx, `${rows.length - 50} further ${cat} taxa omitted from this PDF.`);
    }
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

function drawCategoryHighlight(
  ctx: Ctx,
  cat: IucnCat,
  rows: NonNullable<SpeciesPdfPackage['species']>
) {
  const color = CAT_COLORS[cat];
  const tint = CAT_TINTS[cat];
  const bannerH = 44;
  ensureSpace(ctx, bannerH + 28);
  const { doc } = ctx;
  const y = doc.y;
  const kms = rows.map((s) => s.innermostKm).filter((n) => Number.isFinite(n));
  const kmLabel = kms.length
    ? `first recorded ${Math.min(...kms)}–${Math.max(...kms)} km`
    : 'none in this snapshot';

  doc.roundedRect(MARGIN, y, CONTENT_W, bannerH, 4).fillAndStroke(tint, color);
  doc.rect(MARGIN, y, 6, bannerH).fill(color);
  doc
    .fontSize(8)
    .fillColor(color)
    .text(cat, MARGIN + 14, y + 8, { width: 28, lineBreak: false });
  doc
    .fontSize(11)
    .fillColor(INK)
    .text(CAT_LABEL[cat], MARGIN + 42, y + 7, {
      width: CONTENT_W - 110,
      lineBreak: false,
    });
  doc
    .fontSize(16)
    .fillColor(INK)
    .text(String(rows.length), MARGIN + CONTENT_W - 62, y + 6, {
      width: 50,
      align: 'right',
      lineBreak: false,
    });
  doc
    .fontSize(7.5)
    .fillColor('#6B6358')
    .text(kmLabel, MARGIN + 42, y + 24, {
      width: CONTENT_W - 110,
      lineBreak: false,
    });
  doc
    .fontSize(7)
    .fillColor('#6B6358')
    .text('taxa', MARGIN + CONTENT_W - 62, y + 26, {
      width: 50,
      align: 'right',
      lineBreak: false,
    });
  doc.y = y + bannerH + 8;

  if (!rows.length) {
    para(ctx, 'None in this snapshot for the outer radius.');
    return;
  }

  const names = rows.slice(0, 50).map((s) => s.canonical);
  drawSpeciesChips(ctx, names, color, tint);
  if (rows.length > 50) {
    para(ctx, `${rows.length - 50} further names omitted from this highlight.`);
  }
}

function drawSpeciesChips(
  ctx: Ctx,
  names: string[],
  color: string,
  tint: string
) {
  const { doc } = ctx;
  const gapX = 5;
  const gapY = 5;
  const padX = 7;
  const chipH = 16;
  const maxX = MARGIN + CONTENT_W;
  doc.font('Helvetica-Oblique').fontSize(8);
  let x = MARGIN;
  let y = doc.y;

  for (const name of names) {
    let label = name;
    let textW = doc.widthOfString(label);
    let chipW = textW + padX * 2;
    if (chipW > CONTENT_W) {
      while (label.length > 4 && doc.widthOfString(`${label}…`) + padX * 2 > CONTENT_W) {
        label = label.slice(0, -1);
      }
      label = `${label}…`;
      textW = doc.widthOfString(label);
      chipW = Math.min(CONTENT_W, textW + padX * 2);
    }
    if (x > MARGIN && x + chipW > maxX) {
      x = MARGIN;
      y += chipH + gapY;
    }
    if (y + chipH > CONTENT_BOTTOM) {
      addContentPage(ctx);
      x = MARGIN;
      y = doc.y;
    }
    doc.roundedRect(x, y, chipW, chipH, 2).fillAndStroke(CREAM, color);
    doc.rect(x, y, 2.5, chipH).fill(color);
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .fillColor(INK)
      .text(label, x + padX, y + 4, {
        width: chipW - padX - 3,
        lineBreak: false,
        ellipsis: true,
      });
    doc.font('Helvetica');
    x += chipW + gapX;
  }
  doc.x = MARGIN;
  doc.y = y + chipH + 8;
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

function formatDate(iso: string): string {
  try {
    return new Date(iso).toUTCString().replace(/:00 GMT$/, ' UTC');
  } catch {
    return iso;
  }
}
