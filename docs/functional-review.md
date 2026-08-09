# Functional Review & Product Roadmap

**Product:** Carbon Capture Estimator  
**Date:** 2026-08-09  
**Purpose:** Multi-agent review of the current platform (what works, what’s missing, and what is high-value next) from three perspectives: environmental science, software engineering, and report buyer/customer. Outputs a prioritized roadmap, including capabilities **beyond** the current stack where they clearly add value.

---

## 1. Executive summary

The application today is a **credible multi-tenant screening platform** for two product paths:

| Product | What it does well |
|--------|-------------------|
| **Ground / land carbon** | AOI → live GEE land-cover ID → sequestration estimate (mosaic-aware) → human review/adjust → client-grade report package + PDF + agent audit logs |
| **Reforestation / offset planting** | Plantable land from cover classes → climate/species fit + survival → stocking limits → growth×survival yearly carbon → workplan + PDF + live SSE agent logs |

It is **not** yet a carbon-credit issuance system, an MRV field platform, or a full GHG inventory tool. That is honest and correct for v1—but buyers, auditors, and field partners will immediately ask for gaps that this review surfaces.

**Highest-value themes (across all three agents):**

1. **Net climate truth** — CH₄/N₂O, net GHG, permanence, additionality, leakage (not only soil C burial or plantation growth).
2. **Credible uncertainty & baselines** — before/after, comparison to business-as-usual, scenario comparison, and explicit confidence.
3. **Portfolio & decision UX** — multi-site ranking, export packs for boards/investors, shared review workflows.
4. **MRV path** — ground plots, survival re-measure, versioned re-runs against the same AOI over time.
5. **Engineering hardening** — tests, job queues for long GEE/LLM runs, observability, geo performance, data lineage.

---

## 2. Current product inventory (as-built)

### 2.1 Platform foundations

- Multi-tenant **organizations**, JWT auth, roles (`owner` / `admin` / `analyst` / `viewer`)
- **License** model (status, tier, seats, feature flags: regions, reports, GEE, AI, PDF)
- Docker Compose stack (Mongo + API + Next.js)
- Live **Google Earth Engine** when configured; OpenAI for narrative reports

### 2.2 Ground analysis (Product 1)

- Map draw / GeoJSON / geocode → **Region** AOI
- **Dynamic World–based land cover** → primary type + mosaic fractions (wetland, forest, grassland, cropland, built, water, bare…)
- Land-type **registry** with literature rates (wetland subtypes, forest, grassland, cropland)
- Calculation agent with **reasoning trace** + optional **SSE live logs**
- Mid-flow **review**: adjust numbers with justification, recompute, approve
- **Section A** current carbon + **Section B** reforestation conversion potential
- Client **report package**: site coords, classified map, true-color, area breakdown, charts, computation steps, caveats, checklist, PDF

### 2.3 Reforestation (Product 2)

- Project AOI (draw or link region)
- Plantable ha by class with **exclusions** (built / open water; wetland excluded for dryland species)
- Climate zone + **species fit / survival scoring** and dual suggestions
- Stocking vs max density; coverage / tree overrides
- **Growth × survival yearly projection** (annual + cumulative charts)
- Phased workplan; agent audit log; multi-page PDF (layout recently hardened)

### 2.4 Explicit non-capabilities today (important for buyers)

| Missing | Why it matters |
|---------|----------------|
| Net GHG (CH₄, N₂O, albedo) | Wetlands & some soils can be net warming despite C burial |
| Project baseline / additionality | Credit pathways and investor DD require “vs without project” |
| Leakage & permanence scoring | Standard credit and corporate claim hygiene |
| Field MRV / plot data | Screening stays screening without ground truth loop |
| Historical time series / change detection | “What changed since last year?” |
| Soil type, elevation, rainfall, fire risk layers | Survival and species reality beyond climate zone |
| Species nursery / cost / CAPEX–OPEX | Buyers fund *projects*, not only tCO₂e |
| Portfolio multi-AOI comparison | Real orgs pick among 10–100 parcels |
| Collaboration (comments, share links, approval gates) | Multiple stakeholders per deal |
| Automated tests & async job system | Reliability at commercial load |
| Standards-mapped outputs (VM0047, ARR, etc.) | Path toward credit-grade packaging |

---

