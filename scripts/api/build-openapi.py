# Writes api/openapi.json, the OpenAPI 3.1 description of the public research API (/api/v1/).
# Run from the repo root: python3 scripts/api/build-openapi.py
# The spec is kept as a script so shared pieces (the response envelope) are written once.
import json, pathlib

env_props = {
    "schema": {"type": "string", "const": "mycoview-response/1"},
    "api_version": {"type": "string", "examples": ["1.0.0-pilot.2"]},
    "request": {"type": "object", "properties": {"endpoint": {"type": "string"}, "method": {"type": "string"}, "received_at": {"type": "string", "format": "date-time"}}},
    "tool": {"$ref": "#/components/schemas/Tool"},
    "parameters": {"type": "object", "description": "The parameters actually applied, including defaults."},
    "results": {"description": "Endpoint-specific results (see each endpoint)."},
    "evidence": {"type": "object", "description": "What kind of claim each result field is.", "properties": {
        "fields": {"type": "object", "additionalProperties": {"type": "object", "required": ["kind"], "properties": {"kind": {"$ref": "#/components/schemas/EvidenceKind"}, "note": {"type": "string"}}}},
        "vocabulary": {"type": "string"}}},
    "sample": {"type": "object", "description": "Sample sizes."},
    "uncertainty": {"type": "object", "description": "Which uncertainty measures are given, and which are not."},
    "completeness": {"type": "object", "description": "Data completeness indicators."},
    "provenance": {"type": "object", "properties": {"sources": {"type": "array", "items": {"$ref": "#/components/schemas/Source"}}}},
    "interpretation": {"type": "object", "required": ["means", "does_not_mean"], "properties": {"means": {"type": "array", "items": {"type": "string"}}, "does_not_mean": {"type": "array", "items": {"type": "string"}}}},
    "limitations": {"type": "array", "items": {"type": "string"}},
    "warnings": {"type": "array", "items": {"$ref": "#/components/schemas/Warning"}},
    "references": {"type": "array", "items": {"type": "object", "properties": {"citation": {"type": "string"}, "doi": {"type": "string"}, "url": {"type": "string"}}}},
    "reproducibility": {"type": "object", "properties": {"engine_source": {"type": "string"}, "build_commit": {"type": ["string", "null"]}, "deterministic": {"type": "boolean"}, "notes": {"type": "array", "items": {"type": "string"}}}},
}
layer_common = {"retrieved_at": {"type": ["string", "null"], "format": "date-time"}, "cache": {"type": "string", "enum": ["hit", "miss", "none"]}, "reason": {"type": "string"}, "source": {"type": "string"}}
problem = {"$ref": "#/components/responses/Problem"}


def enveloped(results_schema, description):
    return {"description": description, "content": {"application/json": {"schema": {"allOf": [
        {"$ref": "#/components/schemas/Envelope"},
        {"type": "object", "properties": {"results": results_schema}}]}}}}


site_results = {"type": "array", "items": {"$ref": "#/components/schemas/SiteResult"}}
completeness_results = {"oneOf": [{"$ref": "#/components/schemas/CompletenessResult"}, {"type": "array", "items": {"$ref": "#/components/schemas/CompletenessResult"}}]}

