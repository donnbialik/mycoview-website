// Asks MycoMap.org which iNaturalist observations it holds sequences for (used by the Sequencing Plate Tagger).
// A relay is needed because MycoMap.org does not let other sites' pages read its answers (CORS).
//
// The request and the reading of a record follow MycoMap's own public client:
// https://github.com/BiodiverseLabs/mycomap-datamine, site/server/src/current.rs (checked 25 Dec 2026).
//
// Safety: only observation numbers are accepted, and the upstream address is built here. Places and people's names are
// left out of the answer. The bases are passed on when MycoMap gives them, so the page can look for mix-ups. An answer that can't be read is an error, never "no sequence".
export const UPSTREAM = 'https://mycomap.org/api/mycomap/sequences/batch';
export const MAX_IDS = 100;
const CACHE_SECONDS = 120; // short: someone who has a record validated and checks again should see it
const TIMEOUT_MS = 15000;
const UA = 'MycoView-PlateTagger/1.0 (+https://mycoview.com/investigate/plate-tagger/)';

const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: {
  'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff',
  'cache-control': status === 200 ? `public, max-age=${CACHE_SECONDS}` : 'no-store', ...extra } });

/** "1,2,3" to unique observation numbers in order, or null if anything else is in the list. */
export function parseIds(raw) {
  const parts = String(raw ?? '').split(',').map((s) => s.trim());
  if (!parts.every((s) => /^[1-9]\d{0,11}$/.test(s))) return null;
  const ids = [...new Set(parts)].sort((a, b) => a - b);
  return ids.length <= MAX_IDS ? ids : null;
}

/** The record's bases, or null. MycoMap's public client doesn't name this field, so take the longest text made only of bases. */
export function readBases(s) {
  let best = null;
  for (const v of Object.values(s)) {
    if (typeof v !== 'string' || v.length < 100 || v.length > 20000) continue;
    const t = v.replace(/^>.*$/gm, '').replace(/[\s-]+/g, '').toUpperCase();
    if (t.length <= 5000 && /^[ACGTURYSWKMBDHVN]{100,}$/.test(t) && t.length > (best?.length || 0)) best = t;
  }
  return best;
}

/** A sequence's own standing decides, and its record's only if it has none (MycoMap's rule). */
export function readRecord(s) {
  const own = s.validationStatus;
  const id = /^\d+$/.test(String(s.id ?? '')) ? String(s.id) : null;
  return {
    id,
    name: typeof s.scientificName === 'string' && s.scientificName.trim() ? s.scientificName.trim().slice(0, 200) : null,
    standing: own === 'rejected' ? 'rejected' : own === 'verified' || s.validated === true ? 'validated' : 'not-assessed',
    flags: Array.isArray(s.flags) ? s.flags.filter((f) => typeof f === 'string').slice(0, 10) : [],
    bases: readBases(s),
    trashed: s.approvalStatus === 'trash' || /^ont trashcan$/i.test(String(s.categoryName ?? '')),
  };
}

export async function lookup(ids, fetcher = fetch) {
  const url = `${UPSTREAM}?observations=${ids.map((id) => `inat:${id}`).join(',')}`;
  const res = await fetcher(url, { headers: { accept: 'application/json', 'user-agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 429) return { status: 429, retryAfter: res.headers.get('retry-after') };
  if (res.status !== 200) return { status: 502 };
  const body = await res.json();
  if (!body || !Array.isArray(body.sequences)) return { status: 502 };
  const observations = Object.fromEntries(ids.map((id) => [id, []]));
  for (const s of body.sequences) {
    const list = observations[String(s?.inatObservationId ?? '')];
    if (list) list.push(readRecord(s));
  }
  return { status: 200, observations };
}

export async function handle({ request, waitUntil }, fetcher = fetch) {
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405, { allow: 'GET' });
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin') return json({ error: 'This lookup only serves MycoView’s own pages. MycoMap.org has its own API.' }, 403);
  const url = new URL(request.url);
  const ids = parseIds(url.searchParams.get('inat'));
  if (!ids) return json({ error: `Send 1 to ${MAX_IDS} iNaturalist observation numbers, separated by commas.` }, 400);

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`${url.origin}/api/mycomap/sequences?inat=${ids.join(',')}`);
  const hit = cache && await cache.match(key);
  if (hit) return hit;

  let answer;
  try { answer = await lookup(ids, fetcher); } catch { answer = { status: 502 }; }
  if (answer.status === 429) return json({ error: 'MycoMap is limiting requests right now. Try again in a few minutes.' }, 429, /^\d{1,5}$/.test(answer.retryAfter || '') ? { 'retry-after': answer.retryAfter } : {});
  if (answer.status !== 200) return json({ error: 'MycoMap did not give a readable answer.' }, 502);
  const res = json({ source: 'mycomap.org', checkedAt: new Date().toISOString(), observations: answer.observations });
  if (cache) { const put = cache.put(key, res.clone()); if (waitUntil) waitUntil(put); else await put; }
  return res;
}
