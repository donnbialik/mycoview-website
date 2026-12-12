# ADR 0007: A preview tier for unvalidated tools, on caller data only

- Status: accepted by the owner, 11 Dec 2026
- Context: The owner wants others to be able to test more MycoView tools through the API, but does not want to share
  data MycoView generates (BRE reference releases, Atlas assessments, the Rain Pockets outlook, park ratings and
  surveys). The brief forbids presenting unvalidated tools as production-quality services.
- Decision: Unvalidated tools may be exposed under `/api/v1/preview/`, only when (1) they compute solely on data the
  caller submits, (2) they run the same shared engine file as their website page, extracted without changing
  results (baseline fixtures recorded first), and (3) every response carries `tool.access: "preview"`,
  validation status `not-evaluated`, and a first warning `preview-not-validated`. Preview endpoints are listed
  separately in the API index and OpenAPI spec (tag `preview`) and may change without a new API version.
- First members: habitat comparison (Habitat Profiler statistics) and seasonality (Seasonality Explorer statistics).
- Excluded for now: the ITS Bin Comparator (Atlas Gate 1 pending; too heavy for the free plan), Foray Report
  (depends on other platforms' rainfall data), Spot Finder (long downloads), Coverage Check's returns rating and
  Survey Report outputs (MycoView-generated ratings).
- Consequences: Outside testers can exercise the methods and report failures before validation, through the
  feedback forms. A preview endpoint moves to the stable list only after a methods review.
