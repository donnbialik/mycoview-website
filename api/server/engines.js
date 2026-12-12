// The analytical engines the public API exposes. Nothing here is a second implementation: each import is the
// exact source file the website already runs, so a result from /api/v1/ and a result on the website page come
// from the same code (see docs/api/ARCHITECTURE.md, "One engine, two front ends").
//
//   - env/server/env-api.js: the vegetation and soil lookups behind the website's /api/env/ relay, used by the
//     Ecology Profile and Habitat Profiler pages.
//   - tools/shared-engine/src/core.js + coverage.js: the shared field-tool engine. coverage.js is inlined into
//     the Coverage Check page by tools/coverage-check/build.cjs; here it is loaded as a module. Both files attach
//     to a global FHX object (they were written as browser scripts), so importing them for their side effect is
//     enough. core.js supplies FHX.rng, which coverage.js uses for reproducible bootstraps.
import { parsePoint, vegetationAt, soilAt, landfireRegion } from '../../env/server/env-api.js';
import '../../tools/shared-engine/src/core.js';
import '../../tools/shared-engine/src/coverage.js';
// Page engines for the preview endpoints (browser scripts that attach MVHabitatStats and MVSeasonality).
import '../../public/investigate/shared/habitat-stats.js';
import '../../public/investigate/shared/seasonality.js';

export const env = { parsePoint, vegetationAt, soilAt, landfireRegion };
export const coverage = globalThis.FHX.coverage;
export const FHX_VERSION = globalThis.FHX.VERSION;
export const habitat = globalThis.MVHabitatStats;
export const seasonality = globalThis.MVSeasonality;
