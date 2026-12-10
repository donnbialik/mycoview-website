// HTTP helpers for /api/v1/: JSON responses, RFC 9457 problem details, CORS, and request-body limits.
import { API_VERSION } from './envelope.js';

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  // Public, read-only research API: any site or script may call it. No cookies or credentials are used.
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'x-mycoview-api-version',
  'x-mycoview-api-version': API_VERSION,
};

export function json(body, status = 200, { cacheSeconds = 0, headers = {} } = {}) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': status === 200 && cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : 'no-store',
      ...BASE_HEADERS,
      ...headers,
    },
  });
}

/** Errors follow RFC 9457 (application/problem+json). `errors` lists field-level problems. */
export class ApiError extends Error {
  constructor(status, code, detail, errors) { super(detail); this.status = status; this.code = code; this.errors = errors || []; }
}
const TITLES = { 400: 'Invalid request', 404: 'Not found', 405: 'Method not allowed', 413: 'Request too large', 415: 'Unsupported media type', 500: 'Internal error', 502: 'Upstream data service failed' };

export function problem(err, instance) {
  const status = err.status || 500;
  const body = {
    type: `https://mycoview.com/api/v1/#error-${err.code || 'internal'}`,
    title: TITLES[status] || 'Error',
    status,
    code: err.code || 'internal',
    detail: status === 500 ? 'Something went wrong inside MycoView. Please report it (see /api/v1/ for where).' : err.message,
    instance,
    errors: err.errors || [],
  };
  return new Response(JSON.stringify(body, null, 2), { status, headers: { 'content-type': 'application/problem+json; charset=utf-8', 'cache-control': 'no-store', ...BASE_HEADERS } });
}

export function preflight() {
  return new Response(null, { status: 204, headers: { ...BASE_HEADERS, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
}

/** Read a JSON body with a size cap. Refuses other content types (no form posts, so no CSRF surface). */
export async function readJson(request, maxBytes) {
  const type = (request.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('application/json')) throw new ApiError(415, 'content-type', 'Send the request body as JSON with content-type: application/json.');
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError(413, 'body-too-large', `Request bodies are limited to ${maxBytes} bytes.`);
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new ApiError(413, 'body-too-large', `Request bodies are limited to ${maxBytes} bytes.`);
  try { return JSON.parse(text); } catch { throw new ApiError(400, 'invalid-json', 'The request body is not valid JSON.'); }
}
