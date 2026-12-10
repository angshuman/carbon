/**
 * Build a sidecar thumbnail cache for the India species snapshot.
 *
 * Writes backend/datasets/species/media.json (keyed by GBIF species key).
 * Does not modify species.json / grid.json.
 *
 * Sources (commercial-safe only):
 *   1. Wikipedia / Wikimedia Commons taxobox image (CC0, PD, CC BY, CC BY-SA)
 *   2. GBIF occurrence media whose *media* license is CC0 or CC BY (not NC)
 *
 * Usage: npm run species:media -w backend
 */
import fs from 'fs';
import path from 'path';

const UA =
  'CarbonCaptureEstimator/1.0 (species-media; https://github.com/angshuman/carbon)';
const OUT_DIR = path.resolve(__dirname, '../../datasets/species');
const CACHE_DIR = path.join(OUT_DIR, '.cache');
const PROGRESS = path.join(CACHE_DIR, 'media-progress.json');
const OUT_FILE = path.join(OUT_DIR, 'media.json');
const SPECIES_FILE = path.join(OUT_DIR, 'species.json');
const THUMB_DIR = path.join(CACHE_DIR, 'media-thumbs');
const CONCURRENCY = 2;

type CatSpecies = {
  key: number;
  canonical: string;
  name?: string;
};

type MediaRec = {
  key: number;
  canonical: string;
  thumbUrl?: string;
  fullUrl?: string;
  license: string;
  credit?: string;
  source: 'wikimedia' | 'gbif';
  sourceUrl?: string;
  extract?: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function licenseOk(raw: string | undefined | null): boolean {
  if (!raw) return false;
  const s = raw.toLowerCase().replace(/[_-]/g, ' ');
  if (/(non commercial|noncommercial|\bnc\b)/.test(s)) return false;
  if (s.includes('fair use') || s.includes('all rights reserved')) return false;
  if (s.includes('cc0') || s.includes('public domain') || /\bpd\b/.test(s)) {
    return true;
  }
  if (s.includes('cc by')) return true;
  return false;
}

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson(url: string, attempt = 0): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await sleep(Math.min(20_000, 600 * 2 ** attempt));
      return fetchJson(url, attempt + 1);
    }
    if (res.status === 404) return null;
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

async function saveThumb(key: number, url: string): Promise<void> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'image/*' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 80) return;
    const ext = url.toLowerCase().includes('.png') ? 'png' : 'jpg';
    fs.writeFileSync(path.join(THUMB_DIR, `${key}.${ext}`), buf);
  } catch {
    /* optional disk cache */
  }
}

function fileTitleFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (!last) return null;
    const name = decodeURIComponent(last).replace(/^\d+px-/, '');
    return name;
  } catch {
    return null;
  }
}

async function commonsLicense(fileName: string): Promise<{
  license: string;
  credit?: string;
  pageUrl?: string;
  thumbUrl?: string;
  fullUrl?: string;
} | null> {
  const title = fileName.startsWith('File:') ? fileName : `File:${fileName}`;
  const url =
    'https://commons.wikimedia.org/w/api.php?' +
    new URLSearchParams({
      action: 'query',
      titles: title,
      prop: 'imageinfo',
      iiprop: 'extmetadata|url',
      iiurlwidth: '320',
      format: 'json',
      origin: '*',
    }).toString();
  const j = await fetchJson(url);
  const pages = j?.query?.pages || {};
  const page = Object.values(pages)[0] as
    | {
        imageinfo?: Array<{
          url?: string;
          thumburl?: string;
          descriptionurl?: string;
          extmetadata?: Record<string, { value?: string }>;
        }>;
      }
    | undefined;
  const info = page?.imageinfo?.[0];
  if (!info) return null;
  const meta = info.extmetadata || {};
  const license =
    meta.LicenseShortName?.value || meta.License?.value || meta.UsageTerms?.value || '';
  if (!licenseOk(license)) return null;
  const credit =
    stripHtml(meta.Artist?.value || meta.Credit?.value || meta.Attribution?.value || '') ||
    undefined;
  return {
    license: stripHtml(license),
    credit,
    pageUrl: info.descriptionurl,
    thumbUrl: info.thumburl || info.url,
    fullUrl: info.url,
  };
}