## 3. Multi-agent review

### 3.1 Environmental expert

**What is already sound**

- Not assuming “everything is wetland”: cover detection first is the right scientific posture.
- Separating **current stock/flux (Section A)** from **conversion opportunity (Section B)** avoids double-counting narratives.
- Plantable exclusions (built, open water, dryland-on-wetland) prevent physically absurd stocking.
- Species climate fit + establishment survival + growth ramp is much better than flat `rate × ha × years`.
- Screening disclaimers and caveats are present in reports—keep them unmissable.

**High-value scientific upgrades**

| Priority | Modification | Rationale |
|----------|--------------|-----------|
| **P0** | **Net GHG module** for wetlands & organic soils | Report CH₄ (and N₂O where relevant) as separate terms; show **net CO₂e** under 20- and 100-year GWP. Many buyers still treat “soil C burial” as climate benefit; that can mislead. |
| **P0** | **Baseline & additionality framing** | For every estimate: (1) status quo trajectory, (2) project trajectory, (3) delta. Even a transparent *screening baseline* (e.g. continued cropland degradation or deferred planting) is better than none. |
| **P0** | **Permanence & disturbance risk** | Fire, drought, grazing, land-tenure risk scores by region climate + land use; reverse-risk adjusted cumulative carbon (“buffer pool” style). |
| **P1** | **Soil & hydrology layers** | SoilGrids / local soil maps, elevation, slope, drainage class—gate mangrove vs dryland and survival adjustments. |
| **P1** | **Leakage heuristics** | If cropland is converted, flag possible displacement of production; if forest enrichment, flag extraction pressure. |
| **P1** | **Uncertainty as first-class** | Monte Carlo or at least scenario bands (low/mid/high survival × rate × plantable share); display probability-style ranges in KPIs and charts. |
| **P1** | **Indigenous / local species packs** | Expand catalog beyond generic teak/eucalyptus; regional lists with invasive-species warnings (eucalyptus water use, monoculture risk already noted—make it blocking when biodiversity product selected). |
| **P2** | **Blue carbon depth** | Tidal extent, salinity proxies, mangrove zonation—not just Dynamic World flooded_vegetation. |
| **P2** | **Biomass allometrics path** | Optional tree-level or stand table path (DBH growth) for reforestation once field data exists—upgrade from ha-based rates. |
| **P2** | **Time-series GEE** | Multi-year mode class / NDVI trend: degradation vs recovery signal for additionality narrative. |

**Environmental red lines (do not remove)**

- Never present screening output as verified credits.
- Never plant dryland commercial species on wetland without explicit mangrove/restoration mode.
- Always surface methane uncertainty on wetland-dominant AOIs.

---

### 3.2 Software engineer

**What is already sound**

- Clear monorepo split (Express + Next), multi-tenant models, license middleware.
- Agent traces with SSE streaming—good UX for long GEE/LLM work.
- Structured **report packages** (not only markdown) enable consistent PDF/UI.
- Land-type registry is extensible; reforestation growth model is isolated and testable.
- Review gate on calculations is the right product control point.

**High-value engineering upgrades**

| Priority | Modification | Rationale |
|----------|--------------|-----------|
| **P0** | **Async job queue** (BullMQ/Redis or cloud tasks) | GEE + multi-agent + imagery can exceed HTTP timeouts; jobs with status polling / SSE reconnect avoid flaky UX at scale. |
| **P0** | **Automated tests** | Unit tests for growth projection, plantable math, land-cover partition; API contract tests; golden PDF fixtures for regression of layout. |
| **P0** | **Provenance schema** | Immutable `methodVersion`, rate table version, GEE asset IDs, model params hashed into every calculation/report—audit and legal DD need this. |
| **P1** | **Geo pipeline upgrades** | True spatial plantable masks (raster export), not only area-weighted fractions; store simplified mask GeoJSON for maps. |
| **P1** | **Observability** | Structured logs, OpenTelemetry traces, GEE/LLM cost & latency metrics, per-org quotas. |
| **P1** | **Object storage for imagery** | Persist classified maps / thumbs in S3/GCS rather than only base64 on documents (Mongo size + re-download). |
| **P1** | **API versioning & OpenAPI** | External partners and future mobile clients need stable contracts. |
| **P1** | **Frontend design system** | Shared chart, table, KPI, audit-log components between ground reports and reforestation (currently duplicated logic). |
| **P2** | **Offline-capable field app API** | Sync plots/photos later—design API now even if UI is later. |
| **P2** | **Multi-region / multi-project batch** | Queue analysis over portfolio CSV of AOIs. |
| **P2** | **RBAC fine-graining** | Approver role distinct from analyst; report “publish” state machine. |
| **P2** | **i18n + unit preferences** | ha vs acres, t vs short tons, language packs for non-English clients. |

