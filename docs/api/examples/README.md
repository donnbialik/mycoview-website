# API examples

Small, dependency-free examples for the MycoView research API. Each reads `MYCOVIEW_API` (default
`https://mycoview.com/api/v1`) so you can point it at a local copy (`npx wrangler pages dev public`, then
`MYCOVIEW_API=http://localhost:8788/api/v1`).

| File | Language | Shows |
|---|---|---|
| `site_characterization.py` | Python 3 (stdlib) | Vegetation and soil at collection sites, warnings, provenance |
| `completeness.py` | Python 3 (stdlib) | Completeness of a survey from a CSV of unit, taxon records |
| `sites.mjs` | JavaScript | Site batch, including an unsurveyed soil point |
| `completeness.mjs` | JavaScript | Two parks as incidence frequencies, with a below-threshold warning |

All examples print the API's warnings. Keep that habit in your own code.
