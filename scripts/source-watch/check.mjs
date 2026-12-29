// Checks every service in sources.mjs the way a visitor's browser would use it. Used by .github/workflows/source-watch.yml.
//   node scripts/source-watch/check.mjs [--once] [--report file.md] [--only text]
// Exit code: 0 all fine, 1 something is broken.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SOURCES } from './sources.mjs';

const ORIGIN = 'https://mycoview.com', TIMEOUT = 45000;
const UA = 'MycoView-SourceWatch/1.0 (+https://mycoview.com; mycoview@mycoview.com)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** One request, following redirects by hand. A browser refuses a cross-site data request if ANY step, the redirect included,
    lacks an Access-Control-Allow-Origin header; ordinary clients follow it happily, which is how the Dec 2026 radar move was missed. */
export async function request(s, doFetch = fetch) {
  let url = typeof s.url === 'function' ? s.url() : s.url, method = s.body ? 'POST' : 'GET', body = s.body, origin = ORIGIN;
  const signal = AbortSignal.timeout(TIMEOUT), moved = [];
  for (let hop = 0; hop < 6; hop++) {
    const headers = { 'user-agent': UA }; if (s.browser && !s.image) headers.origin = origin; if (body) headers['content-type'] = 'application/x-www-form-urlencoded';
    const r = await doFetch(url, { method, body, headers, redirect: 'manual', signal });
    const redirect = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (s.browser && !s.image) {
      const allow = r.headers.get('access-control-allow-origin');
      if (allow !== '*' && allow !== origin) {
        if (redirect) throw new Error(`has moved to ${new URL(redirect, url).host}, and browsers block the redirect. Point the tool at the new address`);
        throw new Error(r.ok ? 'no longer allows other websites to read it (no CORS header)' : `HTTP ${r.status}`);
      }
    }
    if (redirect) { const next = new URL(redirect, url); if (next.host !== new URL(url).host) { moved.push(next.host); if (s.browser && !s.image) origin = 'null'; }
      if (r.status === 303 || ((r.status === 301 || r.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; } url = next.href; continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer()); let data = buf;
    if (s.type === 'json') { try { data = JSON.parse(buf.toString('utf8')); } catch { throw new Error('did not return JSON'); } if (data?.error) throw new Error(`service error: ${String(data.error.message || data.reason || data.error).slice(0, 160)}`); }
    if (s.type === 'png' && !(buf[0] === 0x89 && buf[1] === 0x50) && !(buf[0] === 0xff && buf[1] === 0xd8)) throw new Error('did not return an image');
    const verdict = s.ok ? s.ok(data) : true; if (verdict !== true) throw new Error(verdict);
    return { moved };
  }
  throw new Error('too many redirects');
}
export async function checkSource(s, doFetch = fetch) {
  if (!s.anyOf) return request(s, doFetch);
  const why = []; for (const alt of s.anyOf) { try { return await request({ ...alt, browser: s.browser }, doFetch); } catch (e) { why.push(`${new URL(alt.url).host}: ${e.message}`); } }
  throw new Error(why.join('; '));
}
const reason = e => e.name === 'TimeoutError' ? `no answer in ${TIMEOUT / 1000} seconds` : e.cause?.code ? `could not connect (${e.cause.code})` : e.message;

/** Failures are retried after 2 and then 8 more minutes, so a brief hiccup raises no alarm. */
export async function run(list = SOURCES, { waits = [2 * 6e4, 8 * 6e4], doFetch = fetch, log = console.log } = {}) {
  const fails = new Map(), warnings = []; let todo = list;
  for (let round = 0; ; round++) {
    for (const s of todo) {
      try { const r = await checkSource(s, doFetch); fails.delete(s); if (r.moved.length) warnings.push(`${s.name}: still works, but now forwards to ${r.moved.join(' → ')}`); log(`ok    ${s.name}`); }
      catch (e) { fails.set(s, reason(e)); log(`FAIL  ${s.name}: ${reason(e)}`); }
    }
    todo = [...fails.keys()]; if (!todo.length || round >= waits.length) break;
    log(`Trying ${todo.length} again in ${waits[round] / 6e4} minutes`); await sleep(waits[round]);
  }
  return { failures: [...fails].map(([s, why]) => ({ name: s.name, tools: s.tools, why })), warnings, checked: list.length };
}
export function report({ failures, warnings, checked }) {
  const l = [];
  if (failures.length) l.push(`${failures.length} of the ${checked} data sources the tools use failed three tries over about 10 minutes.`, '', '| Source | What visitors lose | What went wrong |', '|---|---|---|',
    ...failures.map(f => `| ${f.name} | ${f.tools.join(', ')} | ${f.why.replace(/\|/g, '/')} |`));
  if (warnings.length) l.push('', '**Worth updating soon**', '', ...warnings.map(w => `- ${w}`));
  l.push('', 'Checked daily by `.github/workflows/source-watch.yml`. This issue closes by itself once everything works again.');
  return l.join('\n');
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const a = process.argv.slice(2), val = k => a.includes(k) ? a[a.indexOf(k) + 1] : null, only = val('--only');
  const out = await run(only ? SOURCES.filter(s => s.name.toLowerCase().includes(only.toLowerCase())) : SOURCES, a.includes('--once') ? { waits: [] } : {});
  out.warnings.forEach(w => console.log('note  ' + w)); console.log(`${out.checked - out.failures.length} of ${out.checked} sources fine`);
  if (val('--report')) writeFileSync(val('--report'), report(out)); process.exitCode = out.failures.length ? 1 : 0;
}
