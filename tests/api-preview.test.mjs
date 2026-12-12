// Preview endpoints: /api/v1/preview/habitat-compare and /api/v1/preview/seasonality.
// Run: node --test tests/api-preview.test.mjs
// Proves: (1) results equal the shared engines the website pages run, on identical data; (2) every answer is
// flagged as preview and not validated; (3) honest handling of thin data, multiple tests and malformed input.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { onRequest } from '../functions/api/v1/[[path]].js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
function engine(file, name) { const ctx = vm.createContext({}); vm.runInContext(read(file), ctx); return ctx[name]; }
const H = engine('../public/investigate/shared/habitat-stats.js', 'MVHabitatStats'); // loaded the browser way, as the page does
const S = engine('../public/investigate/shared/seasonality.js', 'MVSeasonality');
const same = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);

async function post(path, body, raw) {
  const res = await onRequest({ request: new Request('https://mycoview.com/api/v1' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body) }), env: {} });
  return { status: res.status, body: await res.json() };
}
const codes = (b) => b.warnings.map((w) => w.code);

// ---------------- habitat ----------------
const { cases: HC } = JSON.parse(read('./fixtures/preview/habitat-cases.json'));

test('habitat: categorical results equal the page engine (compareCat) on identical data', async () => {
  const asApi = (c) => ({ finds: c.F, background: c.B });
  const body = { categorical: { physiognomy: asApi(HC.strong), none: asApi(HC.none), tiny: asApi(HC.tiny) } };
  const r = await post('/preview/habitat-compare', body);
  assert.equal(r.status, 200);
  for (const [v, c] of Object.entries(body.categorical)) {
    const want = H.compareCat(c.finds, c.background);
    same(r.body.results.categorical[v].categories.map((x) => [x.category, x.finds, x.background, x.ratio, x.p, x.evidence.level, x.evidence.label]), want.map((w) => [w.cat, w.a, w.b, w.ratio, w.p, w.ev[0], w.ev[1]]), v);
  }
});

test('habitat: paired comparison equals the page’s rule (≥ 3 background values, sign test)', async () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ find: 200 + i * 3, background: [180 + i, 190 + i, 195 + i, i % 2 ? null : 170] }));
  rows.push({ find: 300, background: [1, 2] }, { find: null, background: [1, 2, 3] });
  const r = await post('/preview/habitat-compare', { paired: { elevation: rows } });
  const d = rows.filter((x) => Number.isFinite(x.find) && x.background.filter(Number.isFinite).length >= 3).map((x) => x.find - H.median(x.background.filter(Number.isFinite)));
  const pos = d.filter((x) => x > 0).length, neg = d.filter((x) => x < 0).length;
  const g = r.body.results.paired.elevation;
  same([g.sites_used, g.median_difference, g.finds_higher, g.finds_lower, g.p], [d.length, H.median(d), pos, neg, H.signP(pos, pos + neg)]);
  assert.equal(g.sites_given, 14); assert.equal(g.reported_on_website, true);
  assert.ok(codes(r.body).includes('sites-skipped'));
});

test('habitat: preview flag, multiple-comparison and thin-data warnings, missing values dropped', async () => {
  const r = await post('/preview/habitat-compare', { categorical: { veg: { finds: ['A', 'A', null, 'B', ''], background: ['A', 'B', 'B', 'C', null] } } });
  assert.equal(r.status, 200);
  assert.equal(r.body.warnings[0].code, 'preview-not-validated', 'the preview warning comes first');
  assert.equal(r.body.tool.access, 'preview'); assert.equal(r.body.tool.validation_status, 'not-evaluated');
  assert.deepEqual([r.body.results.categorical.veg.n_finds, r.body.results.categorical.veg.n_background], [3, 4]);
  for (const c of ['few-finds', 'small-background', 'multiple-comparisons']) assert.ok(codes(r.body).includes(c), c);
  assert.ok(Object.values(r.body.evidence.fields).some((f) => f.kind === 'statistical_association'));
});

test('habitat: malformed input', async () => {
  const bad = [
    {}, { categorical: [] }, { categorical: { veg: { finds: ['A'] } } }, { categorical: { veg: { finds: [{}], background: [] } } },
    { categorical: { ['x'.repeat(61)]: { finds: [], background: [] } } }, { paired: { e: [{ find: 'high', background: [1, 2, 3] }] } },
    { categorical: Object.fromEntries(Array.from({ length: 13 }, (_, i) => ['v' + i, { finds: [], background: [] }])) },
  ];
  for (const b of bad) { const r = await post('/preview/habitat-compare', b); assert.equal(r.status, 400, JSON.stringify(b).slice(0, 80)); assert.ok(r.body.errors.length); }
});

