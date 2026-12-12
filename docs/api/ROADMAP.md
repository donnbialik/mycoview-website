# API development roadmap

Each stage ends with a review; nothing is deployed or merged without the owner's approval. Stages are ordered by
scientific readiness first, value to outside researchers second, effort third.

## Stage 0: pilot (this branch)
- [x] Audit of all tools ([TOOL-READINESS-AUDIT.md](TOOL-READINESS-AUDIT.md))
- [x] Engine split of the environment relay, with baseline tests
- [x] `/api/v1/ecology/site`, `/ecology/sites`, `/ecology/completeness`
- [x] Response standard, OpenAPI 3.1, developer guide, examples, ADRs, feedback templates
- [x] Parity, malformed-input and edge-case tests in CI
- [x] Owner review; merged 10 Dec 2026 (#201)
- [ ] Owner: enable GitHub Discussions, add the Cloudflare rate-limiting rule, set Functions to fail open
- [ ] Announce to a few known users (e.g. MycoMap) and ask for one real integration to test against

## Stage 1: harden the pilot (after a few weeks of real use)
- [x] API Tester page on mycoview.com (/investigate/api-tester/): try both endpoints without code (10 Dec 2026)
- Add a "Use this through the API" note to the Ecology Profile, Habitat Profiler and Coverage Check pages
- Add `api` fields to `src/data/tools.ts` so the Toolbox shows which tools have an endpoint
- Decide on bootstrap intervals for completeness (needs the $5 Workers plan, or a smaller B within 10 ms)
- [x] Make Survey Report use the shared Chao2 engine (done 10 Dec 2026; docs/methods/2026-12-survey-report-shared-chao2.md)
- Flag NOTCOM soil on the Habitat Profiler and Ecology Profile pages (same rule as the API)
- Speed up the engine's effort-to-target search (fewer bisection steps or a closed form for rarefaction) as a
  documented, test-guarded change, so it fits larger inventories

## Stage 1b: preview tier (done 11 Dec 2026)
- [x] Habitat comparison and Seasonality open for testing on caller data (`/api/v1/preview/`), with tabs in the API Tester
- [ ] Promote a preview endpoint to the stable list only after a methods review of that tool

## Stage 2: more ecology, extracted from pages
Order chosen so that each step is mostly extraction, not new science.
1. **Elevation and terrain at a point** (USGS EPQS; AWS Terrain Tiles slope/aspect): extract from Ecology Profile and
   Habitat Profiler into `env/server/`; add to `/ecology/site` as layers.
2. **Weather before a collection** (Open-Meteo/ERA5; Ecology Profile's 7/14/30-day windows and normals): extract;
   new `/ecology/antecedent-weather`. Check Open-Meteo's terms for server-side and non-commercial use first.
3. **Habitat comparison** (Habitat Profiler): only after a methods review covering multiple-comparison control,
   background choice and sensitivity, spatial thinning or autocorrelation, minimum sites; output labelled
   `statistical_association`.
4. **Plant co-occurrence near collections**: needs iNaturalist server-side (quota) and a co-occurrence method with
   an explicit null model; output `statistical_association`, never "host".

## Stage 3: molecular tools (after Atlas Gate 1)
- ITS Bin Comparator distance engine on caller-supplied sequences (no upstream quota; pure computation)
- Atlas assessments (`atlas-assessment/1`) as read-only data, once reviewed
- Barcode Reliability Explorer releases, if and when the Explorer becomes public

## Stage 4: platform
- API keys (free) only if per-partner limits are needed
- Job-style endpoints for heavy work (Spot Finder, region downloads) only with a demonstrated need and a hosting
  decision; they would need a queue and storage, which the current platform does not provide for free
- A small Python and JavaScript client library generated from the OpenAPI spec, if integrations appear

## Not planned
- Proxying iNaturalist, NOAA rainfall or other platforms' data as MycoView endpoints
- Paid access or commercial restrictions (owner decision only)
