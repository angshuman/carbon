import PDFDocument from 'pdfkit';

const MARGIN = 42;
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_Y = PAGE_H - 28;
const CONTENT_BOTTOM = PAGE_H - 48;
const ACCENT = '#0f172a';
const ACCENT_SOFT = '#334155';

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
    distanceKm: number;
    osmUrl?: string;
    license?: string;
  }>;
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

export function buildSpeciesPdf(
  title: string,
  summary: string,
  bodyMarkdown: string,
  orgName: string,
  pkg?: SpeciesPdfPackage,
  options: SpeciesPdfOptions = {}
): PDFKit.PDFDocument {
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

  const lat = pkg?.site?.lat;
  const lng = pkg?.site?.lng;
  const radii = pkg?.site?.radiiKm || [];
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

  if (pkg?.rings?.length) {
    sectionHead(ctx, 'Concentric buffers');
    drawRingTable(ctx, pkg.rings, cats);
    drawRingBars(ctx, pkg.rings);
  }

  for (const cat of cats) {
    const rows = species.filter((s) => s.cat === cat);
    sectionHead(ctx, `${CAT_LABEL[cat]} (${rows.length})`);
    if (!rows.length) {
      para(ctx, 'None in this snapshot for the outer radius.');
      continue;
    }
    for (const s of rows.slice(0, 50)) {
      const src =
        includeSources
          ? s.sources
              .slice(0, 2)
              .map((x) => x.title)
              .join('; ')
          : '';
      bullet(
        ctx,
        `${s.canonical} (${s.className || 'taxon'}) — first at ${s.innermostKm} km · ${s.occurrenceCount} GBIF India records${src ? ` · ${src}` : ''}`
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

function sectionHead(ctx: Ctx, title: string) {
  ensureSpace(ctx, 22);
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
  for (const r of rings) {
    const barW = Math.max(4, (r.speciesCount / max) * (CONTENT_W - 90));
    ctx.doc
      .fontSize(7.5)
      .fillColor('#64748b')
      .text(`${r.radiusKm} km`, MARGIN, y, { width: 50, lineBreak: false });
    ctx.doc.roundedRect(MARGIN + 54, y, barW, 10, 2).fill(ACCENT_SOFT);
    ctx.doc
      .fontSize(7.5)
      .fillColor('#0f172a')
      .text(String(r.speciesCount), MARGIN + 58 + barW, y, {
        width: 32,
        lineBreak: false,
      });
    y += h + 4;
  }
  ctx.doc.y = y + 4;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toUTCString().replace(/:00 GMT$/, ' UTC');
  } catch {
    return iso;
  }
}
