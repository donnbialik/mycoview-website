# MycoView research API: developer guide

**Status: pilot (`1.0.0-pilot.1`). Not yet deployed.** Free and anonymous; no key. Base URL once deployed:
`https://mycoview.com/api/v1/`. Machine-readable description: [`/api/v1/openapi.json`](../../api/openapi.json)
(OpenAPI 3.1). Paste it into any OpenAPI viewer (Swagger Editor, Redocly, Stoplight) for interactive docs.

**Try it without code:** https://mycoview.com/investigate/api-tester/

This guide says what each endpoint does, how to call it, **what its results mean and what they do not mean**.
Read the interpretation sections before using results in research.

- [Conventions](#conventions)
- [Collection-site environment](#collection-site-environment): `GET /ecology/site`, `POST /ecology/sites`
- [Inventory completeness](#inventory-completeness): `POST /ecology/completeness`
- [Preview endpoints](#preview-endpoints): `POST /preview/habitat-compare`, `POST /preview/seasonality`
- [Errors](#errors) · [Limits and etiquette](#limits-and-etiquette) · [Versioning and deprecation](#versioning-and-deprecation)
- [Evidence kinds](#evidence-kinds) · [Examples](examples/) · [Giving feedback](#feedback)

## Conventions

- JSON in and out, UTF-8. POST bodies must be sent with `content-type: application/json`.
- Coordinates are decimal degrees, WGS84, rounded to 5 decimals (about 1 m).
- Every successful analytical response is a `mycoview-response/1` envelope ([standard](RESPONSE-STANDARD.md)):

```json
{
  "schema": "mycoview-response/1",
  "api_version": "1.0.0-pilot.1",
  "request": { "endpoint": "/api/v1/ecology/completeness", "method": "POST", "received_at": "…" },
  "tool": { "id": "ecology-completeness", "method_version": "coverage-summary/1 …", "lifecycle": "experimental", "validation_status": "not-evaluated", "validation_scope": "…" },
  "parameters": { … },
  "results": { … },
  "evidence": { "fields": { "counts": { "kind": "derived_measurement" }, "…": { "kind": "model_based_estimate" } } },
  "sample": { … }, "uncertainty": { … }, "completeness": { … },
  "provenance": { "sources": [ { "name": "…", "license": "…", "retrieved_at": "…" } ] },
  "interpretation": { "means": [ … ], "does_not_mean": [ … ] },
  "limitations": [ … ], "warnings": [ { "code": "…", "message": "…" } ], "references": [ … ],
  "reproducibility": { "engine_source": "https://github.com/…", "build_commit": "…", "deterministic": true, "notes": [ … ] }
}
```

**Always check `warnings`.** They are how the API tells you a number is weak.

## Collection-site environment

What national maps show at a collection's coordinates: the **LANDFIRE Existing Vegetation Type** (30 m pixels)
and the **USDA SSURGO soil map unit** with its major components. United States only. This is the same lookup the
website's Ecology Profile and Habitat Profiler use.

```
GET  /api/v1/ecology/site?lat=41.2213&lon=-81.5797&uncertainty_m=8&id=iNat%20123456
POST /api/v1/ecology/sites   {"points":[{"id":"A","lat":41.2213,"lon":-81.5797,"uncertainty_m":8}], "layers":["vegetation","soil"]}
```

| Parameter | Required | Notes |
|---|---|---|
| `lat`, `lon` | yes | decimal degrees |
| `uncertainty_m` | recommended | coordinate uncertainty in metres; drives warnings, never changes values |
| `layers` | no | `vegetation`, `soil` (default both) |
| `id` | no | your label, echoed back |

**Use POST for unpublished or sensitive localities**: GET puts the coordinate in the URL, where hosting logs can
record it.

Each result has `vegetation` and `soil` records with a `status`:

| Status | Meaning |
|---|---|
| `ok` | values returned |
| `no-data` | the map has no value here (e.g. water, no soil components) |
| `unknown-class` | LANDFIRE returned a code missing from MycoView's class table (code is still returned) |
| `outside-coverage` | outside LANDFIRE's area (vegetation) |
| `not-surveyed` | SSURGO has no detailed survey here ("No Digital Data Available", component `NOTCOM`); values passed through |
| `unavailable` | the government service did not answer; try later (not cached) |

Each record has `retrieved_at` (when the value was fetched; answers are cached up to 30 days) and `cache`.

**What the results mean.** The vegetation class LANDFIRE maps for the 30 m pixel containing the coordinate; the
soil map unit containing it, with its major components, their share of the map unit, drainage class, taxonomic
subgroup and order, and representative surface pH and texture.

**What they do not mean.**
- Not what is on the ground. LANDFIRE classes are modelled from satellite imagery and plots; accuracy varies by
  class and region. Planted, disturbed or reclaimed land can be mapped as natural vegetation, and a collection at
  a woodland edge can fall in a pixel mapped as pasture. Check aerial imagery before relying on a class.
- A soil map unit is a mix. The point may sit on any listed component, or on an unlisted inclusion.
- **Not evidence of an association.** That a fungus was found in a mapped oak forest on a silt loam does not show
  it depends on oaks or that soil. Habitat questions need many sites and a background comparison, and even then
  give associations, not interactions.
- With an obscured iNaturalist coordinate (uncertainty in the tens of kilometres) the values describe some place
  in a large box, not the collection. The API warns (`coordinate-uncertainty-high`); don't use such results.

Warnings you may see: `coordinate-uncertainty-unknown`, `coordinate-uncertainty-exceeds-pixel`,
`coordinate-uncertainty-high`, `upstream-unavailable`, `unknown-vegetation-code`, `soil-not-surveyed`.

## Inventory completeness

How complete is a species list built from repeated sampling units (forays, visit-days, survey days, traps)?
Incidence-based **sample coverage**, **Chao2** with its log-normal confidence interval, **effort to reach a target
coverage**, and **expected new taxa from 10 more units**. Same engine as the website's Coverage Check, which
follows the R package iNEXT 3.0.2 and reproduces its published example outputs.

Send either frequencies or raw lists:

```json
{"incidence": {"T": 24, "y": [1, 1, 2, 5, 1, 3, 24, 1, 2]}}
{"visits": [["Amanita flavoconia", "Russula sp. 'QUE01'"], ["Amanita flavoconia"], []], "id": "Furnace Run 2025"}
{"datasets": [{"id": "Park A", "incidence": {…}}, {"id": "Park B", "visits": […]}], "targets": [0.9], "conf": 0.95, "curve": true}
```

- `T` = number of sampling units; `y[i]` = number of units in which taxon *i* was recorded (1..T).
- In `visits`, each inner array is one unit; repeats within a unit count once; an empty array is a unit where
  nothing was recorded (it still counts as effort).
- Options: `targets` (default `[0.8, 0.9]`, Coverage Check's), `conf` (0.8–0.99, default 0.95), `curve`
  (`true` or `{"knots": 2..60}`; rarefaction/extrapolation curve to 2T).

Results: `counts` (sampling units, taxa, incidences, singletons, doubletons, frequency counts 1–10),
`sample_coverage.estimate`, `chao2` (`estimate`, `se`, `ci_lower`, `ci_upper`, `form`), `effort_to_target`
(per target: total and additional units, method, `beyond_double`), `expected_new_taxa_next_10_units`,
`sufficiency` and, if asked, `curve`.

**What the results mean.**
- *Sample coverage*: the estimated share of all detections this sampling procedure would make that belong to taxa
  already on your list; equivalently, the chance that a taxon detected in one more unit is already recorded.
- *Chao2*: an estimate of how many taxa this procedure could detect, including undetected ones. A **lower bound**
  estimator: with uneven detectability the truth is usually higher.
- *Effort to target*: total units the estimators predict are needed to reach that coverage, if future units are
  like past ones.

**What they do not mean.**
- Chao2 is **not the number of fungal species at a site**. It concerns taxa detectable by *your* sampling: for
  iNaturalist, fruiting bodies someone photographed and identified on the days people went. Fungi that rarely fruit,
  are tiny, hypogeous or hard to identify are invisible to it.
- High coverage means more of *the same kind* of effort would mostly re-find known taxa; a new method or season can
  still find much more.
- Compare places at equal coverage, not by raw Chao2.

**Assumptions you must judge.** Units are independent and similar in effort; one assemblage is sampled; taxa are
named consistently. iNaturalist visit-days break all three to some degree: effort and skill vary, visits cluster
in good weather and favourite spots, seasons mix different fruiting assemblages, and misidentifications inflate
singletons (which raises Chao2 and lowers coverage).

Warnings you may see: `no-sampling-units`, `too-few-sampling-units`, `no-taxa`, `below-display-threshold` (fewer
than 10 units or 30 taxa, where Coverage Check hides these estimates), `all-singletons`,
`chao2-bias-corrected-form`, `extrapolation-beyond-double`, `effort-to-target-skipped`.

Not offered in the pilot: bootstrap intervals for coverage and effort (they exceed the free hosting tier's compute
limit). Chao2's own interval is given.

## Preview endpoints

**Open for testing, not validated.** These run MycoView tools whose methods have not been scientifically validated,
so that others can try them and tell us where they fail. Every answer starts with a `preview-not-validated`
warning and carries `tool.access: "preview"`. Preview endpoints may change without a new API version. Don't cite
their results as findings. They compute only on the data you send; they serve no MycoView data.

### `POST /preview/habitat-compare` (Habitat Profiler statistics)

How categories differ between your finds and a background you supply. The same code as the Habitat Profiler page.

```json
{
  "categorical": {
    "physiognomy": { "finds": ["Hardwood", "Hardwood", "Conifer-Hardwood", null], "background": ["Hardwood", "Herbaceous", "Developed", "…"] },
    "drainage":    { "finds": ["Well drained", "…"], "background": ["…"] }
  },
  "paired": {
    "elevation_m": [ { "find": 291, "background": [270, 284, 266, 301] }, { "find": 305, "background": [288, 290, 279] } ]
  }
}
```

- Categorical: per category, finds and background counts and shares, a smoothed ratio, a two-sided Fisher exact
  p, and MycoView's label (`Clear difference` p < 0.01 with ≥ 5 sites; `Some evidence` p < 0.05 with ≥ 3; `A hint
  only` p < 0.2). `null` or `""` means missing and is dropped.
- Paired: each find against the median of its own background (needs ≥ 3 background values); two-sided sign test.
- Up to 12 categorical and 6 paired variables.

Does **not** mean: that the species requires or prefers anything (a different background gives different answers),
or any host or biological relationship. Nothing is corrected for multiple comparisons; the
`multiple-comparisons` warning says how many chance "differences" to expect.

### `POST /preview/seasonality` (Seasonality Explorer statistics)

When observation dates cluster in the year. The same code as the Seasonality Explorer page.

```json
{ "resolution": "week", "dates": ["2023-08-14", "2023-08-20", "…"], "observers": ["a", "b", "…"] }
```

- `resolution`: `week` (ISO weeks) or `month`. `observers` (optional, one per date) feeds the few-observers check.
- `metric: "share"` with `baseline_dates` (e.g. all fungi records in the same area and years) adjusts for observer
  effort, as the page's "share" view does.
- `observers_chosen: true` if you picked the observers on purpose (skips the few-observers check, as on the page).
- Results: counts per period with 90% ranges, the season window(s) (middle 80% of observations in each flush), the
  peak, how far the edges could move (400 resamples of whole years, fixed seed), and a confidence rating with the
  reasons it was capped.

Does **not** mean: when the species fruits (dates also follow when people search), that a second flush is a second
fruiting, or this year's timing. The website counts its all-years profile with iNaturalist's `week_of_year`; the API
uses ISO weeks from your dates, which can differ by a few days around the new year.

## Errors

RFC 9457 problem details, `content-type: application/problem+json`:

```json
{"type": "https://mycoview.com/api/v1/#error-invalid-dataset", "title": "Invalid request", "status": 400,
 "code": "invalid-dataset", "detail": "One or more datasets are invalid; nothing was computed.",
 "instance": "/api/v1/ecology/completeness",
 "errors": [{"field": "body.incidence.y[0]", "message": "each value must be an integer from 0 to T …"}]}
```

| Status | Codes |
|---|---|
| 400 | `invalid-json`, `invalid-body`, `invalid-point`, `invalid-layers`, `invalid-dataset`, `invalid-options`, `invalid-data`, `empty-batch` |
| 404 / 405 | `not-found`, `method-not-allowed` |
| 413 | `body-too-large`, `batch-too-large` |
| 415 | `content-type` |
| 500 | `internal` (no detail; please report) |

A batch with any invalid item is refused whole, before any lookup.

## Limits and etiquette

8 points per site batch; 10 datasets per completeness request; ≤ 10,000 units and ≤ 5,000 taxa per dataset;
bodies ≤ 1 MB. Please keep to a few requests a second, cache what you fetch (site answers are stable for weeks),
and send a descriptive `User-Agent`. MycoView runs on a free hosting allowance shared with its website; heavy
automated use may be rate-limited. If you need more, open an integration request (below).

## Versioning and deprecation

- `/api/v1/` will not have fields removed or renamed. New fields, warnings and statuses may be added at any time:
  ignore what you don't recognise.
- During the pilot (`1.0.0-pilot.N`) endpoints may change after notice in the changelog and a GitHub Discussion.
- From `1.0.0`: a breaking change means `/api/v2/`, run alongside `/v1/` for at least 6 months; deprecated
  endpoints answer with a `deprecated` warning for that period, then return 410 with a pointer to the replacement.
- A **method** change (formula, default, threshold, data source) changes `tool.method_version` and is announced,
  even when the response shape is unchanged. Record `method_version`, `api_version`, `build_commit` and
  `retrieved_at` with any result you publish.

## Evidence kinds

`direct_observation`, `derived_measurement`, `model_based_estimate`, `statistical_association`, `heuristic`,
`preliminary_hypothesis`, `validated_conclusion`. Definitions: [RESPONSE-STANDARD.md](RESPONSE-STANDARD.md#2-evidence-kinds).
No pilot result is a `validated_conclusion`.

## Citing

Cite the method's original papers (in `references`) and MycoView with the `api_version`, `method_version`,
`build_commit` and access date. Credit data sources as `provenance.sources` gives them.

## Feedback

Everything goes through GitHub so it stays public and attributable:
[open an issue](https://github.com/donnbialik/mycoview-website/issues/new/choose) (feature request, scientific
methodology proposal, validity or statistical concern, bug, data-quality issue, integration request, data-source
request, documentation). You do not need to write code to shape MycoView. See [CONTRIBUTING](../../.github/CONTRIBUTING.md).
