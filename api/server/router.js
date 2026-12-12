// Public research API, version 1 (pilot). Cloudflare Pages Function: functions/api/v1/[[path]].js.
// Design: docs/api/ARCHITECTURE.md. Response standard: docs/api/RESPONSE-STANDARD.md. Spec: api/openapi.json.
import spec from './openapi-spec.js';
import { API_VERSION, RESPONSE_SCHEMA, EVIDENCE_KINDS } from './envelope.js';
import { ApiError, json, problem, preflight } from './http.js';
import { getSite, postSites, MAX_BATCH_POINTS } from './endpoints/site.js';
import { postCompleteness, LIMITS } from './endpoints/completeness.js';
import { postHabitatCompare, postSeasonality } from './endpoints/preview.js';

const PREFIX = '/api/v1';

const ROUTES = {
  '/ecology/site': { GET: getSite },
  '/ecology/sites': { POST: postSites },
  '/ecology/completeness': { POST: postCompleteness },
  '/preview/habitat-compare': { POST: postHabitatCompare },
  '/preview/seasonality': { POST: postSeasonality },
  '/openapi.json': { GET: () => json(spec, 200, { cacheSeconds: 300 }) },
  '/': { GET: index },
};

function index() {
  return json({
    name: 'MycoView public research API',
    api_version: API_VERSION,
    status: 'pilot: experimental, may change before 1.0.0; see the deprecation policy before building on it',
    response_schema: RESPONSE_SCHEMA,
    documentation: 'https://github.com/donnbialik/mycoview-website/blob/main/docs/api/DEVELOPER-GUIDE.md',
    openapi: `${PREFIX}/openapi.json`,
    endpoints: [
      { method: 'GET', path: `${PREFIX}/ecology/site`, summary: 'Mapped vegetation type and soil at one coordinate (United States).' },
      { method: 'POST', path: `${PREFIX}/ecology/sites`, summary: `The same for up to ${MAX_BATCH_POINTS} coordinates.` },
      { method: 'POST', path: `${PREFIX}/ecology/completeness`, summary: `Inventory completeness from incidence data: sample coverage, Chao2, effort to a target coverage (up to ${LIMITS.datasets_per_request} datasets).` },
    ],
    preview_endpoints: {
      note: 'Tools open for testing before scientific validation. They compute only on the data you send; every answer starts with a preview-not-validated warning. They may change without a new API version.',
      endpoints: [
        { method: 'POST', path: `${PREFIX}/preview/habitat-compare`, summary: 'Habitat Profiler statistics: how categories (vegetation, soil, terrain classes) differ between finds and a background, plus paired finds-vs-surroundings tests.' },
        { method: 'POST', path: `${PREFIX}/preview/seasonality`, summary: 'Seasonality Explorer statistics: when observation dates peak, one or two flushes, how far the season edges could move, and a confidence rating.' },
      ],
    },
    evidence_kinds: EVIDENCE_KINDS,
    feedback: 'https://github.com/donnbialik/mycoview-website/issues/new/choose',
    access: 'Free and anonymous. No key. Please keep to a few requests a second and cache what you fetch.',
  }, 200, { cacheSeconds: 300 });
}

export async function onRequest(context) {
  const { request, env = {} } = context;
  const url = new URL(request.url);
  let path = url.pathname.slice(PREFIX.length) || '/';
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  if (request.method === 'OPTIONS') return preflight();
  const route = ROUTES[path];
  try {
    if (!route) throw new ApiError(404, 'not-found', `No endpoint at ${url.pathname}. See ${PREFIX}/ for the list.`);
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const handler = route[method];
    if (!handler) throw new ApiError(405, 'method-not-allowed', `${url.pathname} accepts ${Object.keys(route).join(', ')}.`);
    const ctx = {
      request, url, method: request.method, endpoint: `${PREFIX}${path}`, origin: url.origin,
      receivedAt: new Date().toISOString(), commit: env.CF_PAGES_COMMIT_SHA || null,
      waitUntil: context.waitUntil ? (p) => context.waitUntil(p) : null,
    };
    const res = await handler(ctx);
    if (handler !== route.GET || res.status !== 200 || request.method !== 'HEAD') return res;
    return new Response(null, { status: res.status, headers: res.headers });
  } catch (e) {
    if (!(e instanceof ApiError)) console.error('api/v1 internal error', e && e.stack ? e.stack.split('\n')[0] : e);
    return problem(e instanceof ApiError ? e : new ApiError(500, 'internal', 'internal'), url.pathname);
  }
}
