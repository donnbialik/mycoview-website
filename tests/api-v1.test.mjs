// Public research API /api/v1/ (pilot). No network: upstream services are replaced by recorded-shape fixtures.
// Run: node --test tests/api-v1.test.mjs
//
// What this proves:
//   1. Parity: for identical inputs, the API returns exactly the values the website returns
//      (site: the /api/env/ relay the Ecology Profile and Habitat Profiler call; completeness: the coverage engine
//      as the Coverage Check page runs it, loaded the browser way, and the page's built HTML carries that same file).
//   2. Every analytical response is a complete mycoview-response/1 envelope.
//   3. Malformed input, missing data, insufficient samples and scientific edge cases give clear, honest answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { onRequest } from '../functions/api/v1/[[path]].js';
import { onRequestGet as relayVeg } from '../functions/api/env/vegetation.js';
import { onRequestGet as relaySoil } from '../functions/api/env/soil.js';
import { EVIDENCE_KINDS } from '../api/server/envelope.js';
import { fakeFetch, withFetch, LANDFIRE_NODATA, LANDFIRE_UNKNOWN_CODE, SDA_EMPTY, SDA_NOTCOM } from './fixtures/api/upstream.mjs';

const require = createRequire(import.meta.url);
const ORIGIN = 'https://mycoview.com';
const spec = JSON.parse(fs.readFileSync(new URL('../api/openapi.json', import.meta.url), 'utf8'));

async function api(path, { method = 'GET', body, raw, type = 'application/json', fake = fakeFetch(), env = {} } = {}) {
  return withFetch(fake, async () => {
    const init = { method, headers: {} };
    if (body !== undefined || raw !== undefined) { init.body = raw ?? JSON.stringify(body); init.headers['content-type'] = type; }
    const res = await onRequest({ request: new Request(ORIGIN + path, init), env, waitUntil() {} });
    const text = await res.text();
    return { status: res.status, headers: Object.fromEntries(res.headers), body: text ? JSON.parse(text) : null };
  });
}
const relay = async (fn, qs, fake) => withFetch(fake, async () => (await fn({ request: new Request(`${ORIGIN}/api/env/x?${qs}`), waitUntil() {} })).json());

const REQUIRED = ['schema', 'api_version', 'request', 'tool', 'parameters', 'results', 'evidence', 'sample', 'uncertainty', 'completeness', 'provenance', 'interpretation', 'limitations', 'warnings', 'references', 'reproducibility'];
function assertEnvelope(b) {
  for (const k of REQUIRED) assert.ok(k in b, `envelope has ${k}`);
  assert.equal(b.schema, 'mycoview-response/1');
  assert.ok(b.tool.method_version && b.tool.lifecycle && b.tool.validation_status);
  assert.ok(Object.keys(b.evidence.fields).length > 0, 'every response classifies its results');
  for (const v of Object.values(b.evidence.fields)) { assert.ok(EVIDENCE_KINDS[v.kind]); assert.notEqual(v.kind, 'validated_conclusion', 'no pilot result may claim validation'); }
  assert.ok(b.interpretation.means.length && b.interpretation.does_not_mean.length, 'says what results mean and do not mean');
  assert.ok(b.limitations.length && b.references.length && b.provenance.sources.length);
  assert.ok(b.reproducibility.engine_source.startsWith('https://github.com/donnbialik/mycoview-website/'));
}
const strip = ({ status, retrieved_at, cache, ...rest }) => rest;
const relayValues = ({ available, ...rest }) => rest;

