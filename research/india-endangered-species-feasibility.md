# India endangered-species screening: feasibility study

**Date:** 2026-12-09  
**Scope:** India only. Point + two or three radii. Built-in dataset. Sources stored on every record and shown on every report.  
**Verdict:** **Feasible now**, as an **occurrence-based proximity screening** product. It is **not** a legal or technical substitute for IBAT / IUCN range maps / World Bank ESS6 reports.

---

## 1. Executive summary

The expensive “World Bank-style” biodiversity reports are not IUCN’s public website. They are **IBAT** (Integrated Biodiversity Assessment Tool) products sold by the IUCN–BirdLife–CI–UNEP-WCMC alliance. A single-site IBAT proximity report is about **USD 750**; a species report about **USD 1,500**; GIS downloads start at **USD 1,000**; Enterprise GIS is **USD 25,000**.

IUCN Red List **spatial data** (range polygons) and the **Red List API** are free only for **non-commercial** conservation, education, and research. Commercial use, including any for-profit product or revenue-generating service, must go through IBAT. Redistribution of IUCN spatial data is forbidden. Scraping IUCN, IBAT, WDPA, or KBA sites violates their terms.

A legal India-only product **can** be built from:

| Layer | Source | License | Role in v1 |
| --- | --- | --- | --- |
| Threatened species occurrences | GBIF (India, CR/EN/VU, coordinates, no geospatial issues) | CC0 and CC BY 4.0 only | Core grid |
| IUCN category of a named taxon | GBIF `iucnRedListCategory` field | IUCN allows unrestricted use of **categories on named taxa** | CR / EN / VU labels |
| Protected-area context | OpenStreetMap `boundary=protected_area` and related tags | ODbL 1.0 | Overlay, not WDPA |
| Place names | Existing geocoder (Google / Nominatim) | Per existing app | Site title |

Live GBIF counts (2026-12-09, `country=IN`, `hasCoordinate=true`, `hasGeospatialIssue=false`):

| IUCN category | Occurrences (all licenses) | Unique species | Occurrences CC0+CC BY | Unique species CC0+CC BY |
| --- | --- | --- | --- | --- |
| CR | 41,277 | 190 | 38,434 | 161 |
| EN | 130,409 | 553 | 122,343 | 487 |
| VU | 313,713 | 566 | 297,549 | 517 |
| NT (out of v1) | 844,793 | 402 | — | — |
| EW | 165 | 10 | — | — |

**Threatened (CR+EN+VU), redistributable licenses:** about **458,000** occurrences and about **1,165** unique species. That is enough to grid-aggregate a built-in India dataset and answer “which threatened species have been recorded within 5 / 10 / 25 km of this point?”

This is **not** equivalent to IBAT. IBAT intersects **expert range maps**, WDPA, and Key Biodiversity Areas. This product intersects **observed occurrence points** (sampling-biased, incomplete, bird-heavy because of eBird). The report must say so on every page.

---

## 2. What the expensive reports actually are

### 2.1 IBAT (the commercial channel)

IBAT packages three datasets that are free for non-commercial use and paid for commercial use:

1. IUCN Red List of Threatened Species (spatial ranges + attributes)
2. World Database on Protected and Conserved Areas (WDPA / WDPCA)
3. World Database of Key Biodiversity Areas (WDKBA), including BirdLife IBAs

Typical commercial outputs:

- **Proximity report** — species, protected areas, and KBAs within buffers around a point or polygon (the product this app should resemble in *shape*, not in data).
- **PS6 / ESS6 report** — IFC Performance Standard 6 / World Bank Environmental and Social Standard 6 screening.
- **Species report**, freshwater report, multi-site, STAR / rarity-weighted richness GIS.

Indicative PAYG prices (IBAT, late 2025 / 2026): proximity **$750/site**, freshwater **$750**, PS6 & ESS6 **$1,250**, species **$1,500**, GIS download **$1,000–$5,000** by area, Enterprise **$25,000**.

World Bank project screening and many TNFD / ESRS nature disclosures are pointed at IBAT for commercial use. That is the “huge amount” market.

### 2.2 IUCN Red List — “free” with a hard commercial wall

IUCN Terms of Use (summary):

