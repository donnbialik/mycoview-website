// Baseline for the website's environment relay (/api/env/vegetation and /api/env/soil), used by the
// Ecology Profile and Habitat Profiler pages. Written BEFORE the relay was refactored into a shared
// engine for the public API, so these expectations pin the behaviour the website already had.
// Run: node --test tests/env-relay-baseline.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as vegetation } from '../functions/api/env/vegetation.js';
import { onRequestGet as soil } from '../functions/api/env/soil.js';
import { fakeFetch, withFetch, LANDFIRE_NODATA, LANDFIRE_UNKNOWN_CODE, SDA_EMPTY } from './fixtures/api/upstream.mjs';

const call = async (fn, qs, fake) => withFetch(fake, async () => {
  const r = await fn({ request: new Request('https://mycoview.com/api/env/x?' + qs), waitUntil() {} });
  return { status: r.status, body: await r.json(), headers: Object.fromEntries(r.headers) };
});

test('vegetation: forest pixel', async () => {
  const f = fakeFetch();
  const r = await call(vegetation, 'lat=41.2000049&lon=-81.57', f);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { available: true, value: 7313, name: 'North-Central Interior Beech-Maple Forest', physiognomy: 'Hardwood', group: 'Beech-Maple-Basswood Forest', source: 'LANDFIRE LF2024 EVT CONUS' });
  assert.equal(r.headers['access-control-allow-origin'], '*');
  assert.equal(r.headers['cache-control'], 'public, max-age=2592000');
  assert.match(f.calls[0].url, /LF2024_EVT_CONUS\/ImageServer\/identify/);
  assert.match(decodeURIComponent(f.calls[0].url), /"x":-81.57,"y":41.2\b/, 'coordinates rounded to 5 decimals');
});

test('vegetation: no data, unknown code, outside coverage, bad input, upstream failure', async () => {
  let r = await call(vegetation, 'lat=41.2&lon=-81.57', fakeFetch({ landfire: LANDFIRE_NODATA }));
  assert.deepEqual(r.body, { available: true, value: null, name: null, source: 'LANDFIRE LF2024 EVT CONUS' });
  r = await call(vegetation, 'lat=41.2&lon=-81.57', fakeFetch({ landfire: LANDFIRE_UNKNOWN_CODE }));
  assert.deepEqual(r.body, { available: true, value: 999999, name: null, physiognomy: null, group: null, source: 'LANDFIRE LF2024 EVT CONUS' });
  r = await call(vegetation, 'lat=51.5&lon=-0.12', fakeFetch());
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { available: false, reason: 'outside-coverage', note: 'LANDFIRE covers the United States only.' });
  r = await call(vegetation, 'lat=95&lon=0', fakeFetch());
  assert.equal(r.status, 400); assert.deepEqual(r.body, { error: 'lat and lon are required' });
  r = await call(vegetation, 'lat=abc', fakeFetch());
  assert.equal(r.status, 400);
  r = await call(vegetation, 'lat=41.2&lon=-81.57', fakeFetch({ landfireStatus: 503 }));
  assert.equal(r.status, 502); assert.deepEqual(r.body, { available: false, reason: 'upstream-503' });
  assert.equal(r.headers['cache-control'], 'no-store');
  r = await call(vegetation, 'lat=41.2&lon=-81.57', fakeFetch({ throwOn: 'lfps' }));
  assert.equal(r.status, 502); assert.deepEqual(r.body, { available: false, reason: 'upstream-unreachable' });
  r = await call(vegetation, 'lat=61.2&lon=-149.9', fakeFetch());
  assert.equal(r.body.source, 'LANDFIRE LF2024 EVT AK');
});

test('soil: components, empty, failures', async () => {
  const f = fakeFetch();
  let r = await call(soil, 'lat=41.2&lon=-81.57', f);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    available: true, source: 'USDA NRCS SSURGO (Soil Data Access)', mapunit: 'Chili loam, 2 to 6 percent slopes',
    components: [
      { name: 'Chili', percent: 85, drainage: 'Well drained', subgroup: 'Typic Hapludalfs', order: 'Alfisols', phSurface: 5.6, textureSurface: 'Loam' },
      { name: 'Ravenna', percent: 5, drainage: 'Somewhat poorly drained', subgroup: 'Aquic Fragiudalfs', order: 'Alfisols', phSurface: null, textureSurface: null },
    ],
  });
  assert.match(f.calls[0].init.body.toString(), /point%28-81\.57\+41\.2%29/, 'only validated numbers reach the query');
  r = await call(soil, 'lat=41.2&lon=-81.57', fakeFetch({ sda: SDA_EMPTY }));
  assert.deepEqual(r.body, { available: true, components: [], source: 'USDA NRCS SSURGO (Soil Data Access)' });
  r = await call(soil, 'lat=41.2&lon=-81.57', fakeFetch({ sdaStatus: 500 }));
  assert.equal(r.status, 502); assert.deepEqual(r.body, { available: false, reason: 'upstream-500' });
  r = await call(soil, 'lat=41.2&lon=-81.57', fakeFetch({ throwOn: 'sdmdataaccess' }));
  assert.equal(r.status, 502); assert.deepEqual(r.body, { available: false, reason: 'upstream-unreachable' });
  // Defect found at baseline (Dec 2026): a missing lat was read as Number(null) = 0, so the point was looked
  // up on the equator instead of being refused. Fixed in parsePoint(); a missing or empty value is now refused.
  for (const qs of ['lon=-81.57', 'lat=41.2', 'lat=&lon=-81.57', 'lat=41.2&lon=%20']) {
    r = await call(soil, qs, fakeFetch()); assert.equal(r.status, 400, qs);
    r = await call(vegetation, qs, fakeFetch()); assert.equal(r.status, 400, qs);
  }
});
