// /api/v1/ecology/site (GET, one point) and /api/v1/ecology/sites (POST, a batch of points).
// Collection-site environmental characterization: the mapped vegetation type and soil at a coordinate,
// from the same engine functions the website's Ecology Profile and Habitat Profiler use (env/server/env-api.js).
// It reports what national datasets map at a point. It makes no inference about the fungus.
import { env } from '../engines.js';
import { envelope, warn, SOURCE_REPO } from '../envelope.js';
import { ApiError, json, readJson } from '../http.js';

export const MAX_BATCH_POINTS = 8; // each point can cost up to 6 subrequests (2 lookups, 2 cache reads, 2 cache writes); Workers Free allows 50
export const MAX_BODY_BYTES = 16 * 1024;
const CACHE_SECONDS = 60 * 60 * 24 * 30; // the source maps change at most yearly
const LAYERS = ['vegetation', 'soil'];

const TOOL = {
  id: 'ecology-site',
  name: 'Collection-site environment',
  method_version: 'site-lookup/1',
  engine: 'env/server/env-api.js (vegetationAt, soilAt, parsePoint)',
  website_equivalents: ['/investigate/ecology-profile/', '/investigate/habitat-profiler/', '/api/env/vegetation', '/api/env/soil'],
  lifecycle: 'experimental',
  validation_status: 'not-evaluated',
  validation_scope: 'Returns what the source datasets map at a point and adds no inference. The datasets publish their own accuracy assessments, which MycoView has not re-evaluated for fungal collection sites.',
};

const SOURCES = {
  vegetation: { id: 'landfire-evt', name: 'LANDFIRE Existing Vegetation Type (EVT)', publisher: 'U.S. Geological Survey and U.S. Forest Service, LANDFIRE Program', version: 'LF2024 (class names from the LF2025 attribute table; codes are shared across versions)', resolution: '30 m pixels', coverage: 'United States (CONUS, Alaska, Hawaii, Puerto Rico and U.S. Virgin Islands)', license: 'U.S. Government work, public domain', url: 'https://landfire.gov/vegetation/evt' },
  soil: { id: 'ssurgo', name: 'Soil Survey Geographic Database (SSURGO) via Soil Data Access', publisher: 'USDA Natural Resources Conservation Service', version: 'Current SSURGO as served by Soil Data Access on the retrieval date (the service does not report a release number to this query)', resolution: 'Soil map units, typically mapped at 1:12,000 to 1:24,000', coverage: 'United States where a detailed survey is published', license: 'U.S. Government work, public domain', url: 'https://sdmdataaccess.nrcs.usda.gov/' },
};

const LIMITATIONS = [
  'Values describe what a national map shows for the pixel or map unit containing the coordinate, not what is on the ground at the collection.',
  'LANDFIRE vegetation types are modelled from satellite imagery and field plots; class accuracy varies by type and region (see LANDFIRE’s accuracy assessments). Planted, recently disturbed or reclaimed land can be mapped as natural vegetation.',
  'A soil map unit is a mix of soils. The components listed are the map unit’s major components with their estimated share; the collection point may sit on any of them, or on an unlisted minor inclusion. At most three components are returned.',
  'phSurface is the representative pH (1:1 water) of the shallowest horizon that has a pH value, which can be below an organic layer; textureSurface is the representative texture of the shallowest horizon.',
  'United States only. Outside the U.S. the vegetation layer reports outside-coverage and soil usually returns no components.',
  'The website’s Ecology Profile falls back to ISRIC SoilGrids in the visitor’s browser when USDA is down; this API does not, so soil can be unavailable while that page still shows values.',
];
const INTERPRETATION = {
  means: [
    'vegetation: the LANDFIRE vegetation class mapped for the 30 m pixel containing the coordinate.',
    'soil: the SSURGO map unit containing the coordinate, with its major components and their representative surface properties.',
  ],
  does_not_mean: [
    'It does not show that the fungus is associated with, depends on or prefers this vegetation type or soil.',
    'It does not identify host plants or confirm that any plant is present at the point.',
    'One site cannot describe a species’ habitat; habitat comparisons need many sites and a suitable background (see the Habitat Profiler’s methods).',
  ],
};