- **No commercial use** of Red List Data or derivative works without written permission.
- Commercial use includes any use by or for a for-profit entity, and any revenue-generating use by a non-profit.
- **You may not repost, redistribute, transmit, or sublicense** the data, including in derivative products.
- Spatial downloads are explicitly **non-commercial**; commercial users are sent to IBAT.
- **Exception:** IUCN “places no restrictions on use of the IUCN Red List Categories associated with each named taxonomic entity.” Showing that *Gyps bengalensis* is CR is allowed. Shipping the range shapefile is not.

The public Red List API and spatial ZIP files are therefore **unusable as a built-in commercial dataset**. Do not scrape [iucnredlist.org](https://www.iucnredlist.org/). Do not cache range polygons. Do not wrap the Red List API for customers.

### 2.3 WDPA / Protected Planet and KBAs / IBAs

Same commercial definition. Protected Planet forbids commercial use and forbids redistributing WDPA (including interactive maps that grant download access). Commercial use → IBAT.

BirdLife IBA and WDKBA: conservation / research only; commercial licensing via IBAT.

**Do not scrape or ship WDPA, WD-OECM, KBA, or IBA geometries.**

---

## 3. Legal data sources for an India commercial screening tool

### 3.1 GBIF — primary (use this)

**What it is.** Global Biodiversity Information Facility aggregates occurrence records from museums, herbaria, eBird, iNaturalist, India Biodiversity Portal, government datasets, and others.

**API (no key for search):**

- Occurrence search: `GET https://api.gbif.org/v1/occurrence/search`
- Filters used here: `country=IN`, `hasCoordinate=true`, `hasGeospatialIssue=false`, `iucnRedListCategory=CR|EN|VU`, `license=CC0_1_0&license=CC_BY_4_0`
- Facets: `facet=speciesKey&facetLimit=10000` for unique taxa
- Dataset metadata: `GET https://api.gbif.org/v1/dataset/{key}`
- Species backbone: `GET https://api.gbif.org/v1/species/{key}`

**Licenses.** GBIF only indexes CC0, CC BY 4.0, and CC BY-NC 4.0. **Exclude CC BY-NC** from a commercial product (iNaturalist research-grade is often NC). Keep CC0 and CC BY, and **attribute every constituent dataset** on the record and on the report.

**Citation.** Any derived product must cite GBIF and the underlying datasets, e.g. `GBIF.org (date) GBIF Occurrence Search` plus dataset titles. Prefer minting a GBIF download DOI when refreshing the snapshot.

**Search API limit.** Offset caps at 100,000 records per query. Category-wide EN/VU exceed that. **Page per `speciesKey`** (each taxon is under the cap).

**Harvest plan (legal, not scrape):**

1. Facet unique `speciesKey` for CR, EN, VU with the filters above.
2. For each species, page occurrences (`limit=300`) until exhausted or a per-species cap (e.g. 2,400 points). Fields: lat, lng, speciesKey, scientificName, iucnRedListCategory, datasetKey, license, year, kingdom, class, family, gbifID.
3. Bin points to a **0.05° grid** (~5.5 km). Store species indices per cell.
4. Resolve `datasetKey` → title, license, citation via the dataset API.
5. Write `meta.json` (build date, query, licenses, disclaimer), `species.json`, `grid.json`, `datasets.json`.
6. Refresh quarterly; keep the previous snapshot; bump `meta.version`.

**Do not** use GBIF as a live per-click proxy for the whole occurrence store in production. Build the snapshot into the app so reports are reproducible and attributed.

### 3.2 OpenStreetMap protected areas — secondary (use this)

**What it is.** Community-mapped national parks, wildlife sanctuaries, tiger reserves, nature reserves. Coverage in India is good for famous sites and uneven elsewhere.

**License.** ODbL 1.0. Share-alike on the database; produced works (maps/reports) need attribution: “© OpenStreetMap contributors.”

**Harvest plan (Overpass, not scrape of a ToS-blocked site):**

```
[out:json][timeout:180];
area["ISO3166-1"="IN"][admin_level=2]->.india;
(
  nwr["boundary"="protected_area"](area.india);
  nwr["boundary"="national_park"](area.india);
  nwr["leisure"="nature_reserve"](area.india);
  nwr["protect_class"](area.india);
);
out tags center;
```

If the national query times out, split India into four bounding boxes and merge. Store OSM type/id, name, designation, center (and polygon when small). Attribute ODbL on every feature and on the report.

This is **context** (“OSM-mapped protected sites whose center falls in the buffer”). It is not WDPA and must not be labelled as official PA status.

### 3.3 India Biodiversity Portal (IBP)

Open, CC-licensed, citizen + expert observations. IBP **already publishes to GBIF** (“India Biodiversity Portal publication grade dataset”). Harvesting IBP via GBIF is the right path: one license pipeline, one citation list. Direct IBP scrape is unnecessary.

### 3.4 eBird / IBP / iNaturalist via GBIF

- **eBird Observation Dataset (EOD)** — very large, typically CC BY; will dominate bird cells.
- **iNaturalist** — often CC BY-NC → **drop** for commercial redistribution.
- **IBP** — CC, already in GBIF.

No separate scrape.

### 3.5 Sources that look useful and are not usable (or not yet)

| Source | Why it is attractive | Why not in v1 | If it becomes usable |
| --- | --- | --- | --- |
| IUCN spatial shapefiles / Red List API | Expert ranges; IBAT-class product | Non-commercial; no redistribution | IBAT licence or IUCN written waiver |
| WDPA / Protected Planet / GEE `WCMC/WDPA` | Official PA polygons | Non-commercial; no redistribution | IBAT |
| WDKBA / BirdLife IBA polygons | Trigger species + site boundaries | Conservation-only; commercial via IBAT | IBAT |
| India National Red List (MoEFCC / BSI / ZSI / WII) | India-specific threat status (~11k taxa discussed in policy) | Assessment programme; **not a spatial product** | If a CC/GODL table ships, join on scientific name |
| WII / ENVIS PA PDFs and maps | Official Indian PA names | No bulk open geodata licence found | If MoEFCC/FSI release GODL GeoJSON |
| FSI forest cover | Forest, not species | Wrong layer | Optional land-cover context (app already has GEE) |
| CITES appendices | Trade status | Not ranges | Optional attribute join |
| BharatLAS / data.gov.in PA layers | India-specific GIS | Mixed licences; some NRSC **non-commercial** | Per-layer licence review only |
| GBIF CC BY-NC occurrences | Extra points (iNaturalist) | NC licence | Keep out of shipped snapshot |

### 3.6 Scraping: what we will not do

| Target | Plan |
| --- | --- |
| iucnredlist.org, Red List API keys for spatial data | **Do not scrape or cache.** Commercial → IBAT. |
| ibat-alliance.org reports or GIS | **Do not scrape.** Paid product. |
| protectedplanet.net downloads | **Do not scrape or redistribute.** |
| keybiodiversityareas.org / BirdLife Data Zone | **Do not scrape.** |
| IBP HTML pages | Unnecessary; use GBIF. |
| WII/ENVIS HTML | No open spatial licence; skip. |

“Scrape” in this study means **authorised bulk harvest via published APIs** (GBIF, Overpass) with attribution, not HTML harvesting of closed portals.

---

## 4. How a point + radii report maps onto the data

IBAT proximity reports use concentric buffers (often 1 / 10 / 50 km) around a site. This product should do the same with a **circle selector**:

1. User drops a point in India (search or click).
2. User sets two or three radii (defaults **5, 10, 25 km**; max 50 km).
3. App loads the built-in grid + OSM sites (no IUCN/IBAT call).
4. For each radius, collect grid cells whose center is within `radius + cellDiagonal/2`.
5. Union species; split into “in inner ring” vs “first seen in this ring.”
6. List OSM protected-site centers inside each ring.
7. Emit a report that always includes **sources, licenses, build date, and the occurrence-vs-range disclaimer.**

Grid cell size **0.05°** (~5.5 km at Indian latitudes) matches a 5 km inner radius without pretending metre-level precision.

---

## 5. Product architecture (fits this repo)

The app already has a product registry (`frontend/src/lib/products.ts`) and a reforestation-style “one document holds site + analysis + report” pattern. Species screening should follow that, not reuse `Region` (polygon AOI + GEE land cover).

```
ProductId: species_screening
Create:    /species/new          (circle map)
Detail:    /species/[id]         (progress log + report)
API:       /api/species
Dataset:   backend/data/species/{meta,species,grid,datasets,protected_areas}.json
```

**Selector:** dedicated circle map (Leaflet `Circle`), not the carbon polygon/rectangle `MapDraw`. Store `center {lat,lng}`, `radiiKm[]`, and a GeoJSON polygon of the **outer** ring for unified lists.

**Agent:** a scripted screening agent (same `AgentTrace` + SSE + `LiveAgentLog` as carbon/reforestation). No LLM required for the numbers. Optional narrative later if OpenAI is configured. Steps to stream:

1. Load India threatened-species snapshot and source register  
2. Confirm point is inside India  
3. Build concentric buffers  
4. Query grid for each radius  
5. Join taxonomy and IUCN categories  
6. Overlay OSM protected sites  
7. Compile dataset citations and licenses  
8. Write sourced report  

**Provenance (required):**

- Every species record: GBIF `speciesKey`, category, contributing `datasetKey`s, licenses.  
- Every grid cell: implied by those species.  
- Every PA: OSM id + ODbL.  
- Every report `package.sources[]`: snapshot version, GBIF query, dataset list, OSM extract date, disclaimer.

**India gate:** reject points outside ~6.5–35.7°N, 68.0–97.5°E.

---

## 6. Known biases and honest labelling

- **Occurrence ≠ range.** Absence of records is not absence of species.  
- **Sampling bias.** Birds (eBird) dominate; plants, freshwater fish, and invertebrates are under-recorded.  
- **Grid coarseness.** 0.05° is a screening cell, not a home range.  
- **OSM PAs** are community-mapped, not WDPA.  
- **IUCN category** is the global Red List status of the taxon, not an India National Red List status.  
- **Not for ESS6 / IFC PS6 / TNFD official screening.** Those workflows expect IBAT.

Every generated map and markdown body must carry this disclaimer plus source list.

---

## 7. Build / map plan (v1)

### 7.1 Snapshot builder

`backend/src/scripts/buildSpeciesDataset.ts`

1. GBIF facet → threatened species keys (CC0 + CC BY).  
2. Per-species occurrence paging → points.  
3. Aggregate 0.05° occupancy grid.  
4. Dataset API → titles and licenses.  
5. Overpass → India protected-area centers (split bbox on timeout).  
6. Write JSON under `backend/data/species/` with `meta.sources`.  
7. Copy `data/` into the backend Docker image.

Refresh: rerun the script; commit the new snapshot; reports store `datasetVersion` so old reports stay reproducible.

### 7.2 Runtime

Load JSON once at process start. Query is in-memory (1,165 species, tens of thousands of occupied cells). No Mongo geospatial index required for v1.

### 7.3 Later (not v1)

- GBIF download DOI instead of search harvest  
- Optional live GBIF `geoDistance` confirmation for the inner ring  
- India National Red List join when a table exists  
- IBAT as a **paid** add-on if a customer needs ESS6-grade output  
- CC BY-NC occurrences behind an “non-commercial / research org” licence flag  

---

## 8. Decision

| Question | Answer |
| --- | --- |
| Is an India endangered-species report type feasible? | **Yes.** |
| Can we legally ship IUCN range maps? | **No.** |
| Can we legally ship WDPA / KBA polygons? | **No.** |
| Can we legally ship a GBIF-derived threatened-occurrence grid + OSM PA overlay, with sources? | **Yes** (CC0 + CC BY + ODbL). |
| Is it “very much feasible” enough to build now? | **Yes** — as a screening demo with honest provenance, not an IBAT clone. |

**Proceeded to build** (same day) the snapshot, circle map, screening agent, and sourced report as product `species_screening`.

Implementation map:

| Piece | Location |
| --- | --- |
| Snapshot builder | `backend/src/scripts/buildSpeciesDataset.ts` (`npm run species:build -w backend`) |
| Shipped data | `backend/datasets/species/` |
| API | `GET/POST /api/species`, `POST /api/species/:id/screen-stream` |
| UI | `/species/new` (circle selector), `/species/[id]` (progress + report) |
| Product id | `species_screening` in `frontend/src/lib/products.ts` |