// ---------------- 1. parity: site characterization ----------------
const SITE_CASES = [
  ['forest pixel + two soil components', 'lat=41.2&lon=-81.57', {}],
  ['no-data pixel + no soil', 'lat=41.2&lon=-81.57', { landfire: LANDFIRE_NODATA, sda: SDA_EMPTY }],
  ['code missing from the class table', 'lat=41.2&lon=-81.57', { landfire: LANDFIRE_UNKNOWN_CODE }],
  ['outside LANDFIRE coverage', 'lat=51.5&lon=-0.12', { sda: SDA_EMPTY }],
  ['Alaska region', 'lat=61.2&lon=-149.9', {}],
  ['unsurveyed soil (NOTCOM)', 'lat=44&lon=-71.5', { sda: SDA_NOTCOM }],
  ['upstream failures', 'lat=41.2&lon=-81.57', { landfireStatus: 503, sdaStatus: 500 }],
  ['upstream unreachable', 'lat=41.2&lon=-81.57', { throwOn: 'usgs' }],
  ['unrounded input', 'lat=41.2000049&lon=-81.5700001', {}],
];
for (const [name, qs, opts] of SITE_CASES) {
  test(`parity, site: ${name}`, async () => {
    const web = { vegetation: await relay(relayVeg, qs, fakeFetch(opts)), soil: await relay(relaySoil, qs, fakeFetch(opts)) };
    const r = await api(`/api/v1/ecology/site?${qs}`, { fake: fakeFetch(opts) });
    assert.equal(r.status, 200);
    assertEnvelope(r.body);
    const got = r.body.results[0];
    assert.deepEqual(strip(got.vegetation), relayValues(web.vegetation), 'vegetation identical to the website relay');
    assert.deepEqual(strip(got.soil), relayValues(web.soil), 'soil identical to the website relay');
    // and the batch endpoint gives the same as the single one
    const u = new URLSearchParams(qs);
    const b = await api('/api/v1/ecology/sites', { method: 'POST', body: { points: [{ lat: Number(u.get('lat')), lon: Number(u.get('lon')) }] }, fake: fakeFetch(opts) });
    assert.equal(b.status, 200);
    assert.deepEqual(strip(b.body.results[0].vegetation), strip(got.vegetation));
    assert.deepEqual(strip(b.body.results[0].soil), strip(got.soil));
  });
}

test('site: statuses, provenance, retrieval dates, cache headers', async () => {
  let r = await api('/api/v1/ecology/site?lat=41.2&lon=-81.57&uncertainty_m=4&id=iNat%20123');
  const g = r.body.results[0];
  assert.equal(g.vegetation.status, 'ok'); assert.equal(g.soil.status, 'ok');
  assert.equal(g.id, 'iNat 123'); assert.equal(g.uncertainty_m, 4);
  assert.ok(Date.parse(g.vegetation.retrieved_at) && Date.parse(g.soil.retrieved_at));
  assert.deepEqual(r.body.provenance.sources.map((s) => s.id), ['landfire-evt', 'ssurgo']);
  assert.ok(r.body.provenance.sources.every((s) => /public domain/.test(s.license) && s.retrieved_at.earliest));
  assert.equal(r.body.warnings.length, 0, 'a precise coordinate with both layers gives no warnings');
  assert.match(r.headers['cache-control'], /max-age=86400/);
  assert.equal(r.headers['access-control-allow-origin'], '*');
  assert.equal(r.headers['x-mycoview-api-version'], '1.0.0-pilot.2');
  r = await api('/api/v1/ecology/site?lat=41.2&lon=-81.57&layers=soil');
  assert.equal(r.body.results[0].vegetation, undefined); assert.equal(r.body.results[0].soil.status, 'ok');
  assert.deepEqual(r.body.parameters.layers, ['soil']);
  r = await api('/api/v1/ecology/site?lat=41.2&lon=-81.57', { fake: fakeFetch({ landfireStatus: 503 }) });
  assert.equal(r.body.results[0].vegetation.status, 'unavailable');
  assert.ok(r.body.warnings.some((w) => w.code === 'upstream-unavailable' && w.layer === 'vegetation'));
  assert.equal(r.headers['cache-control'], 'no-store', 'a partial answer is not cached');
  r = await api('/api/v1/ecology/site?lat=51.5&lon=-0.12', { fake: fakeFetch({ sda: SDA_EMPTY }) });
  assert.equal(r.body.results[0].vegetation.status, 'outside-coverage'); assert.equal(r.body.results[0].soil.status, 'no-data');
  r = await api('/api/v1/ecology/site?lat=44&lon=-71.5&uncertainty_m=5', { fake: fakeFetch({ sda: SDA_NOTCOM }) });
  assert.equal(r.body.results[0].soil.status, 'not-surveyed'); assert.equal(r.body.results[0].soil.components[0].name, 'NOTCOM', 'values passed through as the website shows them');
  assert.deepEqual(r.body.warnings.map((w) => w.code), ['soil-not-surveyed']);
  assert.equal(r.body.sample.points_with_soil, 0, 'an unsurveyed point does not count as having soil data');
  r = await api('/api/v1/ecology/site?lat=41.2&lon=-81.57', { fake: fakeFetch({ landfire: LANDFIRE_UNKNOWN_CODE }) });
  assert.equal(r.body.results[0].vegetation.status, 'unknown-class');
  assert.ok(r.body.warnings.some((w) => w.code === 'unknown-vegetation-code'));
});

