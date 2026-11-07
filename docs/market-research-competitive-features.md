# Market Research: Competitive Landscape & Feature Gaps

**Product:** Carbon Capture Estimator (ground carbon screening + reforestation planning)  
**Date:** 2026-08-10  
**Purpose:** Compare similar commercial and “nature tech” applications; list functionalities they offer that we largely do not; prioritize **high-value** features for our roadmap.  
**Audience:** Product, engineering, go-to-market  

---

## 1. Executive summary

### What we are

A **screening-level, multi-tenant SaaS** that helps organizations:

1. **Ground / land carbon** — draw or import an AOI → live GEE land-cover ID → literature-based sequestration estimate → human review → client report + PDF + agent audit logs  
2. **Reforestation / planting** — plantable land, species/climate fit, stocking limits, growth×survival carbon, workplan + PDF  

Explicitly **not** (today): carbon credit issuance, full corporate GHG inventory (Scope 1–3), or continuous field MRV.

### Competitive set (simplified)

| Cluster | Examples | Primary job-to-be-done |
|--------|----------|------------------------|
| **A. Forest / NBS carbon intelligence & credit markets** | Pachama, Sylvera, NCX, BeZero (ratings), Carbon Direct | Score projects, buy/sell credits, MMRV for markets |
| **B. Nature project design & natural capital** | Cultivo LandOS-class tools, veritree, various ARR planners | Design, finance, and track restoration projects |
| **C. Corporate carbon accounting** | Persefoni, Watershed, Greenly, Sweep, Plan A | Scope 1–3 inventories & compliance (CSRD, etc.) |
| **D. Field / soil / plot MRV hardware+software** | Yard Stick, NatureMetrics (eDNA), plot inventory tools | Ground truth, soil C, biodiversity evidence |
| **E. Open models & GIS toolkits** | InVEST carbon, CBM-CFS3, GEE scripts, Meta canopy height maps | Science-grade modeling, not multi-tenant product UX |

**Positioning takeaway:** We sit closest to **B + early A** — *parcel screening and planting design with RS-assisted estimates and client deliverables* — not C (corporate GHG) and not full credit-grade A. The highest commercial upside is becoming the **front door for land/reforestation decisions**, then offering a credible **path toward MRV and standards**, without pretending we already issue credits.

### Highest-value missing features (top 10)

| Rank | Feature | Why high value | Competitor pattern |
|------|---------|----------------|--------------------|
| 1 | **Baseline / additionality / BAU comparison** | Investors & credit pathways always ask “vs without project” | Credit platforms & DD packs |
| 2 | **Net GHG (CH₄, N₂O) + permanence / leakage flags** | Especially wetlands; avoids overselling C burial | Science-led DD; Sylvera-style risk |
| 3 | **Portfolio multi-site ranking & comparison** | Real orgs choose among many parcels | NCX-style acre intelligence; board packs |
| 4 | **Time-series / change detection on same AOI** | “What changed since last year?” | Pachama/Sylvera monitoring |
| 5 | **Biomass / canopy-height–informed stock** | Beyond land-cover × literature rate | LiDAR/ML, Meta CHM, Pachama |
| 6 | **Standards-mapped exports (e.g. ARR / VM0047 framing)** | Sales into carbon markets & consultants | Methodology-aware packaging |
| 7 | **Project economics (CAPEX/OPEX, $/tCO₂e, nursery)** | Buyers fund *projects*, not only tonnes | Cultivo / project finance tools |
| 8 | **Collaboration (share links, comments, multi-party approval)** | Deals involve landowner, buyer, consultant | Enterprise SaaS hygiene |
| 9 | **Field plot / survival re-measure loop** | Turns screening into living MRV | veritree, inventory tools |
| 10 | **Co-benefits: biodiversity, water, risk layers** | Nature markets & ESG narratives | LandOS, IBAT, NatureMetrics |

---

## 2. Method

