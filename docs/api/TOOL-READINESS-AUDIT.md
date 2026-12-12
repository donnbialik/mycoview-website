# Existing tool API-readiness audit

Date: 9 Dec 2026. Scope: every tool in `src/data/tools.ts` plus the engines behind them, in the
`mycoview-website` repository at commit `3086efa`. The separate `mycoview-placement` repository was not changed or
re-audited here. Classification follows the brief:

1. **Ready for API integration**
2. **Suitable after architectural refactoring** (the method is sound enough to expose, but it lives inside a page)
3. **Suitable after further scientific validation** (exposing it now would communicate more certainty than exists)
4. **Not currently appropriate for public API access**

A tool can need both 2 and 3; the table gives the binding constraint first. Every tool in the registry is
`experimental` and all but one are `not-evaluated`; Coverage Check is `under-review`. No tool is scientifically
validated, so "ready" below means *ready to expose with its experimental status stated in every response*, never
"validated".

## Summary

| Tool | Class | API status after this pilot |
|---|---|---|
| Ecology Profile: site layers (vegetation, soil) | 1 | **Exposed**: `/api/v1/ecology/site`, `/ecology/sites` |
| Habitat Profiler: site layers | 1 | **Exposed** (same engine as Ecology Profile) |
| Coverage Check: completeness estimators | 1 | **Exposed**: `/api/v1/ecology/completeness` |
| Ecology Profile: elevation, weather, nearby plants, draft paragraph | 2 | Not exposed |
| Habitat Profiler: finds-vs-background comparison | 3 | **Preview** (11 Dec 2026): `/api/v1/preview/habitat-compare`, on caller data |
| Habitat Profiler: area scores | 3, then 2 | Not exposed |
| Coverage Check: "returns" rating bar | 3 | Not exposed |
| Survey Report: Chao2, accumulation, checklists | 2 (duplicate Chao2) | Not exposed; use `/ecology/completeness` |
| Seasonality Explorer | 3 | **Preview** (11 Dec 2026): `/api/v1/preview/seasonality`, on caller data |
| Spot Finder | 3 | Not exposed |
| Plan a Visit | 2 | Not exposed |
| Foray Report | 3, then 2 | Not exposed |
| Rain Pockets (radar rain, spots, outlook) | 4 (rain data); 3 (outlook) | Not exposed |
| ITS Bin Comparator | 3 (Atlas Gate 1 pending), then 2 | Not exposed |
| Barcode Reliability Explorer | 4 (restricted, invitation only) | Not exposed |
| Placement tool (separate repo) | 3 | Not exposed |
| Provisional Finder, Collection Check, Observation Footprint | 4 (iNaturalist proxies) | Not exposed |
| Sequencing Plate Tagger | 4 (writes with a user's token) | Not exposed |
| Collection Planner | 4 (no scientific value as an API) | Not exposed |
| Guides: Provisional Taxonomist Guide, Field Research Toolkit, Research Navigator | 4 (content, not computation) | Not exposed |
| Fungal Ecological Intelligence (archived) | 4 | Not exposed |

## Tool by tool

### Ecology Profile (`public/investigate/ecology-profile/`) and Habitat Profiler (`public/investigate/habitat-profiler/`)
- **Purpose.** Ecology Profile describes the sites of a provisional's iNaturalist collections (vegetation, soils,
  elevation, nearby plants, weather before each collection). Habitat Profiler compares those sites with a
  background (other fungi records or random points) and scores map cells by similarity.
- **Coupling.** Vegetation and soil lookups were already server-side in `env/server/env-api.js`; now split into
  engine functions. Everything else (elevation from USGS EPQS, terrain tiles, SoilGrids fallback, Open-Meteo
  weather, iNaturalist plant counts, the statistics) is inline in each page's `<script>`.
- **Data dependencies.** LANDFIRE LF2024 EVT (USGS), USDA SSURGO via Soil Data Access, USGS EPQS, AWS Terrain
  Tiles, ISRIC SoilGrids, Open-Meteo/ERA5, iNaturalist.
- **Compute and hosting.** Lookups are light (two upstream calls a point); the page-side statistics are light.
- **Maturity.** Experimental, not evaluated. The site layers report mapped data with no inference.
- **Suitability.** Site layers: **1**, exposed. Habitat comparison: **3 then 2**. Its "evidence" labels
  (`Clear difference` when p < 0.01 with at least 5 sites, page line ~377) are Fisher exact and sign tests run per
  category with no correction for the many categories compared, the background choice drives the answer, and
  spatial autocorrelation among nearby finds is not modelled; the page says this, but an API result would travel
  without the page. Before exposure: a methods review (multiple-comparison control, background sensitivity,
  spatial thinning), then extraction into an engine file.