test('site: coordinate uncertainty warnings (obscured or approximate localities)', async () => {
  const codes = async (u) => (await api(`/api/v1/ecology/site?lat=41.2&lon=-81.57${u}`)).body.warnings.map((w) => w.code);
  assert.deepEqual(await codes(''), ['coordinate-uncertainty-unknown']);
  assert.deepEqual(await codes('&uncertainty_m=25'), []);
  assert.deepEqual(await codes('&uncertainty_m=200'), ['coordinate-uncertainty-exceeds-pixel']);
  assert.deepEqual(await codes('&uncertainty_m=28000'), ['coordinate-uncertainty-high'], 'an iNaturalist obscured box (~0.2 degrees)');
});

test('sites batch: order, ids, limit, one bad point refuses the whole batch', async () => {
  const pts = [{ id: 'a', lat: 41.2, lon: -81.57, uncertainty_m: 5 }, { id: 'b', lat: 51.5, lon: -0.12, uncertainty_m: 5 }];
  const f = fakeFetch();
  let r = await api('/api/v1/ecology/sites', { method: 'POST', body: { points: pts }, fake: f });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.results.map((x) => x.id), ['a', 'b']);
  assert.equal(r.body.sample.points_requested, 2);
  assert.equal(r.body.results[1].vegetation.status, 'outside-coverage');
  assert.equal(f.calls.filter((c) => c.url.includes('lfps')).length, 1, 'no LANDFIRE call outside its coverage');
  r = await api('/api/v1/ecology/sites', { method: 'POST', body: { points: Array.from({ length: 9 }, () => pts[0]) } });
  assert.equal(r.status, 413); assert.equal(r.body.code, 'batch-too-large');
  const f2 = fakeFetch();
  r = await api('/api/v1/ecology/sites', { method: 'POST', body: { points: [pts[0], { lat: 'x', lon: 1 }] }, fake: f2 });
  assert.equal(r.status, 400); assert.equal(r.body.errors[0].field, 'points[1]');
  assert.equal(f2.calls.length, 0, 'nothing is looked up when any point is invalid');
});

// ---------------- 1. parity: completeness ----------------
const FHX = require('../tools/shared-engine/test/load.cjs'); // the engine loaded the browser way, as the Coverage Check page inlines it
const INX = require('../tools/shared-engine/test/fixtures/inext-incidence.json');
const WEB = (inc) => FHX.coverage.summarize(inc, { B: 0 }); // tools/coverage-check/src/check.js, line ~100

test('parity, completeness: the Coverage Check page inlines this exact engine file', () => {
  const page = fs.readFileSync(new URL('../public/investigate/coverage-check/index.html', import.meta.url), 'utf8');
  const engine = fs.readFileSync(new URL('../tools/shared-engine/src/coverage.js', import.meta.url), 'utf8');
  assert.ok(page.includes(engine), 'the built page contains coverage.js byte for byte (rebuild with node tools/coverage-check/build.cjs if this fails)');
  const check = fs.readFileSync(new URL('../tools/coverage-check/src/check.js', import.meta.url), 'utf8');
  assert.match(check, /C\.summarize\(s\.inc, \{ B: 0 \}\)/, 'the page calls summarize without a bootstrap, as the API does');
});