**Tech debt / risks to address early**

- Long-running routes still request-bound; production will hit reverse-proxy timeouts.
- Large report packages with embedded imagery may bloat Mongo documents.
- Limited automated tests → regressions on PDF layout and carbon math are expensive.
- README still partially describes older “wetland-first mock GEE” story; docs should match dual-product live GEE reality.

---

### 3.3 Customer / report buyer

Personas: corporate sustainability lead, project developer, land aggregator, consultant preparing a board pack, ESG-conscious investor doing screening DD.

**What they already get**

- Fast map-to-number story without GIS staff.
- Visual land-cover map + coordinates (trust & auditability).
- Dual product language: “what is sequestering now” vs “what can we plant.”
- Live agent logs + stored audit trail (procurement / audit friendliness).
- PDF they can attach to email (critical).

**What they ask for next (voice of customer)**

| Priority | Modification | Customer value |
|----------|--------------|----------------|
| **P0** | **One-page executive brief** | Separate 1-pager PDF: KPIs, map thumbnail, red flags, “what to do next”—boards don’t read 12-page packs. |
| **P0** | **Portfolio dashboard** | Rank parcels by plantable ha, $/tCO₂e (if cost entered), risk flags, readiness. |
| **P0** | **Scenario compare** | “70% coverage teak vs 50% mixed native”—side-by-side cumulative carbon and survival. |
| **P1** | **Cost & carbon unit economics** | Seedling cost, labor, land cost optional inputs → estimated **\$ / tCO₂e** and budget phasing. |
| **P1** | **Shareable review links** | Time-boxed view-only link for external counsel / landowner without full seat. |
| **P1** | **Comment & approval workflow** | Analyst proposes → owner approves → report frozen version. |
| **P1** | **Export pack** | ZIP: PDF + GeoJSON + CSV of yearly carbon + agent log JSON. |
| **P1** | **Comparability to peers** | “This parcel vs regional median plantable fraction” (anonymized benchmarks later). |
| **P2** | **Integration exports** | Push summary to Salesforce / Notion / email drip; webhook on report ready. |
| **P2** | **Branded white-label PDF** | Org logo, colors, disclaimer footer for consultancies. |
| **P2** | **Credit-path readiness score** | Traffic-light: data gaps vs Verra ARR / VM0047 style checklists (educational, not certification). |

**Trust signals customers notice**

- Method version + date stamped on every page.
- Clear “screening vs credit-grade” badge (already partly present—make it louder).
- Ability to re-run the same AOI and **diff** results (data or method change).

---

## 4. Cross-cutting gap matrix

| Capability | Env expert | Engineer | Customer | Priority | Depends on |
|------------|:----------:|:--------:|:--------:|:--------:|------------|
| Net GHG (CH₄/N₂O) | ★★★ | ★★ | ★★★ | **P0** | Literature factors + land class |
| Baseline / additionality delta | ★★★ | ★★ | ★★★ | **P0** | Scenario engine |
| Growth×survival charts (done) | ★★ | ★★ | ★★★ | Done | — |
| Plantable exclusions (done) | ★★★ | ★★ | ★★ | Done | — |
| Async jobs | ★ | ★★★ | ★★ | **P0** | Queue infra |
| Tests + method versioning | ★★ | ★★★ | ★★ | **P0** | CI |
| Portfolio ranking | ★★ | ★★ | ★★★ | **P0** | Multi-project API |
| Spatial plantable mask | ★★★ | ★★★ | ★★ | **P1** | GEE export |
| Cost / \$ per tCO₂e | ★ | ★★ | ★★★ | **P1** | Cost model |
| Scenario compare | ★★ | ★★ | ★★★ | **P1** | Plan variants |
| Field MRV / plots | ★★★ | ★★★ | ★★ | **P1–P2** | Mobile/API |
| Soil/climate layers | ★★★ | ★★ | ★★ | **P1** | External data |
| Share links / approvals | ★ | ★★ | ★★★ | **P1** | Auth model |
| Standards checklist | ★★ | ★ | ★★★ | **P2** | Content |
| Allometrics / inventory | ★★★ | ★★ | ★ | **P2** | Field data |