- **Primary product definition** from our codebase and `docs/functional-review.md` (as-built ground + reforestation).  
- **Secondary research** on nature tech, forest carbon intelligence, and carbon software categories (public product pages, industry reports, methodology notes).  
- Comparison is **directional** (feature presence / emphasis), not a full feature-parity audit of every vendor release.  
- We deliberately separate **adjacent** markets (corporate carbon accounting) so we don’t “feature chase” the wrong product.

---

## 3. Market segments & representative players

### 3.1 Forest carbon intelligence & markets (Cluster A)

| Player | Core offer | Features we generally lack |
|--------|------------|----------------------------|
| **Pachama** | RS + ML for forest carbon projects; project transparency; market connection | Continuous monitoring, independent verification workflows, credit marketplace linkage, deep biomass models |
| **Sylvera** | Independent ratings of carbon projects; stock assessment narrative | Project rating frameworks, multi-project DD dashboards, LiDAR/field hybrid methods at scale |
| **NCX** | Forest carbon intelligence; basemap; acre-level sequestration prediction | Large-area basemap products, landowner aggregation, annual refresh pipelines |
| **Carbon Direct / methodology guides** | Advisory + MMRV guidance (e.g. canopy height maps) | Open CHM integration, methodology playbooks as product |

**Implication:** Buyers in carbon markets expect **monitoring over time**, **risk/rating language**, and **biomass realism**. We excel at **fast screening + transparent agent audit**; we under-deliver on **temporal MRV** and **market-grade quantification**.

### 3.2 Nature project design & delivery (Cluster B)

| Player / pattern | Core offer | Features we generally lack |
|------------------|------------|----------------------------|
| **Cultivo-class LandOS** | Degraded land assessment; sequestration + water/biodiversity forecasts | Multi-capital benefits, historical land degradation models, investor-facing natural capital packs |
| **veritree** | Reforestation transparency; on-the-ground + blockchain-style accountability | Field reporting apps, chain-of-custody planting records, sponsor dashboards |
| **Generic ARR planners** | Species plans, costs, schedules, GIS | CAPEX/OPEX, labor, nursery supply, multi-year ops Gantt beyond our phased workplan |

**Implication:** Our reforestation path is strong on **plantable land + species + growth×survival carbon**. Competitors win on **money, field ops, and multi-benefit storytelling**.

### 3.3 Corporate carbon accounting (Cluster C)

Examples: Persefoni, Watershed, Greenly, Sweep, Plan A, Salesforce Net Zero Cloud.

| Typical features | Our stance |
|------------------|------------|
| Scope 1–2–3 inventories, ERP integrations, CSRD/GHG Protocol | **Out of scope** for v1 — different buyer (CFO/ESG) |
| Supplier surveys, spend-based factors | Not our wedge |
| Decarbonization roadmaps for operations | Adjacent only if land projects feed claims |

**Implication:** Do **not** build full corporate GHG. Do build **exports and claims language** that ESG teams can attach to Scope 3 / nature claims carefully (screening-level disclaimers already exist — keep them).

### 3.4 Field MRV & measurement (Cluster D)

| Pattern | Features we lack |
|---------|------------------|
| Soil probes / plot apps / eDNA | Mobile field capture, plot design, lab integrations |
| UAV / TLS biomass campaigns | Upload of drone/LiDAR products; plot-to-pixel calibration |

**Implication:** Partner or integrate later; **plot import + re-run against same AOI** is the product bridge.

### 3.5 Open science toolkits (Cluster E)

InVEST carbon, CBM-CFS3, LANDIS-II, GEE notebooks, Meta canopy height map.

| Value | Gap vs us |
|-------|-----------|
| Deeper process models, soil pools, succession | We use literature rates × RS fractions — faster but less biophysical |
| Global open layers | We under-use free global biomass/canopy products |

**Implication:** High ROI to **plug open layers into our screening engine** without becoming a desktop research suite.

---

## 4. Feature matrix (us vs market)

Legend: **●** strong / present · **◐** partial · **○** missing or not productized