const datasets = [
  ['iNEXT ant 50 m', { T: INX.ant.h50m[0], y: INX.ant.h50m.slice(1) }],
  ['iNEXT ant 500 m', { T: INX.ant.h500m[0], y: INX.ant.h500m.slice(1) }],
  ['small classic', { T: 12, y: [1, 1, 1, 2, 2, 3, 5, 12, 1, 4] }],
  ['no doubletons', { T: 10, y: [1, 1, 1, 1, 3, 4, 5, 6] }],
  ['no singletons', { T: 8, y: [2, 2, 3, 4] }],
  ['park-sized', { T: 60, y: Array.from({ length: 140 }, (_, i) => 1 + ((i * 37) % 23)) }],
];
for (const [name, inc] of datasets) {
  test(`parity, completeness: ${name}`, async () => {
    const r = await api('/api/v1/ecology/completeness', { method: 'POST', body: { incidence: inc } });
    assert.equal(r.status, 200);
    assertEnvelope(r.body);
    const w = WEB(inc), g = r.body.results;
    assert.equal(g.counts.sampling_units, w.T); assert.equal(g.counts.taxa_observed, w.sobs);
    assert.equal(g.counts.singletons, w.Q1); assert.equal(g.counts.doubletons, w.Q2); assert.equal(g.counts.incidences, w.U);
    assert.equal(g.sample_coverage.estimate, w.coverage);
    assert.deepEqual([g.chao2.estimate, g.chao2.se, g.chao2.ci_lower, g.chao2.ci_upper, g.chao2.form], [w.chao2.est, w.chao2.se, w.chao2.lcl, w.chao2.ucl, w.chao2.form]);
    const s = FHX.coverage.stats(inc);
    assert.equal(g.expected_new_taxa_next_10_units, FHX.coverage.richnessAt(s, s.T + 10) - s.Sobs, 'same as the page’s “per10”');
    if (g.effort_to_target) for (const t of ['0.8', '0.9']) {
      const wt = w.toTarget[t], gt = g.effort_to_target[t];
      if (wt == null) assert.equal(gt, null);
      else assert.deepEqual([gt.total_sampling_units, gt.additional_sampling_units, gt.method, gt.beyond_double], [wt.t, wt.extra, wt.method, wt.beyondDouble]);
    }
  });
}

test('completeness: iNEXT known answers come through the API unchanged', async () => {
  // Values printed in the iNEXT 3.0.2 Introduction vignette (DataInfo/AsyEst) for the ciliate data, as pinned in
  // tools/shared-engine/test/unit.cjs: [T, U, Sobs, sample coverage, Chao2]
  const want = { EtoshaPan: [19, 516, 216, 0.8017, 339.255], CentralNamibDesert: [17, 379, 130, 0.8425, 196.706], SouthernNamibDesert: [15, 358, 150, 0.7816, 262.067] };
  const body = { datasets: Object.keys(want).map((k) => ({ id: k, incidence: { T: INX.ciliates[k][0], y: INX.ciliates[k].slice(1) } })) };
  const r = await api('/api/v1/ecology/completeness', { method: 'POST', body });
  for (const g of r.body.results) {
    const [T, U, S, SC, est] = want[g.id];
    assert.deepEqual([g.counts.sampling_units, g.counts.incidences, g.counts.taxa_observed], [T, U, S], g.id);
    assert.ok(Math.abs(g.sample_coverage.estimate - SC) < 5e-5, g.id);
    assert.ok(Math.abs(g.chao2.estimate - est) < 5e-4, g.id);
  }
});

test('completeness: visits input equals the same data as frequencies; duplicates in a unit count once', async () => {
  const visits = [['a', 'b', 'b'], ['a'], ['a', 'c'], [], ['d', 'a', 'c'], ['e']];
  const inc = { T: 6, y: [4, 1, 2, 1, 1] };
  const a = (await api('/api/v1/ecology/completeness', { method: 'POST', body: { visits } })).body.results;
  const b = (await api('/api/v1/ecology/completeness', { method: 'POST', body: { incidence: inc } })).body.results;
  const { input: ia, ...ra } = a, { input: ib, ...rb } = b;
  assert.equal(ia, 'visits'); assert.equal(ib, 'incidence');
  assert.deepEqual(ra, rb);
});

