// Two Chao2 implementations exist on the website: Survey Report's own chao2() (inline in its page) and the shared
// engine's coverage.js (Coverage Check and the public API). This test, written for the API readiness audit
// (docs/api/TOOL-READINESS-AUDIT.md, "Duplicate implementations"), checks where they agree and pins where they
// differ, so the difference stays documented until it is reviewed. It changes neither implementation.
// Run: node --test tests/chao2-consistency.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../tools/shared-engine/test/load.cjs').coverage;

const html = fs.readFileSync(new URL('../public/investigate/survey-report/index.html', import.meta.url), 'utf8');
const src = html.slice(html.indexOf('function chao2(units, m)'), html.indexOf('function accumulation('));
const surveyChao2 = new Function(`${src}; return chao2;`)();
const survey = (inc) => surveyChao2(new Map(inc.y.map((v, i) => [i, { days: new Set(Array.from({ length: v }, (_, j) => j)) }])), inc.T);
const engine = (inc) => { const s = C.stats(inc); return { ...C.chao2(s), cov: C.coverageAt(s, s.T) }; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('agree: Chao2 point estimate in every case; interval and coverage when there are singletons and doubletons', () => {
  const cases = [{ T: 12, y: [1, 1, 1, 2, 2, 3, 5, 12, 1, 4] }, { T: 40, y: [1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 5, 8, 13, 21, 1, 1, 2, 4, 6] }, { T: 10, y: [1, 1, 1, 1, 3, 4, 5, 6] }, { T: 8, y: [2, 2, 3, 4] }, { T: 9, y: [1, 3, 3, 4] }];
  for (const inc of cases) near(survey(inc).est, engine(inc).est, 1e-9, 'estimate');
  for (const inc of cases.slice(0, 2)) {
    const a = survey(inc), b = engine(inc);
    near(a.lo, b.lcl, 1e-3, 'lower'); near(a.hi, b.ucl, 5e-3, 'upper (1.96 vs the exact normal quantile)'); near(a.cov, b.cov, 1e-12, 'coverage');
  }
});

test('KNOWN DIFFERENCES (pinned for review, not yet resolved)', () => {
  // 1. No doubletons (Q2 = 0, Q1 > 1): Survey Report's coverage uses 1 - Q1/U; the engine follows iNEXT (Chat.Sam).
  let inc = { T: 10, y: [1, 1, 1, 1, 3, 4, 5, 6] };
  near(survey(inc).cov, 1 - 4 / 22, 1e-12, 'survey'); near(engine(inc).cov, 0.8307, 1e-4, 'engine');
  // 2. Nothing undetected (f0 = 0): Survey Report collapses the interval to [Sobs, Sobs]; the engine gives iNEXT's interval.
  inc = { T: 8, y: [2, 2, 3, 4] };
  assert.deepEqual([survey(inc).lo, survey(inc).hi], [4, 4]); assert.ok(engine(inc).ucl > 5);
  // 3. One singleton, no doubletons: coverage 1 - 1/11 (survey) vs 1 (engine).
  inc = { T: 9, y: [1, 3, 3, 4] };
  near(survey(inc).cov, 1 - 1 / 11, 1e-12, 'survey'); assert.equal(engine(inc).cov, 1);
});
