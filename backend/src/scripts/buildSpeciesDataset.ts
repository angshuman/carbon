/**
 * Build the India threatened-species occupancy snapshot shipped with the app.
 *
 * Legal path (see research/india-endangered-species-feasibility.md):
 *   - GBIF occurrences for country=IN, CR/EN/VU, CC0 + CC BY only
 *   - IUCN category via GBIF iucnRedListCategory (not IUCN spatial data)
 *   - OSM protected-area centers via Overpass (ODbL)
 *
 * Usage: npx tsx src/scripts/buildSpeciesDataset.ts
 */
import fs from 'fs';
import path from 'path';

const UA =
  'carbon-species-dataset/1.0 (github.com/angshuman/carbon; India threatened snapshot)';
const GBIF = 'https://api.gbif.org/v1';
const OUT_DIR = path.resolve(__dirname, '../../datasets/species');
const CACHE_DIR = path.join(OUT_DIR, '.cache');
const CELL_SIZE = 0.05;
const CATEGORIES = ['CR', 'EN', 'VU'] as const;
const LICENSES = ['CC0_1_0', 'CC_BY_4_0'] as const;
const MAX_POINTS_PER_SPECIES = 2400;
const PAGE_SIZE = 300;
const CONCURRENCY = 3;
const INDIA_QUADRANTS: Array<{ lat: [number, number]; lng: [number, number] }> = [
  { lat: [6.5, 21], lng: [68, 82.5] },
  { lat: [6.5, 21], lng: [82.5, 97.5] },
  { lat: [21, 35.7], lng: [68, 82.5] },
  { lat: [21, 35.7], lng: [82.5, 97.5] },
];

type Cat = (typeof CATEGORIES)[number];

type SpeciesDraft = {
  key: number;
  name: string;
  canonical: string;
  cat: Cat;
  kingdom: string;
  className: string;
  family: string;
  occurrenceCount: number;
  sampledPoints: number;
  datasetKeys: string[];
  cells: string[];
};

type DatasetInfo = {
  key: string;
  title: string;
  license: string;
  citation?: string;
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function cellKey(lat: number, lng: number): string {
  return `${Math.floor(lat / CELL_SIZE)}:${Math.floor(lng / CELL_SIZE)}`;
}

async function fetchJson(url: string, attempt = 0): Promise<any> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(45_000),
  });
  if ((res.status === 429 || res.status >= 500) && attempt < 7) {
    const wait = Math.min(30_000, 800 * 2 ** attempt);
    console.warn(`  retry ${res.status} in ${wait}ms  ${url.slice(0, 120)}`);
    await sleep(wait);
    return fetchJson(url, attempt + 1);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${url} ${body.slice(0, 180)}`);
  }
  return res.json();
}

async function postText(url: string, body: string, attempt = 0): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `data=${encodeURIComponent(body)}`,
  });
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await sleep(2000 * 2 ** attempt);
    return postText(url, body, attempt + 1);
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${url} ${t.slice(0, 180)}`);
  }
  return res.json();
}

function occSearchUrl(params: Record<string, string | number | string[]>): string {
  const u = new URL(`${GBIF}/occurrence/search`);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(k, String(x)));
    else u.searchParams.set(k, String(v));
  }
  return u.toString();
}

const BASE_OCC: Record<string, string | string[]> = {
  country: 'IN',
  hasCoordinate: 'true',
  hasGeospatialIssue: 'false',
  occurrenceStatus: 'PRESENT',
  license: [...LICENSES],
};

async function facetSpecies(cat: Cat): Promise<Array<{ key: number; count: number }>> {
  const url = occSearchUrl({
    ...BASE_OCC,
    iucnRedListCategory: cat,
    limit: 0,
    facet: 'speciesKey',
    facetLimit: 10000,
  });
  const data = await fetchJson(url);
  const counts = (data.facets?.[0]?.counts || []) as Array<{
    name: string;
    count: number;
  }>;
  console.log(
    `  ${cat}: ${data.count} occurrences, ${counts.length} species (CC0+CC BY)`
  );
  return counts
    .map((c) => ({ key: Number(c.name), count: c.count }))
    .filter((c) => Number.isFinite(c.key));
}