test('completeness: batch, options, curve, determinism', async () => {
  const body = { datasets: [{ id: 'A', incidence: datasets[2][1] }, { id: 'B', incidence: datasets[5][1] }], targets: [0.95], conf: 0.9, curve: { knots: 10 } };
  const r1 = await api('/api/v1/ecology/completeness', { method: 'POST', body });
  const r2 = await api('/api/v1/ecology/completeness', { method: 'POST', body });
  assert.equal(r1.status, 200);
  assert.deepEqual(r1.body.results, r2.body.results, 'deterministic');
  assert.deepEqual(r1.body.results.map((x) => x.id), ['A', 'B']);
  assert.equal(r1.body.results[0].chao2.conf, 0.9);
  assert.deepEqual(Object.keys(r1.body.results[0].effort_to_target), ['0.95']);
  const c = r1.body.results[1].curve;
  assert.ok(c.length >= 10 && c.some((p) => p.method === 'observed') && c.at(-1).sampling_units === 120, 'curve runs to 2T');
  assert.equal(r1.headers['cache-control'], 'no-store', 'submitted data are never cached');
  assert.equal(r1.body.reproducibility.deterministic, true);
});

// ---------------- 3. insufficient samples and scientific edge cases ----------------
const codesFor = async (inc, extra = {}) => { const r = await api('/api/v1/ecology/completeness', { method: 'POST', body: { incidence: inc, ...extra } }); assert.equal(r.status, 200); return { codes: r.body.warnings.map((w) => w.code), res: r.body.results }; };

test('completeness: insufficient samples are answered, with warnings, never with false confidence', async () => {
  let { codes, res } = await codesFor({ T: 0, y: [] });
  assert.ok(codes.includes('no-sampling-units')); assert.equal(res.sample_coverage.estimate, null);
  ({ codes, res } = await codesFor({ T: 1, y: [1, 1, 1] }));
  assert.ok(codes.includes('too-few-sampling-units')); assert.equal(res.sample_coverage.estimate, null);
  ({ codes, res } = await codesFor({ T: 5, y: [] }));
  assert.ok(codes.includes('no-taxa'));
  ({ codes, res } = await codesFor({ T: 12, y: [1, 1, 1, 2, 2, 3, 5, 12, 1, 4] }));
  assert.ok(codes.includes('below-display-threshold')); assert.equal(res.sufficiency.meets_mycoview_display_threshold, false);
  ({ codes, res } = await codesFor({ T: 5, y: [1, 1, 1, 1] }));
  assert.ok(codes.includes('all-singletons') && codes.includes('chao2-bias-corrected-form') && codes.includes('extrapolation-beyond-double'));
  ({ codes, res } = await codesFor(datasets[5][1]));
  assert.equal(res.sufficiency.meets_mycoview_display_threshold, true);
  assert.ok(!codes.includes('below-display-threshold'));
});

test('completeness: effort to target is skipped, not silently truncated, past the compute budget', async () => {
  const big = { T: 400, y: Array.from({ length: 900 }, (_, i) => 1 + ((i * 7919) % 40)) };
  const { codes, res } = await codesFor(big);
  assert.equal(res.effort_to_target, null); assert.ok(codes.includes('effort-to-target-skipped'));
  assert.ok(Number.isFinite(res.chao2.estimate) && Number.isFinite(res.sample_coverage.estimate), 'the cheap estimates are still given');
  const t0 = performance.now(); await codesFor(big); const ms = performance.now() - t0;
  assert.ok(ms < 50, `largest accepted inventory without effort search runs fast (${ms.toFixed(1)} ms)`);
  const many = { datasets: Array.from({ length: 6 }, (_, i) => ({ id: String(i), incidence: { T: 60, y: Array.from({ length: 250 }, (_, j) => 1 + ((j * 31 + i) % 20)) } })) };
  const r = await api('/api/v1/ecology/completeness', { method: 'POST', body: many });
  const done = r.body.results.filter((x) => x.effort_to_target).length;
  assert.equal(done, 2, 'the per-request budget (1200 taxa x targets) covers the first two 250-taxon datasets');
  assert.equal(r.body.warnings.filter((w) => w.code === 'effort-to-target-skipped').length, 4);
});

