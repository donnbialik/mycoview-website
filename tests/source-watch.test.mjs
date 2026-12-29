import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCES, LINK_ONLY } from '../scripts/source-watch/sources.mjs';
import { request, run, report } from '../scripts/source-watch/check.mjs';

const reply = (status, headers = {}, body = '{}') => new Response(status === 301 ? null : body, { status, headers });
const json = { name: 't', tools: ['Tool'], browser: true, type: 'json', url: 'https://old.example/a' };
const cors = { 'access-control-allow-origin': '*' };

test('a redirect without a CORS header fails, as in a browser (the Dec 2026 radar archive move)', async () => {
  const f = async u => u.startsWith('https://old') ? reply(301, { location: 'https://new.example/a' }) : reply(200, cors);
  await assert.rejects(request(json, f), /has moved to new\.example, and browsers block/);
  await assert.doesNotReject(request({ ...json, browser: false }, f), 'a server-side request may follow it');
});
test('a redirect with CORS works but is reported as moved', async () => {
  const f = async u => u.startsWith('https://old') ? reply(301, { ...cors, location: 'https://new.example/a' }) : reply(200, cors);
  assert.deepEqual((await request(json, f)).moved, ['new.example']);
});
test('missing CORS, errors, wrong content and stale data all fail', async () => {
  await assert.rejects(request(json, async () => reply(200)), /no CORS header/);
  await assert.rejects(request(json, async () => reply(503, cors)), /HTTP 503/);
  await assert.rejects(request(json, async () => reply(200, cors, '<html>')), /did not return JSON/);
  await assert.rejects(request(json, async () => reply(200, cors, '{"error":{"message":"Invalid URL"}}')), /service error: Invalid URL/);
  const radar = SOURCES.find(s => s.name === 'IEM radar, current totals');
  await assert.rejects(request(radar, async () => reply(200, cors, '{"meta":{"end_valid":"2026-01-01T00:00:00Z"}}')), /hours old/);
});
test('a brief hiccup is retried and raises no alarm; a lasting fault does', async () => {
  let n = 0; const quiet = () => {};
  assert.equal((await run([json], { waits: [0, 0], log: quiet, doFetch: async () => ++n < 2 ? reply(503, cors) : reply(200, cors) })).failures.length, 0);
  const out = await run([json], { waits: [0, 0], log: quiet, doFetch: async () => reply(503, cors) });
  assert.equal(out.failures.length, 1); assert.match(report(out), /\| t \| Tool \| HTTP 503 \|/);
});
test('every outside service the tools fetch is being watched', () => {
  const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.(js|mjs|html|astro)$/.test(e.name) ? [join(dir, e.name)] : []);
  const watched = new Set(SOURCES.flatMap(s => s.anyOf || [s]).map(s => new URL(typeof s.url === 'function' ? s.url() : s.url).host).concat(LINK_ONLY));
  // called by our own server functions, and checked through the MycoView lookups
  watched.add('sdmdataaccess.sc.egov.usda.gov');
  const unwatched = new Map();
  for (const f of ['public/investigate', 'env', 'functions'].flatMap(files)) {
    const src = readFileSync(f, 'utf8').replace(/<a\b[^>]*>/gi, '').replace(/href\s*[:=]\s*[`'"][^`'"]*/gi, '').replace(/^\s*(\/\/|\*).*$/gm, '');
    for (const m of src.matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) if (!watched.has(m[1].toLowerCase())) (unwatched.get(m[1]) || unwatched.set(m[1], new Set()).get(m[1])).add(f);
  }
  assert.deepEqual([...unwatched].map(([h, fs]) => `${h} (${[...fs].join(', ')})`), [], 'add these to scripts/source-watch/sources.mjs, or to LINK_ONLY if a tool only links to them');
});