spec = {
    "openapi": "3.1.0",
    "info": {
        "title": "MycoView public research API",
        "version": "1.0.0-pilot.2",
        "summary": "Free, open access to MycoView's mycological analysis engines.",
        "description": "Pilot of MycoView's public API. Every analytical response is a `mycoview-response/1` envelope carrying the method and version, data sources and retrieval dates, parameters applied, sample sizes, uncertainty, the evidence kind of each result, limitations, interpretation guidance (what results mean and do not mean) and references. Endpoints are experimental, and each response reports its scientific validation status. See docs/api/DEVELOPER-GUIDE.md and docs/api/RESPONSE-STANDARD.md.",
        "license": {"name": "Data in responses: see provenance.sources[].license", "url": "https://github.com/donnbialik/mycoview-website"},
        "contact": {"name": "MycoView", "url": "https://github.com/donnbialik/mycoview-website/issues/new/choose"},
    },
    "servers": [{"url": "https://mycoview.com/api/v1"}],
    "tags": [{"name": "ecology", "description": "Ecological analysis"}, {"name": "preview", "description": "Tools open for testing before scientific validation. They compute only on submitted data, every answer starts with a preview-not-validated warning, and they may change without a new API version."}, {"name": "meta", "description": "About the API"}],
    "paths": {
        "/": {"get": {"tags": ["meta"], "summary": "API index", "operationId": "getIndex", "responses": {"200": {"description": "Endpoints, version and evidence vocabulary", "content": {"application/json": {"schema": {"type": "object"}}}}}}},
        "/openapi.json": {"get": {"tags": ["meta"], "summary": "This specification", "operationId": "getSpec", "responses": {"200": {"description": "OpenAPI 3.1 document", "content": {"application/json": {"schema": {"type": "object"}}}}}}},
        "/ecology/site": {"get": {
            "tags": ["ecology"], "operationId": "getSite", "summary": "Mapped vegetation type and soil at one coordinate",
            "description": "Collection-site environmental characterization: the LANDFIRE Existing Vegetation Type of the 30 m pixel and the SSURGO soil map unit containing the coordinate, from the same engine as the website's Ecology Profile and Habitat Profiler. United States only. It reports what national maps show and makes no claim about the fungus. GET puts the coordinate in the URL, where hosting logs can record it; use POST /ecology/sites for sensitive or unpublished localities.",
            "parameters": [
                {"name": "lat", "in": "query", "required": True, "schema": {"type": "number", "minimum": -90, "maximum": 90}, "description": "Latitude, decimal degrees WGS84; rounded to 5 decimals (about 1 m)."},
                {"name": "lon", "in": "query", "required": True, "schema": {"type": "number", "minimum": -180, "maximum": 180}, "description": "Longitude, decimal degrees WGS84."},
                {"name": "uncertainty_m", "in": "query", "schema": {"type": "number", "minimum": 0, "maximum": 1000000}, "description": "Coordinate uncertainty in metres (e.g. iNaturalist positional accuracy). Drives warnings; values are not changed."},
                {"name": "layers", "in": "query", "schema": {"type": "string", "default": "vegetation,soil"}, "description": "Comma-separated subset of vegetation, soil."},
                {"name": "id", "in": "query", "schema": {"type": "string", "maxLength": 64}, "description": "Your label for the point, echoed back."},
            ],
            "responses": {"200": enveloped(site_results, "Envelope; results holds one SiteResult"), "400": problem, "404": problem},
        }},
        "/ecology/sites": {"post": {
            "tags": ["ecology"], "operationId": "postSites", "summary": "Mapped vegetation type and soil at up to 8 coordinates",
            "requestBody": {"required": True, "content": {"application/json": {
                "schema": {"type": "object", "required": ["points"], "properties": {
                    "points": {"type": "array", "minItems": 1, "maxItems": 8, "items": {"type": "object", "required": ["lat", "lon"], "properties": {"lat": {"type": "number"}, "lon": {"type": "number"}, "uncertainty_m": {"type": "number"}, "id": {"type": "string", "maxLength": 64}}}},
                    "layers": {"oneOf": [{"type": "string"}, {"type": "array", "items": {"type": "string", "enum": ["vegetation", "soil"]}}]}}},
                "example": {"points": [{"id": "iNat 123456789", "lat": 41.2, "lon": -81.57, "uncertainty_m": 10}], "layers": ["vegetation", "soil"]}}}},
            "responses": {"200": enveloped(site_results, "Envelope; results holds one SiteResult per point, in order"), "400": problem, "413": problem, "415": problem},
        }},
        "/ecology/completeness": {"post": {
            "tags": ["ecology"], "operationId": "postCompleteness", "summary": "Inventory completeness from incidence data",
            "description": "Incidence-based sample coverage, Chao2 with a log-normal interval, effort to reach target coverage and the expected new taxa from 10 more sampling units, from the same engine as the website's Coverage Check (which uses visit-days as sampling units). Send incidence frequencies {T, y} or the list of taxa recorded in each sampling unit. Data are processed in memory and not stored.",
            "requestBody": {"required": True, "content": {"application/json": {
                "schema": {"type": "object", "properties": {
                    "incidence": {"$ref": "#/components/schemas/Incidence"},
                    "visits": {"type": "array", "maxItems": 10000, "description": "One array of taxon keys per sampling unit; an empty array is a unit with nothing recorded.", "items": {"type": "array", "items": {"oneOf": [{"type": "string", "minLength": 1, "maxLength": 200}, {"type": "integer"}]}}},
                    "id": {"type": "string", "maxLength": 64},
                    "datasets": {"type": "array", "maxItems": 10, "items": {"type": "object", "properties": {"id": {"type": "string"}, "incidence": {"$ref": "#/components/schemas/Incidence"}, "visits": {"type": "array"}}}},
                    "targets": {"type": "array", "maxItems": 4, "items": {"type": "number", "exclusiveMinimum": 0, "exclusiveMaximum": 1}, "default": [0.8, 0.9]},
                    "conf": {"type": "number", "minimum": 0.8, "maximum": 0.99, "default": 0.95},
                    "curve": {"oneOf": [{"type": "boolean"}, {"type": "object", "properties": {"knots": {"type": "integer", "minimum": 2, "maximum": 60, "default": 40}}}], "default": False}}},
                "examples": {
                    "frequencies": {"value": {"incidence": {"T": 12, "y": [1, 1, 1, 2, 2, 3, 5, 12, 1, 4]}}},
                    "visits": {"value": {"id": "Furnace Run 2025", "visits": [["Amanita flavoconia", "Russula sp. 'QUE01'"], ["Amanita flavoconia"], []]}}}}}},
            "responses": {"200": enveloped(completeness_results, "Envelope; results is one CompletenessResult, or an array when datasets was sent"), "400": problem, "413": problem, "415": problem},
        }},
        "/preview/habitat-compare": {"post": {
            "tags": ["preview"], "operationId": "postHabitatCompare", "summary": "PREVIEW: how categories differ between finds and a background (Habitat Profiler statistics)",
            "description": "Not validated; for testing. For each categorical variable (e.g. vegetation physiognomy, soil drainage, slope class), compares how often each category occurs at finds and in a background you supply: smoothed ratio, two-sided Fisher exact test, and MycoView's evidence label. For paired numeric variables (e.g. elevation), tests whether finds sit higher or lower than the median of their own surroundings (sign test). No correction for multiple comparisons; results depend on the background you choose.",
            "requestBody": {"required": True, "content": {"application/json": {
                "schema": {"type": "object", "properties": {
                    "categorical": {"type": "object", "maxProperties": 12, "additionalProperties": {"type": "object", "required": ["finds", "background"], "properties": {"finds": {"type": "array", "maxItems": 5000, "items": {"type": ["string", "integer", "null"]}}, "background": {"type": "array", "maxItems": 5000, "items": {"type": ["string", "integer", "null"]}}}}},
                    "paired": {"type": "object", "maxProperties": 6, "additionalProperties": {"type": "array", "maxItems": 1000, "items": {"type": "object", "required": ["find", "background"], "properties": {"find": {"type": ["number", "null"]}, "background": {"type": "array", "maxItems": 200, "items": {"type": ["number", "null"]}}}}}}}},
                "example": {"categorical": {"physiognomy": {"finds": ["Hardwood", "Hardwood", "Conifer-Hardwood", "Hardwood", "Riparian"], "background": ["Hardwood", "Herbaceous", "Developed", "Conifer", "Hardwood", "Herbaceous", "Shrubland", "Developed", "Hardwood", "Herbaceous"]}}, "paired": {"elevation_m": [{"find": 291, "background": [270, 284, 266, 301]}, {"find": 305, "background": [288, 290, 279]}]}}}}},
            "responses": {"200": enveloped({"type": "object"}, "Envelope; results.categorical[variable].categories[] and results.paired[variable]"), "400": problem, "413": problem, "415": problem},
        }},
        "/preview/seasonality": {"post": {
            "tags": ["preview"], "operationId": "postSeasonality", "summary": "PREVIEW: when observations peak in the year (Seasonality Explorer statistics)",
            "description": "Not validated; for testing. From one date per observation: counts per week or month, the season window(s) (middle 80% of observations in each flush), the peak, how far the season edges could move (400 resamples of whole years), and MycoView's confidence rating. Optionally pass observers (for the few-observers check) and baseline_dates with metric 'share' to adjust for observer effort. Observation timing reflects when people search as well as fruiting.",
            "requestBody": {"required": True, "content": {"application/json": {
                "schema": {"type": "object", "required": ["dates"], "properties": {
                    "dates": {"type": "array", "maxItems": 50000, "items": {"type": "string", "format": "date"}},
                    "observers": {"type": "array", "items": {"type": ["string", "integer"]}, "description": "One per date, same order"},
                    "resolution": {"type": "string", "enum": ["week", "month"], "default": "week"},
                    "metric": {"type": "string", "enum": ["count", "share"], "default": "count"},
                    "baseline_dates": {"type": "array", "items": {"type": "string", "format": "date"}, "description": "Required for metric share: e.g. all fungi observations in the same area and years"},
                    "observers_chosen": {"type": "boolean", "default": False, "description": "true if you picked these observers on purpose (the few-observers check is then skipped, as on the website)"}}},
                "example": {"resolution": "month", "dates": ["2023-08-14", "2023-08-20", "2023-09-02", "2024-07-30", "2024-08-11", "2024-08-25", "2025-08-03", "2025-09-12"], "observers": ["a", "b", "a", "c", "a", "d", "b", "c"]}}}},
            "responses": {"200": enveloped({"type": "object"}, "Envelope; results.per_period[], results.season, results.edge_uncertainty, results.confidence"), "400": problem, "413": problem, "415": problem},
        }},
    },
    "components": {
        "responses": {"Problem": {"description": "RFC 9457 problem details", "content": {"application/problem+json": {"schema": {"$ref": "#/components/schemas/Problem"}}}}},
        "schemas": {
            "EvidenceKind": {"type": "string", "enum": ["direct_observation", "derived_measurement", "model_based_estimate", "statistical_association", "heuristic", "preliminary_hypothesis", "validated_conclusion"]},
            "Tool": {"type": "object", "required": ["id", "method_version", "lifecycle", "validation_status"], "properties": {"access": {"type": "string", "enum": ["preview"], "description": "Present on preview endpoints: open for testing, not validated"}, "id": {"type": "string"}, "name": {"type": "string"}, "method_version": {"type": "string"}, "engine": {"type": "string"}, "website_equivalents": {"type": "array", "items": {"type": "string"}}, "lifecycle": {"type": "string", "enum": ["experimental", "beta", "stable", "archived"]}, "validation_status": {"type": "string", "enum": ["not-evaluated", "under-review", "validated-for-scope"]}, "validation_scope": {"type": "string"}}},
            "Source": {"type": "object", "properties": {"id": {"type": "string"}, "name": {"type": "string"}, "publisher": {"type": "string"}, "version": {"type": "string"}, "resolution": {"type": "string"}, "coverage": {"type": "string"}, "license": {"type": "string"}, "url": {"type": "string"}, "retrieved_at": {}}},
            "Warning": {"type": "object", "required": ["code", "message"], "properties": {"code": {"type": "string"}, "message": {"type": "string"}}},
            "Envelope": {"type": "object", "required": list(env_props.keys()), "properties": env_props},
            "SiteResult": {"type": "object", "properties": {
                "id": {"type": ["string", "null"]},
                "point": {"type": "object", "properties": {"lat": {"type": "number"}, "lon": {"type": "number"}}},
                "uncertainty_m": {"type": ["number", "null"]},
                "vegetation": {"type": "object", "properties": {"status": {"type": "string", "enum": ["ok", "no-data", "unknown-class", "outside-coverage", "unavailable"]}, "value": {"type": ["integer", "null"]}, "name": {"type": ["string", "null"]}, "physiognomy": {"type": ["string", "null"]}, "group": {"type": ["string", "null"]}, "note": {"type": "string"}, **layer_common}},
                "soil": {"type": "object", "properties": {"status": {"type": "string", "enum": ["ok", "no-data", "not-surveyed", "unavailable"]}, "mapunit": {"type": ["string", "null"]}, "components": {"type": "array", "items": {"type": "object", "properties": {"name": {"type": "string"}, "percent": {"type": ["number", "null"]}, "drainage": {"type": ["string", "null"]}, "subgroup": {"type": ["string", "null"]}, "order": {"type": ["string", "null"]}, "phSurface": {"type": ["number", "null"]}, "textureSurface": {"type": ["string", "null"]}}}}, **layer_common}}}},
            "Incidence": {"type": "object", "required": ["T", "y"], "properties": {"T": {"type": "integer", "minimum": 0, "maximum": 10000, "description": "Number of sampling units"}, "y": {"type": "array", "maxItems": 5000, "items": {"type": "integer", "minimum": 0}, "description": "For each taxon, the number of sampling units it was recorded in (0..T)"}}},
            "CompletenessResult": {"type": "object", "properties": {
                "id": {"type": ["string", "null"]},
                "input": {"type": "string", "enum": ["incidence", "visits"]},
                "counts": {"type": "object", "properties": {"sampling_units": {"type": "integer"}, "taxa_observed": {"type": "integer"}, "incidences": {"type": "integer"}, "singletons": {"type": "integer"}, "doubletons": {"type": "integer"}, "frequency_counts_1_to_10": {"type": "array", "items": {"type": "integer"}}}},
                "sample_coverage": {"type": "object", "properties": {"estimate": {"type": ["number", "null"]}, "method": {"type": "string"}}},
                "chao2": {"type": "object", "properties": {"estimate": {"type": ["number", "null"]}, "se": {"type": ["number", "null"]}, "ci_lower": {"type": ["number", "null"]}, "ci_upper": {"type": ["number", "null"]}, "conf": {"type": "number"}, "interval": {"type": "string"}, "form": {"type": "string", "enum": ["classic", "no doubletons", "no undetected", "none"]}}},
                "effort_to_target": {"type": ["object", "null"], "additionalProperties": {"type": ["object", "null"], "properties": {"total_sampling_units": {"type": "number"}, "additional_sampling_units": {"type": "number"}, "method": {"type": "string"}, "beyond_double": {"type": "boolean"}}}},
                "expected_new_taxa_next_10_units": {"type": ["number", "null"]},
                "sufficiency": {"type": "object", "properties": {"meets_mycoview_display_threshold": {"type": "boolean"}, "threshold": {"type": "object"}}},
                "curve": {"type": "array", "items": {"type": "object", "properties": {"sampling_units": {"type": "number"}, "richness": {"type": ["number", "null"]}, "coverage": {"type": ["number", "null"]}, "method": {"type": "string"}}}}}},
            "Problem": {"type": "object", "required": ["type", "title", "status", "code"], "properties": {"type": {"type": "string"}, "title": {"type": "string"}, "status": {"type": "integer"}, "code": {"type": "string"}, "detail": {"type": "string"}, "instance": {"type": "string"}, "errors": {"type": "array", "items": {"type": "object", "properties": {"field": {"type": "string"}, "message": {"type": "string"}}}}}},
        },
    },
}

out = pathlib.Path(__file__).resolve().parents[2] / "api" / "openapi.json"
text = json.dumps(spec, indent=2, ensure_ascii=False)
out.write_text(text + "\n")
# The API serves the spec from a JS module: JSON imports (import ... with {type: 'json'}) are not supported by
# every bundler Cloudflare Pages has used, so the router does not rely on them.
mod = out.parent / "server" / "openapi-spec.js"
mod.write_text("// Generated by scripts/api/build-openapi.py from the same data as api/openapi.json. Do not edit.\nexport default " + text + ";\n")
print("wrote", out, "and", mod)
