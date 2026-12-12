// The Habitat Profiler and Seasonality Explorer statistics were moved out of their pages into shared engine files
// (public/investigate/shared/habitat-stats.js, seasonality.js) in Dec 2026, so the pages and the public API run the
// same code. The expected values in tests/fixtures/preview/ were recorded from the pages' own inline functions
// BEFORE the move; these tests prove the move changed nothing, and that neither page keeps a private copy.
// Run: node --test tests/preview-engines.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const fixture = (n) => JSON.parse(read(`./fixtures/preview/${n}.json`));
function loadEngine(file, name) { const ctx = vm.createContext({}); vm.runInContext(read(file), ctx); return ctx[name]; }
const H = loadEngine('../public/investigate/shared/habitat-stats.js', 'MVHabitatStats');
const S = loadEngine('../public/investigate/shared/seasonality.js', 'MVSeasonality');
const same = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));

test('habitat engine reproduces the page’s pre-move outputs', () => {
  const { cases } = fixture('habitat-cases'), want = fixture('habitat-expected');
  for (const [k, c] of Object.entries(cases)) {
    const lr = H.lrTable(c.F, c.B);
    same({ compareCat: H.compareCat(c.F, c.B), lr: Object.fromEntries([...lr]), lrUnseen: lr.unseen }, want[k]);
  }
  same([[12, 20], [3, 15], [0, 0], [7, 7], [1, 9]].map(([k, n]) => H.signP(k, n)), want.signP);
  same([[5, 10, 3, 40], [0, 5, 9, 2], [10, 0, 0, 10], [1, 1, 1, 1]].map((a) => H.fisherP(...a)), want.fisher);
  same([H.median([3, 1, 2]), H.median([4, 1, 3, 2]), H.median([])], want.median);
  same([H.quantile([5, 1, 4, 2, 3], 0.2), H.quantile([5, 1, 4, 2, 3], 0.8)], want.quantile);
});

test('seasonality engine reproduces the page’s pre-move outputs', () => {
  const { cases } = fixture('season-cases'), want = fixture('season-expected');
  for (const [k, ds] of Object.entries(cases)) {
    same(S.analyse(ds, false), want[k].count);
    if (want[k].share) same(S.analyse(ds, true), want[k].share);
  }
  same([0, 1, 5, 40, 200].map(S.countRange), want.countRange);
  same([[3, 100], [0, 60], [50, 50]].map(([c, b]) => S.shareRange(c, b)), want.shareRange);
  same(['2021-01-01', '2020-12-31', '2024-12-30', '2026-06-15'].map((d) => S.isoInfo(new Date(d + 'T00:00:00Z'))), want.isoInfo);
});

test('the pages load the shared engines and keep no private copy of the statistics', () => {
  const hp = read('../public/investigate/habitat-profiler/index.html');
  assert.match(hp, /<script src="\/investigate\/shared\/habitat-stats\.js"><\/script>/);
  assert.match(hp, /= MVHabitatStats;/);
  for (const fn of ['function fisherP', 'function signP', 'function compareCat', 'function lrTable', 'const median =', 'const quantile =']) assert.ok(!hp.includes(fn), `page still defines ${fn}`);
  const se = read('../public/investigate/seasonality-explorer/index.html');
  assert.match(se, /<script src="\/investigate\/shared\/seasonality\.js"><\/script>/);
  assert.match(se, /= MVSeasonality;/);
  for (const fn of ['function seasonStats', 'function seasonPlan', 'function edgeUncertainty', 'function assess', 'function isoInfo', 'const BASE_MIN =', 'const MIN_N =']) assert.ok(!se.includes(fn), `page still defines ${fn}`);
  assert.match(se, /function analyse\(ds\) \{ return MVSeasonality\.analyse\(ds, state\.metric === 'share'\); \}/);
});