- **Privacy, licensing, security, cost.** LANDFIRE and SSURGO are U.S. Government public-domain data. Submitted
  coordinates go to USGS and USDA (as they already do from the website). iNaturalist plant counts would need
  iNaturalist's API etiquette (below) if moved server-side.
- **External value.** High: every collection-description workflow needs a site's vegetation and soil, and doing
  it by hand means two different government interfaces.
- **Finding (website, not changed).** In Habitat Profiler, points whose SSURGO answer is the "No Digital Data
  Available / NOTCOM" placeholder count as sites *with* soil data (`soilN`) although their drainage, pH and
  texture are empty. The API labels them `not-surveyed`. Suggest the page do the same.

### Coverage Check (`tools/coverage-check/`, engine `tools/shared-engine/src/coverage.js`)
- **Purpose.** Whether parks are still worth revisiting: recent finds per visit compared with fresh places, plus
  inventory completeness (coverage, Chao2) per park.
- **Coupling.** The estimators are a clean, dependency-free engine file, built into the page by `build.cjs` and
  testable in Node. The returns rating is in `returns.js`; the iNaturalist download in `survey.js`.
- **Maturity.** The estimator implementation reproduces the iNEXT 3.0.2 vignette outputs (97 engine tests). Its
  applicability to iNaturalist visit-days for fungi is not evaluated. The returns rating is described in the
  registry as "a working scale, not a published one", with a weak backtest.
- **Suitability.** Estimators: **1**, exposed on caller-supplied incidence data (the caller decides what a sampling
  unit is). Returns rating: **3**. The iNaturalist download: **4** as an API (see "iNaturalist proxies").
- **Compute.** Coverage and Chao2 take well under 1 ms. The engine's effort-to-target search takes about 1.5 ms
  per target per 100 taxa (measured on the build machine), so the API computes it only for inventories of up to
  300 taxa, within a per-request budget, and says when it skipped it. The bootstrap (B = 100) took ~600 ms on a
  300-taxon example, far beyond the free Workers limit of 10 ms CPU, so the API does not offer it.
- **External value.** High: survey projects, BioBlitz organisers and other platforms (MycoMap, club surveys) can
  get iNEXT-equivalent completeness numbers without R.

### Survey Report (`public/investigate/survey-report/`)
- **Purpose.** A park diversity survey from an iNaturalist project, people or boundary: checklist, completeness
  (Chao2), years, phenology, map, Darwin Core export.
- **Coupling.** All inline in the page.
- **Duplicate implementation found.** Survey Report has its own `chao2()` (page line ~819), separate from the
  shared engine. `tests/chao2-consistency.test.mjs` shows the point estimates agree, and the interval and
  coverage agree when both singletons and doubletons are present. They **differ** in three cases:
  (1) no doubletons: Survey Report's sample coverage is `1 − Q1/U`, the engine follows iNEXT (e.g. 0.818 vs 0.831);
  (2) nothing undetected: Survey Report collapses the interval to [Sobs, Sobs], the engine gives iNEXT's interval;
  (3) one singleton and no doubletons: coverage 0.909 vs 1. Survey Report also uses z = 1.96 rather than the exact
  quantile (negligible). **Resolved 10 Dec 2026:** Survey Report now calls the shared engine (method version
  `survey-chao2/2`; docs/methods/2026-12-survey-report-shared-chao2.md).
- **Suitability.** **2** (and redundant with `/ecology/completeness` for the statistics).

### Seasonality Explorer, Foray Report, Plan a Visit
- **Purpose.** When species are recorded through the year; forays reconstructed from records, against rain; what
  was recorded at a spot near a date.
- **Coupling.** Inline in pages. All read iNaturalist from the visitor's browser.
- **Maturity.** Experimental; the registry calls the Seasonality confidence rating, uncertainty ranges and
  two-flush detection "rules of thumb, not validated statistics"; Foray Report's rain comparison "does not
  separate rain from season, effort or place".
- **Suitability.** Seasonality and Foray Report: **3 then 2** (observation phenology conflates fruiting with
  observer activity; needs effort correction before an API presents it as phenology). Plan a Visit: **2**; its
  method is descriptive, but it is a thin view over iNaturalist that adds little server-side value.

### Spot Finder (`tools/spot-finder/`, shared engine)
- **Purpose.** Protected areas with forest like the places that keep producing ITS-barcoded fungi but few records.
- **Coupling.** Good: shared engine modules. **Compute:** minutes of rate-limited downloads per region.
- **Suitability.** **3**: the registry says the forest match "has not been tested against what fungi are actually
  found". Also heavy (PAD-US, LANDFIRE sampling, many iNaturalist pages): would need job-style processing, which
  the platform does not have for free.