---

## 5. Recommended roadmap

Phasing assumes continued dual-product focus (ground + reforestation) and **screening-first** positioning, with a clear ladder toward MRV/credit readiness.

### Phase 0 — Stabilize & trust (4–6 weeks)

**Goal:** Production-credible screening; no silent math/PDF regressions.

| Work item | Owner lens | Outcome |
|-----------|------------|---------|
| Method versioning on calculations, plans, reports | Eng + Env | Every artifact cites `methodVersion`, rate pack, GEE window |
| Unit tests: plantable, growth projection, land-cover partition | Eng | CI gate on math |
| Golden PDF smoke tests (layout non-overlap, charts present) | Eng | PDF regressions caught |
| Async analysis jobs + reconnectable log stream | Eng | Long GEE runs reliable |
| Net GHG **disclaimer + optional CH₄ factor table** for wetland-heavy AOIs | Env | Even simple factor × wet area is a trust upgrade |
| One-page executive PDF template (both products) | Customer | Board-ready deliverable |
| Docs: refresh README to match dual products + growth model | Eng | Onboarding accuracy |

**Exit criteria:** Re-run demo AOI and reforestation project in CI-like script; PDF + API contract green; method version visible in UI.

---

### Phase 1 — Decision quality (6–10 weeks)

**Goal:** Help customers **choose** among options and parcels, not only analyze one.

| Work item | Outcome |
|-----------|---------|
| **Baseline vs project** trajectories on both products | Delta cumulative carbon chart |
| **Scenario compare** (A/B species, coverage, survival stress) | Side-by-side table + dual curves |
| **Portfolio dashboard** | Sort/filter projects & regions by plantable ha, mean tCO₂e/yr, risk flags |
| **Cost inputs** → \$/tCO₂e screening | Finance-friendly KPI |
| Permanence / disturbance risk scorecard | Traffic lights on report |
| Spatial plantable mask (GEE) + map overlay in UI | “Where exactly to plant” |
| Export pack (PDF + GeoJSON + CSV yearly + JSON audit) | Due diligence package |
| Shared frontend chart/KPI components | Consistency, less drift |

**Exit criteria:** Customer can compare two planting plans on one project and export a pack; portfolio lists ≥ N projects with comparable KPIs.

---

### Phase 2 — MRV ladder & collaboration (8–12 weeks)

**Goal:** Close the loop from screening → field → updated projection.

| Work item | Outcome |
|-----------|---------|
| Plot / survival observation API + simple field form UI | Re-measure survival at 6/12/24 months |
| Recalibrate growth model with observed survival | Updated cumulative curve |
| Change detection (optional multi-date GEE) | Degradation / canopy gain narrative |
| Approval workflow + shareable view links | Multi-stakeholder deals |
| White-label PDF branding | Consultancy channel |
| Credit-path **readiness checklist** (educational) | “What’s missing for ARR/VM-style” |
| Soil / climate / fire risk data layers | Better species & survival |

**Exit criteria:** A project can show “planned vs observed survival” and regenerate carbon with observed parameters.

---

### Phase 3 — Scale & ecosystem (ongoing)

| Work item | Outcome |
|-----------|---------|
| Batch AOI ingest (CSV/KML portfolio) | Aggregators |
| Webhooks + CRM integrations | Ops fit |
| Partner rate packs / regional scientific modules | Market expansion |
| Deeper blue carbon & peat modules | High-value ecosystems |
| Optional allometric inventory mode | Higher rigor tier (paid) |
| Benchmarks (anonymized cohort stats) | “How does my parcel compare?” |

---

## 6. Suggested feature specs (high value, concrete)

### 6.1 Net GHG panel (ground analysis)

**Inputs:** wet area fractions, optional climate zone, literature CH₄ factors by wetland subtype.  
**Outputs:** soil C burial CO₂e, CH₄ CO₂e (GWP20/GWP100), **net**, large caveat if factors uncertain.  
**UI:** KPI row + computation step + PDF section “Net climate forcing (screening)”.

