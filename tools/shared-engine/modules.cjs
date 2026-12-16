// The shared engine: data access, caching, places and sampling math used by the
// Workbench field tools (Spot Finder, and the planned sampling-coverage tool).
// Each tool's build.cjs inlines these files, in this order, before its own page module.
// COVERAGE_MODULES are extra modules that only Coverage Check inlines (after ENGINE_MODULES), so
// tools that don't need them, such as Spot Finder, are built exactly as before.
const path = require('path');
module.exports = {
  ENGINE_DIR: __dirname,
  ENGINE_MODULES: ['data/evt_lookup.js', 'data/presets_oh.js', 'src/core.js', 'src/geo.js', 'src/sources.js', 'src/atlas.js', 'src/analysis.js', 'src/pipeline.js'],
  COVERAGE_MODULES: ['src/coverage.js', 'src/canada.js', 'src/survey.js', 'src/returns.js'],
};
