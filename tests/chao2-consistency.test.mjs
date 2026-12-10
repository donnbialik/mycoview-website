// Survey Report's Chao2 and sample coverage must come from the shared engine (tools/shared-engine/src/coverage.js),
// the same code as Coverage Check and the public API. Until Dec 2026 the page had its own formulas, which differed
// in edge cases; see docs/methods/2026-12-survey-report-shared-chao2.md (method version survey-chao2/2).
// Run: node --test tests/chao2-consistency.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const FHX = require('../tools/shared-engine/test/load.cjs');
const C = FHX.coverage;

const html = fs.readFileSync(new URL('../public/investigate/survey-report/index.html', import.meta.url), 'utf8');
const src = html.slice(html.indexOf('function chao2(units, m)'), html.indexOf('function accumulation('));
const surveyChao2 = new Function('FHX', `${src}; return chao2;`)(FHX);
const survey = (inc) => surveyChao2(new Map(inc.y.map((v, i) => [i, { days: new Set(Array.from({ length: v }, (_, j) => j)) }])), inc.T);

test('the page loads a byte-identical copy of the shared engine', () => {
  const served = fs.readFileSync(new URL('../public/investigate/shared/coverage.js', import.meta.url), 'utf8');
  const engine = fs.readFileSync(new URL('../tools/shared-engine/src/coverage.js', import.meta.url), 'utf8');
  assert.equal(served, engine, 'copy tools/shared-engine/src/coverage.js to public/investigate/shared/coverage.js');
  assert.match(html, /<script src="\/investigate\/shared\/coverage\.js"><\/script>/);
  assert.doesNotMatch(src, /Math\.exp\(1\.96/, 'no private Chao2 formula left in the page');
});

test('Survey Report equals the engine exactly, edge cases included', () => {
  const cases = [
    { T: 12, y: [1, 1, 1, 2, 2, 3, 5, 12, 1, 4] }, { T: 40, y: [1, 1, 1, 1, 1, 1, 2, 2, 2, 3, 3, 5, 8, 13, 21, 1, 1, 2, 4, 6] },
    { T: 10, y: [1, 1, 1, 1, 3, 4, 5, 6] }, { T: 8, y: [2, 2, 3, 4] }, { T: 9, y: [1, 3, 3, 4] }, { T: 60, y: Array.from({ length: 140 }, (_, i) => 1 + ((i * 37) % 23)) },
  ];
  for (const inc of cases) {
    const a = survey(inc), s = C.stats(inc), b = C.chao2(s);
    assert.deepEqual([a.S, a.Q1, a.Q2, a.U, a.est, a.lo, a.hi, a.cov], [s.Sobs, s.Q1, s.Q2, s.U, b.est, b.lcl, b.ucl, C.coverageAt(s, s.T)], JSON.stringify(inc));
  }
  // values the methods note reports
  assert.ok(Math.abs(survey({ T: 10, y: [1, 1, 1, 1, 3, 4, 5, 6] }).cov - 0.8307) < 1e-4);
  assert.equal(survey({ T: 9, y: [1, 3, 3, 4] }).cov, 1);
  assert.ok(survey({ T: 8, y: [2, 2, 3, 4] }).hi > 5, 'no zero-width interval when nothing is estimated undetected');
});

test('one date: no estimate, as before', () => {
  const a = survey({ T: 1, y: [1, 1, 1] });
  assert.equal(a.est, null); assert.equal(a.S, 3);
});