### 6.2 Baseline vs project (reforestation)

**Baseline options:** (a) no planting, (b) continued current cover flux from Section A if region linked.  
**Project:** existing growth×survival timeline.  
**Chart:** cumulative project, cumulative baseline, **delta shaded**.  
**Copy:** “Additional sequestration attributable to planting (screening additionality proxy—not a methodology claim).”

### 6.3 Scenario compare

Store `planVariants[]` on reforestation project: name, coverage, mix, survival override.  
Run action agent per variant (or pure compute if requirements fixed).  
UI: select 2–3 variants; overlay cumulative curves; export comparison table.

### 6.4 Portfolio rank

API: aggregate regions/calculations/reforestation into `PortfolioItem` DTOs.  
UI: table with plantable ha, readiness, mean tCO₂e/yr, risk flags, last run date.  
Actions: multi-select export, batch re-run (Phase 3).

### 6.5 Cost & unit economics

Optional fields: land \$/ha, seedling \$/tree, labor \$/ha, maintenance \$/ha/yr.  
Compute total program cost and **\$ / tCO₂e** using cumulative at horizon (and at year 5 for cash-sensitive buyers).

---

## 7. What *not* to prioritize early

| Tempting idea | Why defer |
|---------------|-----------|
| Full Verra/Gold Standard automation | Legal/methodology liability; years of validation work |
| Real-time satellite tasking | Cost and ops complexity vs Dynamic World sufficiency for screening |
| Token marketplace / on-chain credits | Distracts from core trust & science |
| Fully autonomous “AI plants the forest” | Liability; keep human review gates |
| Replacing GEE with pure vision LLM maps | Worse accuracy; keep RS primary, LLM for narrative |

---

## 8. Success metrics

| Metric | Phase 0 | Phase 1 | Phase 2 |
|--------|---------|---------|---------|
| Time AOI → first useful PDF | < 5 min | < 5 min | < 5 min + field update path |
| PDF layout defect rate | 0 critical overlaps | 0 | 0 |
| % reports with methodVersion | 100% | 100% | 100% |
| Wetland reports showing net GHG panel | ≥ 80% | 100% | 100% |
| Projects with ≥1 scenario compare | — | ≥ 30% active | ≥ 50% |
| Re-runs with observed survival | — | — | ≥ 20% of aged projects |
| Customer “would share with board” (qual) | Baseline | + | ++ |

---

## 9. Dependency sketch

```text
Phase 0: methodVersion + tests + jobs + CH₄ factors + exec PDF
              │
              ▼
Phase 1: baseline/delta + scenarios + portfolio + cost + spatial mask
              │
              ▼
Phase 2: field MRV + approvals + readiness checklist + soils/fire
              │
              ▼
Phase 3: batch, integrations, benchmarks, deeper ecosystems
```

---

## 10. Synthesis: top 10 modifications to fund first

1. **Method versioning + automated tests** (trust foundation).  
2. **Async jobs** for analysis/report generation.  
3. **Net GHG / CH₄ panel** on wetland-heavy ground reports.  
4. **Baseline vs project delta** on reforestation carbon charts.  
5. **One-page executive PDF** for both products.  
6. **Scenario compare** (species/coverage/survival).  
7. **Portfolio dashboard** across AOIs/projects.  
8. **Spatial plantable mask** on the map (not only fractional ha).  
9. **Cost → \$/tCO₂e** screening economics.  
10. **Field survival re-measure → re-forecast** (start of MRV ladder).

Items 1–5 are the highest ROI relative to effort and buyer trust. Items 6–10 differentiate the product from “another carbon calculator.”

---

## 11. Document control

| Field | Value |
|-------|--------|
| Status | Living roadmap |
| Audience | Product, eng, science advisors, early customers |
| Related code | `backend/src/services/*`, `frontend/src/app/*` |
| Related products | Ground analysis, Reforestation |
| Next review | After Phase 0 exit criteria or major customer pilot |

*This review reflects three lenses on the same system. Disagreements are intentional: environment pushes for scientific honesty, engineering for reliability and lineage, customers for decisions and shareable artifacts. The roadmap sequences work so that honesty and reliability land before scale features that would amplify incorrect numbers.*
