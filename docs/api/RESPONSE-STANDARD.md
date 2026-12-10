# Scientific response and metadata standard: `mycoview-response/1`

Status: **pilot standard**, used by every analytical endpoint under `/api/v1/`. Implemented in
`api/server/envelope.js`; schema in `api/openapi.json` (`#/components/schemas/Envelope`).

The purpose is simple: **no number leaves MycoView without what it rests on.** An API makes it easy to lift a
value out of its context and paste it into a spreadsheet or a paper. The envelope travels with the value, so the
context can travel too.

## 1. Sections every response carries

All sections are always present (empty when not applicable), so a program can rely on the shape.

| Section | What it holds | Brief requirement it answers |
|---|---|---|
| `schema` | `"mycoview-response/1"` | Machine-readable contract |
| `api_version` | e.g. `1.0.0-pilot.1` | API version |
| `request` | endpoint, method, received time | Reproducibility |
| `tool` | id, name, **method_version**, engine file, website equivalents, **lifecycle**, **validation_status**, validation_scope | Tool and methodology version; scientific validation status |
| `parameters` | every parameter actually applied, defaults included | Analytical parameters; filtering and exclusion criteria |
| `results` | the answer | |
| `evidence.fields` | for each result field, its **evidence kind** (below) and a note | Distinguish observations, measurements, associations, estimates, heuristics, hypotheses, conclusions |
| `sample` | sample sizes (points, sampling units, taxa, datasets) | Sample sizes |
| `uncertainty` | which uncertainty measures are given, and which are **not** | Relevant uncertainty measures |
| `completeness` | how much of the request could be answered, per layer or dataset | Data completeness indicators |
| `provenance.sources` | each data source: publisher, version, resolution, coverage, **license**, URL, **retrieved_at** | Data sources and provenance; retrieval dates |
| `interpretation.means` / `.does_not_mean` | plain statements | Interpretation warnings |
| `limitations` | known limitations of the method and data | Known limitations |
| `warnings` | `{code, message}` items specific to this request | Interpretation warnings |
| `references` | citations, with DOI or URL | Supporting literature |
| `reproducibility` | engine source URL, build commit, whether deterministic, notes | Reproducibility information |

## 2. Evidence kinds

Every result field is labelled with one kind. They run from least to most inferred:

| Kind | Meaning | Pilot examples |
|---|---|---|
| `direct_observation` | Recorded as observed | (none yet; e.g. an observation's date) |
| `derived_measurement` | Computed exactly from the inputs, no model | Counts of sampling units, singletons, doubletons |
| `model_based_estimate` | Depends on a statistical or mapping model and its assumptions | Chao2, sample coverage; a LANDFIRE vegetation class; a SSURGO map unit |
| `statistical_association` | A pattern in data; not a biological relationship | (future: co-occurrence, enrichment) |
| `heuristic` | Rule of thumb or working threshold | Coverage Check's 10-unit / 30-taxon display threshold |
| `preliminary_hypothesis` | An untested idea suggested by data | (future) |
| `validated_conclusion` | Method validated for this scope, with documented evidence | **Not used by any pilot endpoint; tests forbid it** |

Mapped classes (vegetation type, soil map unit) are labelled `model_based_estimate`, not observations: LANDFIRE
classes are modelled from satellite imagery and plots, and a soil map unit is an interpreted mix of soils.

## 3. Rules for what an endpoint may say

1. **Never more certain than the evidence.** If a quantity cannot be estimated well (too few sampling units, all
   singletons, extrapolation past twice the sample, coordinate far less precise than the map), say so in
   `warnings`; never hide it and never silently drop it.
2. **Answer with nulls and warnings rather than invented values.** Refuse (HTTP 400) only input that is invalid,
   not input that is merely weak; weak input gets an answer plus warnings, because a researcher may need to
   report that their data are insufficient.
3. **Co-occurrence is not association; association is not interaction.** A future co-occurrence endpoint must
   label its output `statistical_association` and state in `does_not_mean` that it does not establish a
   mycorrhizal relationship, host specificity or any direct biological link.
4. **Enrichment statistics from iNaturalist** must report, or explicitly disclaim, sampling bias, coordinate
   uncertainty and obscuring, observation density, spatial autocorrelation, background choice and uneven effort,
   and must correct for, or plainly state the absence of, correction for multiple comparisons.
5. **Thresholds are heuristics.** Any cut-off MycoView uses to show or hide a result is labelled `heuristic` and
   reported with its value.
6. **`validated_conclusion` requires a documented validation** for a stated scope, reviewed outside the code
   change that claims it. The registry's `validated-for-scope` status follows the same rule.

## 4. Method changes

Refactoring software must not change a method. A method change (a different formula, threshold, default,
filter, data source or data version that changes answers):

1. gets a new `method_version`;
2. is written up in a methods note: what changes, why, evidence, effect on example results;
3. is reviewed separately from the code that implements it (issue template: *Scientific methodology proposal*);
4. is announced in the API changelog; the old version stays available or documented for reproducing past results.

Upstream data updates (a new LANDFIRE release, SSURGO's nightly refresh) are data-version changes: they are
recorded through `provenance.sources[].version` and `retrieved_at`, not hidden.

## 5. Errors

Errors use RFC 9457 `application/problem+json`: `type`, `title`, `status`, `code`, `detail`, `instance`, and
`errors[]` with the offending `field` and a message. A batch with any invalid item is refused whole, before any
lookup, so a caller never gets a silently partial answer. Internal failures return a generic 500 that leaks no
detail; upstream failures for one layer are reported as that layer's `status: "unavailable"` with a warning.