function parseLayers(raw) {
  if (raw == null || raw === '') return LAYERS;
  const list = (Array.isArray(raw) ? raw : String(raw).split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const bad = list.filter((l) => !LAYERS.includes(l));
  if (bad.length || !list.length) throw new ApiError(400, 'invalid-layers', `layers must be a comma-separated subset of ${LAYERS.join(', ')}.`, [{ field: 'layers', message: `unknown: ${bad.join(', ') || '(empty)'}` }]);
  return [...new Set(list)];
}

function parseOnePoint(raw, field) {
  const errors = [];
  const p = env.parsePoint(raw?.lat, raw?.lon);
  if (!p) errors.push({ field, message: 'lat must be a number from -90 to 90 and lon a number from -180 to 180 (decimal degrees, WGS84).' });
  let uncertainty = null;
  if (raw?.uncertainty_m != null && raw.uncertainty_m !== '') {
    uncertainty = Number(raw.uncertainty_m);
    if (!Number.isFinite(uncertainty) || uncertainty < 0 || uncertainty > 1e6) errors.push({ field: `${field}.uncertainty_m`, message: 'uncertainty_m must be a number of metres from 0 to 1,000,000.' });
  }
  let id = null;
  if (raw?.id != null) {
    id = String(raw.id);
    if (id.length > 64 || /[\u0000-\u001f]/.test(id)) errors.push({ field: `${field}.id`, message: 'id must be at most 64 printable characters.' });
  }
  return { p, uncertainty, id, errors };
}

/** Engine call through an edge cache that remembers when the data were retrieved. Only clean answers are cached. */
async function lookup(layer, p, ctx) {
  const fn = layer === 'vegetation' ? env.vegetationAt : env.soilAt;
  const region = layer === 'vegetation' ? env.landfireRegion(p) : 'US';
  if (layer === 'vegetation' && !region) { const r = await fn(p); return { ...r, retrieved_at: null, cache: 'none' }; }
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = cache && new Request(`${ctx.origin}/__api-cache/v1/${layer}/${region}/${p.lat},${p.lon}`);
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) { const v = await hit.json().catch(() => null); if (v) return { ...v, cache: 'hit' }; }
  }
  const r = await fn(p);
  const out = { ...r, retrieved_at: new Date().toISOString() };
  if (cache && r.status === 200) {
    const put = cache.put(key, new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CACHE_SECONDS}` } })).catch(() => {});
    if (ctx.waitUntil) ctx.waitUntil(put); else await put;
  }
  return { ...out, cache: 'miss' };
}

/** Turn an engine body into the API's layer record. Every value the website relay serves is kept as is. */
function layerRecord(layer, r) {
  const b = r.body;
  let status;
  if (r.status !== 200) status = 'unavailable';
  else if (b.available === false) status = b.reason === 'outside-coverage' ? 'outside-coverage' : 'unavailable';
  else if (layer === 'vegetation') status = b.value == null ? 'no-data' : b.name == null ? 'unknown-class' : 'ok';
  else if (!b.components || !b.components.length) status = 'no-data';
  // SSURGO marks unsurveyed land with a single component named NOTCOM ("No Digital Data Available"). The values are
  // passed through unchanged (as the website shows them), but the status says what they are.
  else status = b.components.every((c) => /^NOTCOM$/i.test(c.name || '')) ? 'not-surveyed' : 'ok';
  const { available, ...rest } = b;
  return { status, ...rest, retrieved_at: r.retrieved_at, cache: r.cache };
}

async function characterize(pt, layers, ctx) {
  const lookups = await Promise.all(layers.map((l) => lookup(l, pt.p, ctx)));
  const out = { id: pt.id, point: pt.p, uncertainty_m: pt.uncertainty };
  layers.forEach((l, i) => { out[l] = layerRecord(l, lookups[i]); });
  return out;
}

function pointWarnings(r, where) {
  const w = [];
  const u = r.uncertainty_m;
  if (u == null) w.push(warn('coordinate-uncertainty-unknown', `${where}: no uncertainty_m was given. If the coordinate is obscured or approximate, the mapped values may describe a different place.`));
  else if (u > 1000) w.push(warn('coordinate-uncertainty-high', `${where}: the coordinate is uncertain by about ${Math.round(u)} m, far larger than a 30 m vegetation pixel or a soil map unit; these values should not be used to describe the collection site.`));
  else if (u > 30) w.push(warn('coordinate-uncertainty-exceeds-pixel', `${where}: the coordinate is uncertain by about ${Math.round(u)} m, more than one 30 m vegetation pixel; nearby pixels may map a different class.`));
  for (const l of LAYERS) if (r[l] && r[l].status === 'unavailable') w.push(warn('upstream-unavailable', `${where}: the ${l} service did not answer (${r[l].reason || 'error'}); try again later.`, { layer: l }));
  if (r.soil && r.soil.status === 'not-surveyed') w.push(warn('soil-not-surveyed', `${where}: SSURGO has no detailed soil survey here (map unit “${r.soil.mapunit}”, component NOTCOM); there are no soil values to report.`));
  if (r.vegetation && r.vegetation.status === 'unknown-class') w.push(warn('unknown-vegetation-code', `${where}: LANDFIRE returned code ${r.vegetation.value}, which is not in MycoView’s class table.`));
  return w;
}

function build(ctx, layers, results, warnings) {
  const retrieved = results.flatMap((r) => layers.map((l) => r[l]?.retrieved_at).filter(Boolean)).sort();
  const sources = layers.map((l) => ({ ...SOURCES[l], retrieved_at: retrieved.length ? { earliest: retrieved[0], latest: retrieved[retrieved.length - 1] } : null }));
  const ok = (l) => results.filter((r) => r[l] && r[l].status === 'ok').length;
  const evidence = {};
  if (layers.includes('vegetation')) evidence['vegetation.value, vegetation.name, vegetation.physiognomy, vegetation.group'] = { kind: 'model_based_estimate', note: 'Mapped class from a remote-sensing model.' };
  if (layers.includes('soil')) evidence['soil.mapunit, soil.components'] = { kind: 'model_based_estimate', note: 'Soil survey map unit and representative values, not a measurement at the point.' };
  return envelope(ctx, {
    tool: TOOL,
    parameters: { layers, coordinate_rounding: '5 decimal places (about 1 m)', datum: 'WGS84 decimal degrees' },
    results,
    evidence,
    sample: { points_requested: results.length, ...Object.fromEntries(layers.map((l) => [`points_with_${l}`, ok(l)])) },
    completeness: Object.fromEntries(layers.map((l) => [l, { ok: ok(l), not_ok: results.length - ok(l), statuses: [...new Set(results.map((r) => r[l]?.status))] }])),
    uncertainty: { note: 'The sources do not give a per-point uncertainty for these classes. Coordinate uncertainty, if supplied, is echoed per point and drives the warnings.' },
    sources,
    interpretation: INTERPRETATION,
    limitations: LIMITATIONS,
    warnings,
    references: [
      { citation: 'LANDFIRE (2024). Existing Vegetation Type, LF 2024. U.S. Department of the Interior, Geological Survey, and U.S. Department of Agriculture.', url: 'https://landfire.gov/vegetation/evt' },
      { citation: 'Soil Survey Staff, Natural Resources Conservation Service, USDA. Soil Survey Geographic (SSURGO) Database.', url: 'https://www.nrcs.usda.gov/resources/data-and-reports/soil-survey-geographic-database-ssurgo' },
    ],
    engineSource: `${SOURCE_REPO}/blob/main/env/server/env-api.js`,
    deterministic: false,
    reproNotes: ['Same coordinate and same source release give the same values. Values can change when LANDFIRE or SSURGO publish an update; retrieved_at records when each value was fetched (answers are cached for up to 30 days).'],
  });
}

export async function getSite(ctx) {
  const q = ctx.url.searchParams;
  const layers = parseLayers(q.get('layers'));
  const pt = parseOnePoint({ lat: q.get('lat'), lon: q.get('lon'), uncertainty_m: q.get('uncertainty_m'), id: q.get('id') }, 'query');
  if (pt.errors.length) throw new ApiError(400, 'invalid-point', 'Give lat and lon as decimal degrees.', pt.errors);
  const r = await characterize(pt, layers, ctx);
  const warnings = pointWarnings(r, 'point');
  const anyFail = layers.some((l) => r[l].status === 'unavailable');
  return json(build(ctx, layers, [r], warnings), 200, { cacheSeconds: anyFail ? 0 : 60 * 60 * 24 });
}

export async function postSites(ctx) {
  const body = await readJson(ctx.request, MAX_BODY_BYTES);
  if (!body || typeof body !== 'object' || !Array.isArray(body.points)) throw new ApiError(400, 'invalid-body', 'Send {"points": [{"lat": ..., "lon": ...}, ...]}.', [{ field: 'points', message: 'required array' }]);
  if (!body.points.length) throw new ApiError(400, 'empty-batch', 'points is empty.', [{ field: 'points', message: 'at least one point' }]);
  if (body.points.length > MAX_BATCH_POINTS) throw new ApiError(413, 'batch-too-large', `A batch is limited to ${MAX_BATCH_POINTS} points in the pilot; split larger sets into several requests.`, [{ field: 'points', message: `${body.points.length} > ${MAX_BATCH_POINTS}` }]);
  const layers = parseLayers(body.layers);
  const pts = body.points.map((p, i) => parseOnePoint(p, `points[${i}]`));
  const errors = pts.flatMap((p) => p.errors);
  if (errors.length) throw new ApiError(400, 'invalid-point', 'One or more points are invalid; nothing was looked up.', errors);
  const results = [];
  for (const pt of pts) results.push(await characterize(pt, layers, ctx)); // one point at a time: at most 2 upstream requests in flight
  const warnings = results.flatMap((r, i) => pointWarnings(r, `points[${i}]`));
  return json(build(ctx, layers, results, warnings));
}