| Capability | Us | Typical A (Pachama/Sylvera/NCX) | Typical B (project design) | Typical C (corp GHG) |
|------------|----|--------------------------------|-----------------------------|----------------------|
| Multi-tenant SaaS + roles | ● | ● | ◐–● | ● |
| Map AOI draw / geocode / GeoJSON | ● | ◐ | ● | ○ |
| Live GEE land cover | ● | ◐ (own RS stacks) | ◐ | ○ |
| Literature rate sequestration by class | ● | ◐ | ◐ | ○ |
| Analyst review + justified edits | ● | ◐ | ◐ | ○ |
| Agent reasoning / live audit logs | ● | ○–◐ | ○ | ○ |
| Client PDF + structured report package | ● | ◐ | ● | ● (different reports) |
| Reforestation plantable + species plan | ● | ○–◐ | ● | ○ |
| Growth × survival time series | ● | ◐ | ● | ○ |
| Stripe / seats / trial licensing | ● | ● | ◐ | ● |
| Continuous monitoring / change detection | ○ | ● | ◐ | ○ |
| Biomass / canopy / LiDAR stock | ○ | ● | ◐ | ○ |
| Project ratings / risk scores | ○ | ● | ○ | ○ |
| Credit marketplace / issuance | ○ | ● | ○ | ○ |
| Baseline / additionality / leakage | ○ | ● | ◐ | ○ |
| Net GHG (CH₄ etc.) | ○ | ◐ | ○ | ◐ |
| Portfolio ranking | ○ | ● | ● | ● (sites as entities) |
| Field plots / survival census app | ○ | ◐ | ● | ○ |
| Biodiversity / water co-benefits | ○ | ◐ | ● | ◐ |
| Project cost & finance | ○ | ○ | ● | ● |
| Standards methodology mapping | ○ | ● | ◐ | ● (GHG Protocol) |
| Collaboration / share / comments | ○ | ● | ● | ● |
| Mobile-first field UX | ○ | ○–◐ | ● | ○ |

**Differentiation we already own:** transparent **agent audit trail**, dual product (ground + reforestation) in one tenant, screening honesty (disclaimers), human-in-the-loop review before report.

---

## 5. Functionalities they have that we don’t (detailed)

### 5.1 Quantification & science depth

| Gap | Detail | Who emphasizes it |
|-----|--------|-------------------|
| **Above-ground biomass (AGB) models** | Height/biomass from LiDAR, stereo, or ML canopy maps → carbon stock, not only sequestration rate × area | Pachama, Sylvera, NCX basemap, Meta CHM guidance |
| **Soil organic carbon (SOC)** | Separate soil pool modeling / sampling | Soil MRV vendors; InVEST-style models |
| **Net GHG** | CH₄ from wetlands, N₂O from soils/fertilizer, albedo | Science DD; wetland literature |
| **Disturbance & fire** | Fire risk, harvest, pest scenarios in projections | Forest carbon platforms |
| **Uncertainty quantification that is spatially explicit** | Pixel-level CI, not only low/mid/high rates | Advanced RS platforms |
| **Climate scenario projections** | Future climate on growth/survival | Project finance & science tools |

### 5.2 Carbon market & claims

| Gap | Detail |
|-----|--------|
| **Methodology alignment** | Map steps to Verra ARR (e.g. VM0047), IFM, ACR, etc. |
| **Additionality / baseline** | Explicit “without project” trajectory |
| **Leakage & permanence** | Risk scores, buffer pool language |
| **Project registry readiness** | Document checklists, evidence packs beyond screening PDF |
| **Third-party rating language** | Comparable to independent project ratings |

### 5.3 Monitoring over time (MRV)

| Gap | Detail |
|-----|--------|
| **Scheduled re-analysis** | Same AOI, year N vs year N+1 |
| **Change detection** | Forest loss/gain, planting progress |
| **Alerting** | Deforestation or survival failure flags |
| **Versioned results timeline** | Chart of estimates over project life |

### 5.4 Portfolio & decision support

| Gap | Detail |
|-----|--------|
| **Multi-AOI compare table** | Rank by tCO₂e/yr, $/t, risk, plantable ha |
| **Map portfolio view** | All org sites on one map |
| **Scenario sandbox** | Side-by-side planting densities / species mixes |
| **Export for IC / board** | One-click investment committee pack |