// ---------------- seasonality ----------------
// Turn a page-style grid into one date per observation, then check the API's aggregation rebuilds the same counts.
function datesFromGrid(grid, res) {
  const out = [];
  for (const [y, row] of Object.entries(grid)) row.forEach((v, i) => {
    for (let k = 0; k < v; k++) {
      if (res === 'month') out.push(`${y}-${String(i + 1).padStart(2, '0')}-15`);
      else { const jan4 = new Date(Date.UTC(+y, 0, 4)); const mon = new Date(jan4); mon.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7) + i * 7 + 2); out.push(mon.toISOString().slice(0, 10)); }
    }
  });
  return out;
}
const { cases: SC } = JSON.parse(read('./fixtures/preview/season-cases.json'));

for (const k of ['weeklyOneFlush', 'weeklyTwoFlush', 'monthly', 'fewYears', 'wrapsNewYear', 'tooFew']) {
  test(`seasonality: API equals the page engine on identical data (${k})`, async () => {
    const ds = SC[k], res = ds.s.res;
    const dates = datesFromGrid(ds.grid, res);
    const observers = dates.map((_, i) => 'obs' + (i % ds.observers));
    const r = await post('/preview/seasonality', { resolution: res, dates, observers });
    assert.equal(r.status, 200, JSON.stringify(r.body.errors || ''));
    // Rebuild the dataset the way the page holds it, from the same dates and observers.
    const mine = { ...ds, counts: ds.counts, grid: ds.grid, baseCounts: null, share: null, total: dates.length, yearsWithData: Object.keys(ds.grid).length, observers: ds.observers, topCount: Math.max(...[...observers.reduce((m, o) => m.set(o, (m.get(o) || 0) + 1), new Map()).values()]) };
    const A = S.analyse(mine, false), g = r.body.results;
    same(g.per_period.map((p) => p.observations), ds.counts, 'counts rebuilt from dates');
    same(g.season && g.season.windows.map((w) => [w.start, w.end, w.observations, w.peak]), A.st && A.st.windows.map((w) => [w.lo, w.hi, w.total, w.peak]));
    same(g.edge_uncertainty && g.edge_uncertainty.half_width_periods, A.unc && A.unc.hw);
    same(g.confidence && [g.confidence.level, g.confidence.label, g.confidence.limits], A.conf && [A.conf.level, A.conf.label, A.conf.limits]);
    assert.equal(r.body.warnings[0].code, 'preview-not-validated');
    if (k === 'tooFew') assert.ok(codes(r.body).includes('too-few-observations'));
  });
}

test('seasonality: share metric against a baseline equals the engine', async () => {
  const ds = SC.weeklyTwoFlush, dates = datesFromGrid(ds.grid, 'week');
  const baseGrid = { 2015: ds.baseCounts }, baseline_dates = datesFromGrid(baseGrid, 'week');
  const r = await post('/preview/seasonality', { resolution: 'week', metric: 'share', dates, baseline_dates });
  assert.equal(r.status, 200);
  const share = ds.counts.map((c, i) => ds.baseCounts[i] >= 50 ? c / ds.baseCounts[i] * 1000 : null);
  const A = S.analyse({ ...ds, share, observers: null, topCount: null }, true);
  assert.equal(r.body.results.metric, 'share');
  same(r.body.results.season.windows.map((w) => [w.start, w.end]), A.st.windows.map((w) => [w.lo, w.hi]));
  assert.ok(codes(r.body).includes('observers-unknown'));
});

test('seasonality: malformed input', async () => {
  const bad = [{}, { dates: '2020-01-01' }, { dates: ['2020-13-01'] }, { dates: ['2021-02-30'] }, { dates: ['x'] }, { dates: ['2020-01-01'], resolution: 'day' },
    { dates: ['2020-01-01'], metric: 'share' }, { dates: ['2020-01-01'], observers: ['a', 'b'] }, { dates: ['2020-01-01'], observers_chosen: 'yes' }];
  for (const b of bad) { const r = await post('/preview/seasonality', b); assert.equal(r.status, 400, JSON.stringify(b)); assert.equal(r.body.code, b.dates && Array.isArray(b.dates) && !b.resolution && !b.metric && !b.observers && b.observers_chosen == null ? 'invalid-data' : r.body.code); }
});

test('index lists the preview endpoints separately', async () => {
  const res = await onRequest({ request: new Request('https://mycoview.com/api/v1/'), env: {} });
  const b = await res.json();
  assert.equal(b.endpoints.length, 3, 'the stable list is unchanged');
  assert.deepEqual(b.preview_endpoints.endpoints.map((e) => e.path), ['/api/v1/preview/habitat-compare', '/api/v1/preview/seasonality']);
});