// ---------------- 3. malformed input and HTTP behaviour ----------------
test('malformed input gives RFC 9457 problems with field-level errors', async () => {
  const P = '/api/v1/ecology/completeness';
  const cases = [
    [{ method: 'POST', raw: '{not json' }, 400, 'invalid-json'],
    [{ method: 'POST', raw: 'T=3', type: 'application/x-www-form-urlencoded' }, 415, 'content-type'],
    [{ method: 'POST', body: [] }, 400, 'invalid-body'],
    [{ method: 'POST', body: {} }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { incidence: { T: 3, y: [1] }, visits: [] } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { incidence: { T: 3, y: [4] } } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { incidence: { T: 3, y: [1.5] } } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { incidence: { T: -1, y: [] } } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { incidence: { T: 20000, y: [] } } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { visits: [['a'], 'b'] } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { visits: [['a', '']] } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { visits: [[{ taxon: 'a' }]] } }, 400, 'invalid-dataset'],
    [{ method: 'POST', body: { incidence: { T: 3, y: [1] }, targets: [1.2] } }, 400, 'invalid-options'],
    [{ method: 'POST', body: { incidence: { T: 3, y: [1] }, conf: 0.5 } }, 400, 'invalid-options'],
    [{ method: 'POST', body: { incidence: { T: 3, y: [1] }, curve: { endpoint: 99 } } }, 400, 'invalid-options'],
    [{ method: 'POST', body: { datasets: [] } }, 400, 'empty-batch'],
    [{ method: 'POST', body: { datasets: Array.from({ length: 11 }, () => ({ incidence: { T: 1, y: [1] } })) } }, 413, 'batch-too-large'],
    [{ method: 'POST', raw: JSON.stringify({ visits: [Array.from({ length: 200000 }, (_, i) => 'taxon-' + i)] }) }, 413, 'body-too-large'],
    [{ method: 'GET' }, 405, 'method-not-allowed'],
  ];
  for (const [opts, status, code] of cases) {
    const r = await api(P, opts);
    assert.equal(r.status, status, `${code}: ${JSON.stringify(opts).slice(0, 80)}`);
    assert.equal(r.body.code, code);
    assert.equal(r.headers['content-type'], 'application/problem+json; charset=utf-8');
    assert.ok(r.body.type && r.body.title && r.body.detail);
  }
  const r = await api(P, { method: 'POST', body: { incidence: { T: 3, y: [4] } } });
  assert.equal(r.body.errors[0].field, 'body.incidence.y[0]');
});

test('site: malformed input', async () => {
  for (const qs of ['', 'lat=41.2', 'lon=-81', 'lat=&lon=-81', 'lat=91&lon=0', 'lat=0&lon=181', 'lat=abc&lon=1', 'lat=41&lon=-81&uncertainty_m=-5', `lat=41&lon=-81&id=${'x'.repeat(65)}`]) {
    const r = await api(`/api/v1/ecology/site?${qs}`);
    assert.equal(r.status, 400, qs); assert.equal(r.body.code, 'invalid-point');
  }
  let r = await api('/api/v1/ecology/site?lat=41&lon=-81&layers=climate');
  assert.equal(r.status, 400); assert.equal(r.body.code, 'invalid-layers');
  r = await api('/api/v1/ecology/sites', { method: 'POST', body: { points: [] } }); assert.equal(r.body.code, 'empty-batch');
  r = await api('/api/v1/ecology/sites', { method: 'POST', body: { pts: [] } }); assert.equal(r.body.code, 'invalid-body');
  r = await api('/api/v1/ecology/site', { method: 'POST', body: {} }); assert.equal(r.status, 405);
});