### Rain Pockets
- **Purpose.** Radar rainfall by area and saved spots; a fruiting-conditions outlook (in validation).
- **Suitability.** **4** for the rainfall itself: it is a view of NOAA MRMS data via Iowa Environmental Mesonet;
  other platforms should go to the source, and proxying it would spend MycoView's quota on someone else's data.
  The outlook model is **3** (the project's own review documents are still open). Separate commercial intent for
  the app has been discussed; any API exposure would be a decision for the owner, not a default.

### ITS Bin Comparator, Barcode Reliability Explorer, placement tool
- **Purpose.** Molecular evidence: within/between-group distances, reference reliability, placement.
- **Coupling.** The comparator is a 470 KB page with inline logic (tests in `tests/its-bin-comparator.test.mjs`);
  the Explorer has a server API but is invitation-only behind Cloudflare Access; placement is a separate repo.
- **Maturity.** Governed by the Atlas design (docs/atlas/DESIGN.md), Phase 1 approved 7 Dec 2026, Gate 1 review
  pending. Decisions already taken include relabelling ASAP/mPTP output as exploratory and retiring the
  comparator's single evidence rating.
- **Suitability.** **3** for all three until Gate 1. Exposing sequence-similarity results as an API before the
  Atlas's evidentiary rules are reviewed is exactly the over-certainty risk the brief warns about. The Explorer
  is **4** while restricted. After Gate 1 the comparator's distance engine is the natural next API candidate
  (it is computation on caller-supplied sequences, with no upstream quota).

### iNaturalist proxies: Provisional Finder, Collection Check, Observation Footprint
- **Suitability.** **4.** Their value is joining and flagging a user's iNaturalist records. Served from MycoView's
  server, every caller's requests would come from MycoView's address and count against one shared iNaturalist
  allowance; iNaturalist asks API users to stay around 60 requests a minute and under 10,000 a day, and says the
  API is for application development, not scraping. External developers should call iNaturalist directly; MycoView
  can publish the *logic* (flags, field-name rules) as a documented library later.

### Sequencing Plate Tagger, Collection Planner, guides
- Plate Tagger writes to iNaturalist with the user's own token: **4** (a server must never handle that token).
- Collection Planner is arithmetic on the user's own times: **4** (no value as an API).
- Guides and the Research Navigator are content: **4** (better as open documents).

## Cross-cutting findings

1. **Two Chao2 implementations** (above). Resolved 10 Dec 2026: one engine.
2. **Input validation defect, fixed:** the `/api/env/` relay read a missing `lat` or `lon` as 0. Fixed in
   `parsePoint()`; baseline tests document it.
3. **Unsurveyed soil is not flagged** on the website (NOTCOM placeholder). The API flags it.
4. **Class-table version mismatch, documented:** vegetation codes come from LANDFIRE LF2024 rasters, names from the
   LF2025 attribute table (`env/server/evt-lookup.js` says codes are shared across versions). The API reports
   both in `provenance`; a check that every LF2024 code is present in the table would close this.
5. **Shared quota:** all Pages Functions (homepage feature swap, `/api/env/`, `/api/types`, Explorer, and now
   `/api/v1/`) draw on one account-wide allowance. API traffic can starve the website. See the sustainability
   assessment.
6. **Most analysis lives inside pages.** Extracting engines is the main architectural work ahead (ROADMAP.md).

## Update, 11 Dec 2026: preview tier

The owner opened unvalidated tools for outside testing, on two conditions: they compute only on data the caller
sends, and no MycoView-generated data is served (BRE reference releases, Atlas assessments, the Rain Pockets
outlook, and park ratings and survey outputs stay private). The ITS Bin Comparator waits for Atlas Gate 1 and would
not fit the free hosting plan's 10 ms CPU limit in any case (about 5 ms per sequence pair). A preview tier was added
([ADR 0007](adr/0007-preview-tier.md)):

- `/api/v1/preview/habitat-compare`: the Habitat Profiler's statistics (`compareCat`, sign test), moved verbatim
  into `public/investigate/shared/habitat-stats.js`.
- `/api/v1/preview/seasonality`: the Seasonality Explorer's statistics, moved verbatim into
  `public/investigate/shared/seasonality.js`.

Outputs were recorded from the pages' own code before the move (`tests/fixtures/preview/`); the shared files
reproduce them exactly, and both pages now load the shared files. Still not exposed: Foray Report (needs rainfall
series, i.e. other platforms' data), Spot Finder (minutes of downloads per run), Coverage Check's returns rating
and Survey Report outputs (owner: park ratings and surveys stay private), the comparator (Gate 1).