### 5.5 Project delivery & economics

| Gap | Detail |
|-----|--------|
| **Cost model** | Seedlings, labor, fencing, maintenance |
| **$/tCO₂e** | Screening economics |
| **Nursery / supplier directory** | Species availability by region |
| **Task / ops app** | Assign planting phases to field teams |
| **Photo evidence & GPS plots** | Ground verification |

### 5.6 Nature co-benefits & risk context

| Gap | Detail |
|-----|--------|
| **Biodiversity screens** | Overlap with protected areas / key biodiversity areas |
| **Water / erosion** | Hydrologic co-benefits |
| **Land tenure / conflict risk** | Soft risk layers (even qualitative) |
| **Climate hazard** | Flood, drought, fire overlays |

### 5.7 Product & enterprise UX

| Gap | Detail |
|-----|--------|
| **Shareable review links** | External expert without full seat |
| **Comments & @mentions** | Deal collaboration |
| **SSO / SCIM** | Enterprise IT |
| **API for partners** | Embed screening in land platforms |
| **Data rooms** | Attach due-diligence files to project |
| **Mobile web/app** | Field use |

### 5.8 Platform reliability at scale

| Gap | Detail |
|-----|--------|
| **Async job queue** | Long GEE/LLM without request timeouts |
| **Observability SLOs** | Commercial ops |
| **Automated test coverage** | Science regression tests on rates/pathways |

*(Several of these already appear in our internal functional review; this research confirms market demand.)*

---

## 6. High-value features — prioritization

Scoring (1–5): **Customer willingness to pay**, **Differentiation**, **Fit to screening wedge**, **Effort** (5 = hard). **Priority score** = (WTP + Diff + Fit) − Effort/2 (illustrative).

| Feature | WTP | Diff | Fit | Effort | Priority | Notes |
|---------|-----|------|-----|--------|----------|-------|
| Baseline / BAU vs project scenarios | 5 | 5 | 5 | 4 | **High** | Unlocks investor & credit conversations |
| Portfolio multi-site compare + map | 5 | 4 | 5 | 3 | **High** | Immediate org value; low science risk |
| Net GHG & permanence/leakage flags | 5 | 5 | 4 | 4 | **High** | Especially wetlands product integrity |
| Same-AOI re-run history / simple change | 4 | 4 | 5 | 3 | **High** | Bridge to MRV without full monitoring stack |
| Open canopy/biomass layer hybrid | 4 | 4 | 4 | 4 | **High** | Science credibility boost |
| Standards framing checklist (ARR) | 4 | 3 | 4 | 2 | **High** | Packaging > full methodology engine |
| Project cost + $/tCO₂e | 5 | 3 | 4 | 3 | **High** | Reforestation buyers need money |
| Share link + comments | 4 | 2 | 5 | 2 | **Med-High** | Enterprise sales hygiene |
| Biodiversity / protected-area overlay | 4 | 3 | 3 | 2 | **Med-High** | ESG co-benefit story |
| Field plot import + survival re-measure | 5 | 4 | 3 | 4 | **Med** | Deep MRV; partner opportunity |
| Continuous satellite monitoring | 5 | 3 | 2 | 5 | **Med** | Competes with Pachama; heavy |
| Credit marketplace | 5 | 2 | 1 | 5 | **Low (now)** | Wrong stage; partner later |
| Full Scope 1–3 accounting | 5 | 1 | 1 | 5 | **Avoid** | Different product |

### Recommended strategic themes

1. **“Screening → Decision”** — portfolio compare, scenarios, IC export (win land teams now).  
2. **“Screening → Credible claim”** — baseline, net GHG flags, standards checklist (win climate integrity).  
3. **“Screening → MRV path”** — time series, plots, re-measure (win multi-year contracts).  
4. **Stay out of** pure corporate GHG and full credit exchanges until wedge is proven.

---

## 7. Suggested product packaging (for GTM)