async function fromWikipedia(sp: CatSpecies): Promise<MediaRec | null> {
  const title = encodeURIComponent(sp.canonical.replace(/ /g, '_'));
  const j = await fetchJson(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${title}`
  );
  if (!j || j.type !== 'standard') return null;
  const extract = typeof j.extract === 'string' ? j.extract.trim() : '';
  const thumbSrc: string | undefined =
    j.thumbnail?.source || j.originalimage?.source;
  if (!thumbSrc) {
    if (extract.length < 40) return null;
    return {
      key: sp.key,
      canonical: sp.canonical,
      license: 'CC BY-SA 4.0',
      source: 'wikimedia',
      sourceUrl: j.content_urls?.desktop?.page,
      extract: extract.slice(0, 600),
    };
  }
  const fileName = fileTitleFromUrl(thumbSrc);
  const licensed = fileName ? await commonsLicense(fileName) : null;
  if (!licensed?.thumbUrl) {
    if (extract.length < 40) return null;
    return {
      key: sp.key,
      canonical: sp.canonical,
      license: 'CC BY-SA 4.0',
      source: 'wikimedia',
      sourceUrl: j.content_urls?.desktop?.page,
      extract: extract.slice(0, 600),
    };
  }
  return {
    key: sp.key,
    canonical: sp.canonical,
    thumbUrl: licensed.thumbUrl,
    fullUrl: licensed.fullUrl,
    license: licensed.license,
    credit: licensed.credit,
    source: 'wikimedia',
    sourceUrl: licensed.pageUrl || j.content_urls?.desktop?.page,
    extract: extract.length >= 40 ? extract.slice(0, 600) : undefined,
  };
}

async function fromGbif(sp: CatSpecies): Promise<MediaRec | null> {
  const j = await fetchJson(
    `https://api.gbif.org/v1/occurrence/search?taxonKey=${sp.key}&mediaType=StillImage&limit=40`
  );
  const results = (j?.results || []) as Array<{
    media?: Array<{
      type?: string;
      identifier?: string;
      license?: string;
      rightsHolder?: string;
      creator?: string;
      references?: string;
    }>;
  }>;
  for (const occ of results) {
    for (const m of occ.media || []) {
      if ((m.type || '').toLowerCase() !== 'stillimage' && m.type) continue;
      if (!licenseOk(m.license)) continue;
      if (!m.identifier || !/^https?:\/\//i.test(m.identifier)) continue;
      return {
        key: sp.key,
        canonical: sp.canonical,
        thumbUrl: m.identifier,
        fullUrl: m.identifier,
        license: m.license || 'CC BY 4.0',
        credit: m.rightsHolder || m.creator,
        source: 'gbif',
        sourceUrl: m.references,
      };
    }
  }
  return null;
}

async function resolveOne(sp: CatSpecies): Promise<MediaRec | null> {
  const wiki = await fromWikipedia(sp);
  if (wiki?.thumbUrl) return wiki;
  const gbif = await fromGbif(sp);
  if (gbif) {
    if (wiki?.extract && !gbif.extract) gbif.extract = wiki.extract;
    return gbif;
  }
  return wiki;
}

async function pool<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  );
}

async function main() {
  if (!fs.existsSync(SPECIES_FILE)) {
    throw new Error('species.json missing. Run npm run species:build -w backend first.');
  }
  const species = JSON.parse(fs.readFileSync(SPECIES_FILE, 'utf8')) as CatSpecies[];
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.mkdirSync(THUMB_DIR, { recursive: true });

  const byKey: Record<string, MediaRec> = fs.existsSync(PROGRESS)
    ? JSON.parse(fs.readFileSync(PROGRESS, 'utf8'))
    : {};

  const pending = species.filter((s) => !byKey[String(s.key)]);
  console.log(
    `Species ${species.length}; cached ${Object.keys(byKey).length}; todo ${pending.length}`
  );

  function writeMediaFile(partial: boolean) {
    const usable: Record<string, MediaRec> = {};
    for (const [k, rec] of Object.entries(byKey)) {
      if (rec.thumbUrl || rec.extract) usable[k] = rec;
    }
    const builtAt = new Date().toISOString();
    const out = {
      version: builtAt.slice(0, 10),
      builtAt,
      speciesFile: 'species.json',
      partial,
      byKey: usable,
      counts: {
        species: species.length,
        withThumb: Object.values(usable).filter((r) => r.thumbUrl).length,
        withExtract: Object.values(usable).filter((r) => r.extract).length,
      },
    };
    fs.writeFileSync(OUT_FILE, JSON.stringify(out));
    return out;
  }

  let done = 0;
  await pool(pending, CONCURRENCY, async (sp) => {
    const rec = await resolveOne(sp);
    if (rec) {
      byKey[String(sp.key)] = rec;
      if (rec.thumbUrl && process.env.SPECIES_MEDIA_SAVE_THUMBS === '1') {
        await saveThumb(sp.key, rec.thumbUrl);
      }
    } else {
      byKey[String(sp.key)] = {
        key: sp.key,
        canonical: sp.canonical,
        license: '',
        source: 'wikimedia',
      };
    }
    done += 1;
    if (done % 20 === 0 || done === pending.length) {
      fs.writeFileSync(PROGRESS, JSON.stringify(byKey));
      const out = writeMediaFile(done < pending.length);
      console.log(
        `  ${done}/${pending.length}  thumbs ${out.counts.withThumb} extracts ${out.counts.withExtract}`
      );
    }
    await sleep(80);
  });

  const out = writeMediaFile(false);
  fs.writeFileSync(PROGRESS, JSON.stringify(byKey));

  const metaPath = path.join(OUT_DIR, 'meta.json');
  if (fs.existsSync(metaPath)) {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<
      string,
      unknown
    >;
    meta.mediaFile = 'media.json';
    meta.media = out.counts;
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  }

  console.log(
    `Wrote ${OUT_FILE}  thumbs=${out.counts.withThumb} extracts=${out.counts.withExtract}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