async function pageOccurrences(params: Record<string, string | number | string[]>) {
  const points: Array<{ lat: number; lng: number; datasetKey: string; license: string }> =
    [];
  let name = '';
  let canonical = '';
  let kingdom = '';
  let className = '';
  let family = '';
  let offset = 0;
  while (points.length < MAX_POINTS_PER_SPECIES) {
    const data = await fetchJson(
      occSearchUrl({ ...params, limit: PAGE_SIZE, offset })
    );
    const results = (data.results || []) as Array<Record<string, unknown>>;
    if (!results.length) break;
    for (const r of results) {
      const lat = Number(r.decimalLatitude);
      const lng = Number(r.decimalLongitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (!name && typeof r.scientificName === 'string') name = r.scientificName;
      if (!canonical && typeof r.species === 'string') canonical = r.species;
      if (!kingdom && typeof r.kingdom === 'string') kingdom = r.kingdom;
      if (!className && typeof r.class === 'string') className = r.class;
      if (!family && typeof r.family === 'string') family = r.family;
      points.push({
        lat,
        lng,
        datasetKey: String(r.datasetKey || ''),
        license: String(r.license || ''),
      });
      if (points.length >= MAX_POINTS_PER_SPECIES) break;
    }
    offset += PAGE_SIZE;
    if (offset >= Number(data.count || 0) || offset >= 100_000) break;
    if (results.length < PAGE_SIZE) break;
  }
  return { points, name, canonical, kingdom, className, family };
}

async function harvestSpecies(
  key: number,
  cat: Cat,
  totalCount: number
): Promise<SpeciesDraft> {
  const common = {
    ...BASE_OCC,
    speciesKey: key,
    iucnRedListCategory: cat,
  };
  let packed: Awaited<ReturnType<typeof pageOccurrences>>;
  if (totalCount > MAX_POINTS_PER_SPECIES) {
    const chunks: Awaited<ReturnType<typeof pageOccurrences>>[] = [];
    const perQ = Math.ceil(MAX_POINTS_PER_SPECIES / INDIA_QUADRANTS.length);
    for (const q of INDIA_QUADRANTS) {
      const part = await pageOccurrences({
        ...common,
        decimalLatitude: `${q.lat[0]},${q.lat[1]}`,
        decimalLongitude: `${q.lng[0]},${q.lng[1]}`,
      });
      chunks.push({ ...part, points: part.points.slice(0, perQ) });
    }
    packed = {
      points: chunks.flatMap((c) => c.points),
      name: chunks.find((c) => c.name)?.name || '',
      canonical: chunks.find((c) => c.canonical)?.canonical || '',
      kingdom: chunks.find((c) => c.kingdom)?.kingdom || '',
      className: chunks.find((c) => c.className)?.className || '',
      family: chunks.find((c) => c.family)?.family || '',
    };
  } else {
    packed = await pageOccurrences(common);
  }

  const datasetSet = new Set<string>();
  const cellSet = new Set<string>();
  for (const p of packed.points) {
    if (p.datasetKey) datasetSet.add(p.datasetKey);
    cellSet.add(cellKey(p.lat, p.lng));
  }

  return {
    key,
    name: packed.name || packed.canonical || `taxon ${key}`,
    canonical: packed.canonical || packed.name || `taxon ${key}`,
    cat,
    kingdom: packed.kingdom || '',
    className: packed.className || '',
    family: packed.family || '',
    occurrenceCount: totalCount,
    sampledPoints: packed.points.length,
    datasetKeys: [...datasetSet],
    cells: [...cellSet],
  };
}

async function pool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<void>
): Promise<void> {
  let i = 0;
  async function worker() {
    while (true) {
      const idx = i++;
      if (idx >= items.length) return;
      await fn(items[idx], idx);
      await sleep(80);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
}

async function fetchDatasets(keys: string[]): Promise<DatasetInfo[]> {
  const out: DatasetInfo[] = [];
  await pool(keys, 2, async (key) => {
    try {
      const d = await fetchJson(`${GBIF}/dataset/${key}`);
      out.push({
        key,
        title: d.title || key,
        license: d.license || '',
        citation: d.citation?.text,
      });
    } catch (err) {
      out.push({
        key,
        title: key,
        license: 'unknown',
        citation: err instanceof Error ? err.message : String(err),
      });
    }
  });
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

type OsmPa = {
  osmType: string;
  osmId: number;
  name: string;
  kind: string;
  lat: number;
  lng: number;
  source: 'OpenStreetMap';
  license: 'ODbL-1.0';
};

async function harvestOsm(): Promise<OsmPa[]> {
  const endpoints = [
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ];
  const boxes: Array<[number, number, number, number]> = [
    [6.5, 68, 18, 80],
    [6.5, 80, 18, 90],
    [6.5, 90, 18, 97.5],
    [18, 68, 27, 80],
    [18, 80, 27, 90],
    [18, 90, 27, 97.5],
    [27, 68, 35.7, 80],
    [27, 80, 35.7, 90],
    [27, 90, 35.7, 97.5],
  ];
  const seen = new Set<string>();
  const out: OsmPa[] = [];

  for (const [s, w, n, e] of boxes) {
    const query = `[out:json][timeout:90];
(
  nwr["boundary"="protected_area"](${s},${w},${n},${e});
  nwr["boundary"="national_park"](${s},${w},${n},${e});
  nwr["leisure"="nature_reserve"](${s},${w},${n},${e});
  nwr["protect_class"](${s},${w},${n},${e});
);
out tags center;`;
    let data: any = null;
    let lastErr: unknown;
    for (const ep of endpoints) {
      try {
        console.log(`  Overpass ${s},${w},${n},${e} via ${ep}`);
        data = await postText(ep, query);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!data) {
      console.warn('  Overpass box failed:', lastErr);
      continue;
    }
    for (const el of data.elements || []) {
      const id = `${el.type}/${el.id}`;
      if (seen.has(id)) continue;
      const lat = Number(el.center?.lat ?? el.lat);
      const lng = Number(el.center?.lon ?? el.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const tags = el.tags || {};
      const name = tags.name || tags.official_name || tags.alt_name;
      if (!name) continue;
      seen.add(id);
      out.push({
        osmType: el.type,
        osmId: el.id,
        name,
        kind:
          tags.protection_title ||
          tags.protect_class ||
          tags.boundary ||
          tags.leisure ||
          'protected_area',
        lat,
        lng,
        source: 'OpenStreetMap',
        license: 'ODbL-1.0',
      });
    }
    await sleep(1500);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function main() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const progressPath = path.join(CACHE_DIR, 'species.json');
  const drafts = new Map<number, SpeciesDraft>();
  if (fs.existsSync(progressPath)) {
    const prev = JSON.parse(fs.readFileSync(progressPath, 'utf8')) as SpeciesDraft[];
    for (const d of prev) drafts.set(d.key, d);
    console.log(`Resuming with ${drafts.size} species already harvested`);
  }

  const jobs: Array<{ key: number; cat: Cat; count: number }> = [];
  for (const cat of CATEGORIES) {
    const list = await facetSpecies(cat);
    for (const s of list) {
      if (!drafts.has(s.key)) jobs.push({ key: s.key, cat, count: s.count });
    }
  }
  console.log(`Harvesting occurrences for ${jobs.length} species…`);

  let done = 0;
  await pool(jobs, CONCURRENCY, async (job) => {
    try {
      const draft = await harvestSpecies(job.key, job.cat, job.count);
      drafts.set(job.key, draft);
    } catch (err) {
      console.warn(`  fail species ${job.key}:`, err instanceof Error ? err.message : err);
    }
    done += 1;
    if (done % 15 === 0 || done === jobs.length) {
      fs.writeFileSync(
        progressPath,
        JSON.stringify([...drafts.values()], null, 0)
      );
      console.log(`  ${done}/${jobs.length} species (${drafts.size} stored)`);
    }
  });
  fs.writeFileSync(progressPath, JSON.stringify([...drafts.values()], null, 0));

  const species = [...drafts.values()].sort((a, b) => {
    const order = { CR: 0, EN: 1, VU: 2 };
    return order[a.cat] - order[b.cat] || a.canonical.localeCompare(b.canonical);
  });

  const grid: Record<string, number[]> = {};
  const datasetKeys = new Set<string>();
  species.forEach((s, idx) => {
    for (const c of s.cells) {
      if (!grid[c]) grid[c] = [];
      grid[c].push(idx);
    }
    s.datasetKeys.forEach((k) => datasetKeys.add(k));
  });

  console.log(`Fetching metadata for ${datasetKeys.size} GBIF datasets…`);
  const datasets = await fetchDatasets([...datasetKeys]);

  console.log('Harvesting OSM protected-area centers…');
  let protectedAreas: OsmPa[] = [];
  try {
    protectedAreas = await harvestOsm();
    console.log(`  ${protectedAreas.length} named OSM protected sites`);
  } catch (err) {
    console.warn('OSM harvest failed:', err instanceof Error ? err.message : err);
  }

  const builtAt = new Date().toISOString();
  const meta = {
    version: builtAt.slice(0, 10),
    builtAt,
    country: 'IN',
    cellSizeDeg: CELL_SIZE,
    categories: [...CATEGORIES],
    licensesIncluded: [...LICENSES],
    licensesExcluded: ['CC_BY_NC_4_0'],
    query: {
      country: 'IN',
      hasCoordinate: true,
      hasGeospatialIssue: false,
      occurrenceStatus: 'PRESENT',
      iucnRedListCategory: [...CATEGORIES],
    },
    counts: {
      species: species.length,
      sampledPoints: species.reduce((n, s) => n + s.sampledPoints, 0),
      occurrenceCountReported: species.reduce((n, s) => n + s.occurrenceCount, 0),
      cells: Object.keys(grid).length,
      datasets: datasets.length,
      protectedAreas: protectedAreas.length,
    },
    sources: [
      {
        name: 'GBIF — Global Biodiversity Information Facility',
        url: 'https://www.gbif.org/',
        license: 'CC0 / CC BY 4.0 (record-level; NC records excluded)',
        role: 'Threatened species occurrence points for India',
        citation: `GBIF.org (${builtAt.slice(0, 10)}) GBIF Occurrence Search. Country=IN, IUCN CR/EN/VU, CC0+CC BY, hasCoordinate, no geospatial issues.`,
      },
      {
        name: 'IUCN Red List categories (named taxa only)',
        url: 'https://www.iucnredlist.org/',
        license:
          'IUCN allows unrestricted use of Red List Categories associated with named taxa. Spatial range data are not used.',
        role: 'CR / EN / VU labels via GBIF iucnRedListCategory',
      },
      {
        name: 'OpenStreetMap',
        url: 'https://www.openstreetmap.org/copyright',
        license: 'ODbL 1.0',
        role: 'Named protected-area centers in India (not WDPA)',
        citation: '© OpenStreetMap contributors',
      },
    ],
    disclaimer:
      'Occurrence-based screening, not IUCN range maps, WDPA, or IBAT. Absence of records is not absence of species. Sampling is biased (birds via eBird dominate). Not for IFC PS6 / World Bank ESS6 / TNFD official screening.',
  };

  const speciesOut = species.map((s) => ({
    key: s.key,
    name: s.name,
    canonical: s.canonical,
    cat: s.cat,
    kingdom: s.kingdom,
    className: s.className,
    family: s.family,
    occurrenceCount: s.occurrenceCount,
    sampledPoints: s.sampledPoints,
    datasetKeys: s.datasetKeys,
  }));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'meta.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'species.json'), JSON.stringify(speciesOut));
  fs.writeFileSync(
    path.join(OUT_DIR, 'grid.json'),
    JSON.stringify({ cellSizeDeg: CELL_SIZE, cells: grid })
  );
  fs.writeFileSync(path.join(OUT_DIR, 'datasets.json'), JSON.stringify(datasets, null, 2));
  fs.writeFileSync(
    path.join(OUT_DIR, 'protected_areas.json'),
    JSON.stringify(protectedAreas)
  );

  const readme = `# India threatened-species snapshot

Built ${builtAt}.

- Country: India (GBIF country=IN)
- Categories: CR, EN, VU
- Licenses included: CC0, CC BY 4.0 (CC BY-NC excluded)
- Cell size: ${CELL_SIZE}° (~5.5 km)
- Species: ${species.length}
- Occupied cells: ${Object.keys(grid).length}
- GBIF datasets: ${datasets.length}
- OSM protected sites: ${protectedAreas.length}

Do not add IUCN range shapefiles, WDPA, or KBA polygons to this folder.
See \`research/india-endangered-species-feasibility.md\`.
`;
  fs.writeFileSync(path.join(OUT_DIR, 'README.md'), readme);
  console.log('Wrote', OUT_DIR);
  console.log(JSON.stringify(meta.counts, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