test('routing, CORS preflight, HEAD, index, spec, internal errors', async () => {
  let r = await api('/api/v1/nothing'); assert.equal(r.status, 404); assert.equal(r.body.code, 'not-found');
  r = await withFetch(fakeFetch(), async () => onRequest({ request: new Request(ORIGIN + '/api/v1/ecology/completeness', { method: 'OPTIONS' }), env: {} }));
  assert.equal(r.status, 204); assert.equal(r.headers.get('access-control-allow-origin'), '*'); assert.match(r.headers.get('access-control-allow-methods'), /POST/);
  r = await withFetch(fakeFetch(), async () => onRequest({ request: new Request(ORIGIN + '/api/v1/ecology/site?lat=41.2&lon=-81.57', { method: 'HEAD' }), env: {}, waitUntil() {} }));
  assert.equal(r.status, 200); assert.equal(await r.text(), '');
  r = await api('/api/v1/');
  assert.equal(r.status, 200); assert.equal(r.body.endpoints.length, 3); assert.ok(r.body.evidence_kinds.heuristic);
  r = await api('/api/v1'); assert.equal(r.status, 200);
  r = await api('/api/v1/openapi.json'); assert.equal(r.body.openapi, '3.1.0');
  r = await api('/api/v1/ecology/site?lat=41.2&lon=-81.57', { env: { CF_PAGES_COMMIT_SHA: 'abc123' } });
  assert.equal(r.body.reproducibility.build_commit, 'abc123');
  // an engine crash becomes a generic 500 that leaks nothing
  const realError = console.error; console.error = () => {};
  try {
    r = await api('/api/v1/ecology/site?lat=41.2&lon=-81.57', { fake: Object.assign(async () => { throw new Error('boom'); }, { calls: [] }) });
    assert.equal(r.status, 200, 'an upstream throw is a layer failure, not a crash');
    const { coverage } = await import('../api/server/engines.js');
    const orig = coverage.summarize; coverage.summarize = () => { throw new Error('secret detail'); };
    try { r = await api('/api/v1/ecology/completeness', { method: 'POST', body: { incidence: { T: 3, y: [1] } } }); } finally { coverage.summarize = orig; }
    assert.equal(r.status, 500); assert.equal(r.body.code, 'internal'); assert.doesNotMatch(JSON.stringify(r.body), /secret/);
  } finally { console.error = realError; }
});

test('OpenAPI spec documents every route and the envelope', () => {
  const paths = Object.keys(spec.paths).sort();
  assert.deepEqual(paths, ['/', '/ecology/completeness', '/ecology/site', '/ecology/sites', '/openapi.json', '/preview/habitat-compare', '/preview/seasonality']);
  assert.deepEqual(spec.components.schemas.Envelope.required.sort(), [...REQUIRED].sort());
  assert.deepEqual(spec.components.schemas.EvidenceKind.enum.sort(), Object.keys(EVIDENCE_KINDS).sort());
  assert.equal(spec.info.version, '1.0.0-pilot.2');
});

test('single-dataset warnings do not mention a datasets[] array', async () => {
  const r = await api('/api/v1/ecology/completeness', { method: 'POST', body: { incidence: { T: 3, y: [1, 1] } } });
  assert.ok(r.body.warnings.length > 0);
  for (const w of r.body.warnings) assert.doesNotMatch(w.message, /datasets\[/);
  assert.match(r.body.warnings[0].message, /^the dataset:/);
});

test('API Tester page calls only endpoints the API has, and keeps coordinates out of URLs', () => {
  const page = fs.readFileSync(new URL('../public/investigate/api-tester/index.html', import.meta.url), 'utf8');
  const used = [...new Set([...page.matchAll(/call\('(\/[a-z/-]+)'/g)].map((m) => m[1]))].sort();
  assert.deepEqual(used, ['/ecology/completeness', '/ecology/sites', '/preview/habitat-compare', '/preview/seasonality']);
  for (const p of used) assert.ok(spec.paths[p].post, `${p} is a POST endpoint in the spec`);
  assert.doesNotMatch(page, /ecology\/site\?/, 'the tester never puts a coordinate in a URL');
});

test('tools marked with an API in the registry link to a real API Tester tab', () => {
  const reg = fs.readFileSync(new URL('../src/data/tools.ts', import.meta.url), 'utf8');
  const page = fs.readFileSync(new URL('../public/investigate/api-tester/index.html', import.meta.url), 'utf8');
  const marked = [...reg.matchAll(/\{id:'([a-z-]+)'.*?api:\{status:'(stable|preview)',tab:'([a-z]+)'/g)].map((m) => ({ id: m[1], status: m[2], tab: m[3] }));
  assert.deepEqual(marked.map((m) => m.id).sort(), ['coverage-check', 'ecology-profile', 'habitat-profiler', 'seasonality-explorer', 'survey-report']);
  for (const m of marked) assert.ok(page.includes(`data-tab="${m.tab}"`) && page.includes(`id="tab-${m.tab}"`), `${m.id} → #${m.tab}`);
  assert.deepEqual(marked.filter((m) => m.status === 'preview').map((m) => m.id).sort(), ['habitat-profiler', 'seasonality-explorer'], 'preview tools are labelled preview');
});
