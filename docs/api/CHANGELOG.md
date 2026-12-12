# API changelog

Format: API version, then method versions that changed. A method version change means answers can differ for the
same input; see RESPONSE-STANDARD.md, "Method changes".

## 1.0.0-pilot.2 (11 Dec 2026)
- New preview tier (not validated, for testing): `POST /api/v1/preview/habitat-compare` (method `habitat-stats/1`)
  and `POST /api/v1/preview/seasonality` (method `seasonality/1`). Both run the same shared engine files as
  the Habitat Profiler and Seasonality Explorer pages, on caller-supplied data only.
- Website: those two pages now load their statistics from `/investigate/shared/`; results unchanged (pinned by
  tests). The API Tester page gains two preview tabs.

## Website method changes
- 10 Dec 2026, Survey Report `survey-chao2/2`: Chao2 and sample coverage now from the shared engine; differs from
  `/1` only in edge cases (docs/methods/2026-12-survey-report-shared-chao2.md).

## 1.0.0-pilot.1 (merged 10 Dec 2026, #201)
- New: `GET /api/v1/ecology/site`, `POST /api/v1/ecology/sites` — method `site-lookup/1` (the website relay's
  LANDFIRE LF2024 EVT and SSURGO lookups, unchanged).
- New: `POST /api/v1/ecology/completeness` — method `coverage-summary/1` (shared engine `coverage.js`, as Coverage
  Check runs it; no bootstrap).
- New: `mycoview-response/1` envelope; RFC 9457 errors; OpenAPI 3.1 spec.
- Website relay `/api/env/vegetation` and `/api/env/soil`: a missing or empty `lat`/`lon` is now refused (400)
  instead of being read as 0. No other change to relay responses.