| Tier | Promise | Include high-value features |
|------|---------|------------------------------|
| **Trial / Starter** | Fast single-site screening | Current ground + reforestation; clear disclaimers |
| **Professional** | Team decisioning | Portfolio compare, share links, scenarios, cost $/t |
| **Enterprise / Partner** | Deal & diligence | Baseline packs, standards checklist, SSO, API, data room |
| **Add-on: Monitoring** | Annual re-analysis | Time series, change notes, optional partner RS |

---

## 8. Competitive messaging (how to talk about us)

**Do say**

- “Screening-grade land and reforestation analysis with live satellite land cover and full agent audit trail.”  
- “From AOI to client PDF in one workspace — ground carbon and planting design together.”  
- “Human review before claims; honest about what is not credit issuance.”

**Don’t claim**

- Verified carbon credits, Verra-ready without further work, continuous independent monitoring parity with rating platforms, or Scope 3 inventory completeness.

**Moat candidates**

- Unified **ground + reforestation** product surface  
- **Agent transparency** (rare in this category)  
- **Analyst review gate** with justified edits  
- Multi-tenant **license/billing** already productized  

---

## 9. Near-term roadmap suggestions (research-driven)

### P0 (next 1–2 quarters) — high value / fit

1. **Portfolio table + map** of all sites/projects with key metrics and filters  
2. **Scenario compare** (coverage %, species, years) side-by-side on reforestation  
3. **Baseline stub**: simple BAU line vs project line (even literature-simple) with UI callouts  
4. **Net GHG / permanence / leakage** caveat modules auto-attached by pathway (wetland vs planting)  
5. **Shareable report link** (viewer token) + optional comments  

### P1

6. **Open canopy/biomass layer** optional uplift/stock view where available  
7. **ARR/standards checklist** mapped to our computation steps  
8. **Cost & $/tCO₂e** inputs on reforestation  
9. **Re-run history** timeline per AOI  

### P2

10. Field plot CSV import; survival re-measure  
11. Biodiversity / protected-area overlays  
12. Partner monitoring API  

---

## 10. Sources & further reading

Industry and product context used for this scan (non-exhaustive):

- Nature tech / multi-capital platforms (e.g. LandOS-class tools, Cultivo-style assessments, veritree transparency) — Nature4Climate *Integrating nature tech* guide  
- Forest carbon intelligence market narratives (Pachama, Sylvera, NCX) — public product and market reports on RS/ML MRV  
- Technology & MRV in forest carbon finance — 1t.org US overview of Pachama, Sylvera, NCX methods  
- Carbon Direct / Meta canopy height guidance for forest carbon methodologies  
- Corporate carbon software category (Persefoni, Watershed, Greenly, etc.) — industry roundups (PlanA, Greenly, Coolset)  
- Open models: InVEST carbon, process models (CBM-CFS3, LANDIS) for biophysical depth benchmarks  
- Internal: `docs/functional-review.md`, product README, current ground + reforestation capabilities  

---

## 11. Appendix A — Capability inventory (us, concise)

| Area | Present today |
|------|----------------|
| Auth / multi-tenant / roles | Yes |
| Billing (Stripe) / free usage / trials | Yes |
| AOI draw, geocode search, GeoJSON | Yes |
| GEE Dynamic World land cover | Yes |
| Land-type registry & rates | Yes |
| Calculation agent + SSE logs | Yes |
| Single-page site workspace (analyze → review → report) | Yes |
| Reforestation plantable, species, growth×survival | Yes |
| Report package, charts with axes, PDF | Yes |
| Location-aware report titles (reverse geocode) | Yes |
| Area size limits / license gates | Yes |

---

## 12. Appendix B — Glossary

| Term | Meaning |
|------|---------|
| **Screening** | Fast feasibility estimate; not credit issuance |
| **MRV** | Monitoring, Reporting, Verification |
| **ARR** | Afforestation, Reforestation, Revegetation |
| **BAU** | Business-as-usual baseline |
| **MMRV** | Measurement, Monitoring, Reporting, Verification |
| **NBS** | Nature-based solutions |

---

*Document status: research snapshot as of 2026-08-10. Revisit quarterly as competitors and methodologies evolve.*
