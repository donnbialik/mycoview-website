// Barcode Reliability Explorer API (Cloudflare Pages Function, catch-all under /api/explorer/).
//
// SECURITY MODEL (release 1, restricted reviewer release)
//  * Identity comes ONLY from a verified Cloudflare Access JWT (Cf-Access-Jwt-Assertion header): RS256 signature
//    against the Access team's keys, audience, expiry. No client-supplied identity is ever trusted.
//  * Every endpoint requires an identity, including every evidence endpoint. There are no public endpoints.
//  * env.OWNER_EMAIL (set in the Cloudflare dashboard, never in this public repository) names the owner. Anyone
//    else must be an active reviewer in D1, added by the owner.
//  * State-changing requests must be JSON with a same-origin Origin header (no cross-site form posts).
//  * The evidence release lives in D1, not in the static site, and is served only from here.
//  * Fails closed: without ACCESS_AUD and ACCESS_TEAM_DOMAIN (or test keys), nothing is served.
//
// Bindings: env.DB (D1). Variables: ACCESS_AUD, ACCESS_TEAM_DOMAIN, OWNER_EMAIL.
// Tests only: ACCESS_TEST_JWKS (public keys used instead of the Access team's) together with ALLOW_TEST_KEYS='1'.
import { MIGRATIONS } from './schema.js';
import { CONTRACT, FILES, validateManifest, canonical, sha256 } from '../contract/release.js';
import { SUPPLEMENT_CONTRACT, validateSupplement, citationsOf, CITATION } from '../contract/supplement.js';
import * as Q from './decisions.js';
import * as WS from './workingset.js';
import * as PJ from './placementjobs.js';
import * as TR from './treereview.js';
import * as TV from './treeversions.js';
import * as MB from './members.js';
import * as AS from './accesssync.js';

const DECISIONS = ['accept name', 'other name', 'reject as reference', 'unresolved'];
const VOUCHER = ['yes', 'no', 'unknown'];
const now = () => new Date().toISOString();
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: HEADERS });
const raw = (text, status = 200) => new Response(text, { status, headers: HEADERS });
const err = (status, message, detail) => json({ error: message, detail }, status);
const lower = s => String(s || '').trim().toLowerCase();

// ---------------------------------------------------------------- identity
const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
let certCache = { at: 0, domain: null, keys: null };
async function accessKeys(env) {
  if (env.ALLOW_TEST_KEYS === '1' && env.ACCESS_TEST_JWKS) return JSON.parse(env.ACCESS_TEST_JWKS).keys;
  if (!env.ACCESS_TEAM_DOMAIN) throw new Error('ACCESS_TEAM_DOMAIN is not configured');
  if (certCache.keys && certCache.domain === env.ACCESS_TEAM_DOMAIN && Date.now() - certCache.at < 600000) return certCache.keys;
  const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error('could not fetch the Access signing keys');
  certCache = { at: Date.now(), domain: env.ACCESS_TEAM_DOMAIN, keys: (await r.json()).keys };
  return certCache.keys;
}
// Verifies an Access token and returns its payload. A person's token carries an e-mail; a service token (used by
// the analysis computer, see placementjobs.js) carries common_name, the token's Client ID, and no e-mail.
export async function verifyAccessPayload(token, env) {
  const [h, p, s] = String(token).split('.');
  if (!h || !p || !s) throw new Error('malformed token');
  const header = JSON.parse(new TextDecoder().decode(b64url(h)));
  const payload = JSON.parse(new TextDecoder().decode(b64url(p)));
  if (header.alg !== 'RS256') throw new Error('unexpected algorithm');
  const key = (await accessKeys(env)).find(k => k.kid === header.kid);
  if (!key) throw new Error('unknown signing key');
  const ck = await crypto.subtle.importKey('jwk', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', ck, b64url(s), new TextEncoder().encode(`${h}.${p}`))) throw new Error('bad signature');
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!env.ACCESS_AUD || !aud.includes(env.ACCESS_AUD)) throw new Error('wrong audience');
  const t = Date.now() / 1000;
  if (!payload.exp || payload.exp < t) throw new Error('token expired');
  if (payload.nbf && payload.nbf > t + 60) throw new Error('token not yet valid');
  if (env.ACCESS_TEAM_DOMAIN && payload.iss && payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) throw new Error('wrong issuer');
  return payload;
}
export async function verifyAccessJwt(token, env) {
  const payload = await verifyAccessPayload(token, env);
  if (!payload.email) throw new Error('no e-mail in token');
  return lower(payload.email);
}

async function migrated(env) {
  try { return (await env.DB.prepare("SELECT id, sha256 FROM schema_migrations").all()).results; } catch { return null; }
}

// Returns { email, owner, reviewer (row or null) }.
async function identify(request, env) {
  const t = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!t) return null;
  const email = await verifyAccessJwt(t, env);
  const owner = !!env.OWNER_EMAIL && email === lower(env.OWNER_EMAIL);
  let reviewer = null;
  if (await migrated(env)) {
    reviewer = await env.DB.prepare('SELECT * FROM reviewers WHERE email = ?').bind(email).first();
    if (owner && !reviewer) {
      await env.DB.prepare("INSERT INTO reviewers (email, display_name, role, created_at) VALUES (?, 'Owner', 'owner', ?)").bind(email, now()).run();
      reviewer = await env.DB.prepare('SELECT * FROM reviewers WHERE email = ?').bind(email).first();
    }
    if (reviewer && owner && reviewer.role !== 'owner') reviewer = { ...reviewer, role: 'owner' };
    if (reviewer && !owner && reviewer.role === 'owner') reviewer = null;   // only OWNER_EMAIL is ever the owner
    if (reviewer && !reviewer.active) reviewer = null;
  }
  return { email, owner, reviewer };
}

// After any change to who may sign in: bring the Cloudflare Access group in step (accesssync.js) and record it.
async function syncAccessAfter(env, me) {
  const r = await AS.syncAccess(env, { write: true });
  if (r.configured) await audit(env, me.email, r.ok ? 'sync Cloudflare Access group' : 'Cloudflare Access sync problem', r.group_id || AS.GROUP_NAME,
    { added: r.added, removed: r.removed, created: r.created, error: r.error || null });
  return r;
}

async function audit(env, actor, action, object, payload) {
  await env.DB.prepare('INSERT INTO audit_events (actor, action, object, payload_sha256, at) VALUES (?, ?, ?, ?, ?)')
    .bind(actor, action, object, await sha256(canonical(payload ?? null)), now()).run();
}
const auditStmt = async (env, actor, action, object, payload) => env.DB.prepare('INSERT INTO audit_events (actor, action, object, payload_sha256, at) VALUES (?, ?, ?, ?, ?)')
  .bind(actor, action, object, await sha256(canonical(payload ?? null)), now());

// ---------------------------------------------------------------- reviews
function currentOf(rows) {
  const superseded = new Set(rows.filter(r => r.supersedes).map(r => r.supersedes));
  const cur = {};
  for (const r of rows) if (!superseded.has(r.id)) cur[r.reviewer_id] = r;
  return Object.values(cur);
}
// The outcome is DERIVED from current FORMAL reviews only; test reviews never count.
export function adjudicate(formal) {
  if (!formal.length) return { status: 'unreviewed', formal_reviewers: 0 };
  const key = r => r.decision + '|' + (r.decision === 'other name' ? lower(r.name_after_review) : '');
  if (formal.length === 1) return { status: 'single formal review', formal_reviewers: 1, decision: formal[0].decision };
  if (new Set(formal.map(key)).size > 1) return { status: 'disputed', formal_reviewers: formal.length };
  if (formal[0].decision === 'unresolved') return { status: 'unresolved', formal_reviewers: formal.length };
  return { status: 'agreed', formal_reviewers: formal.length, decision: formal[0].decision, name: formal[0].name_after_review || null };
}
const publicReview = r => ({ id: r.id, reviewer: r.display_name, mode: r.mode, decision: r.decision, name_after_review: r.name_after_review,
  voucher_confirmed: r.voucher_confirmed, identification_basis: r.identification_basis, boundary_interval: r.boundary_interval && JSON.parse(r.boundary_interval),
  notes: r.notes, supporting_references: r.supporting_references, evidence_sha256: r.evidence_sha256, supersedes: r.supersedes, created_at: r.created_at,
  supplement_sha256: r.supplement_sha256 ?? null, cited: r.cited ? JSON.parse(r.cited) : [] });

function validateReview(b, c) {
  const e = [];
  if (!DECISIONS.includes(b.decision)) e.push('decision must be one of: ' + DECISIONS.join(', '));
  if (b.decision === 'other name' && !String(b.name_after_review || '').trim()) e.push("give the name when the decision is 'other name'");
  if (!VOUCHER.includes(b.voucher_confirmed)) e.push('voucher_confirmed must be yes, no or unknown');
  if (!String(b.identification_basis || '').trim()) e.push('say what the identification rests on (identification_basis)');
  if (!String(b.notes || '').trim()) e.push('notes are required: record the evidence behind the decision');
  if (b.evidence_sha256 !== c.evidence_sha256) e.push('the evidence has changed since you opened this case; reload it before submitting');
  if (b.boundary_interval != null) {
    const iv = b.boundary_interval;
    if (!Array.isArray(iv) || iv.length !== 2 || !iv.every(Number.isInteger) || iv[0] > iv[1]) e.push('boundary_interval must be [start, end] with start <= end');
  }
  for (const k of ['notes', 'identification_basis', 'supporting_references', 'name_after_review']) if (String(b[k] || '').length > 8000) e.push(`${k} is too long`);
  return e;
}

// ---------------------------------------------------------------- releases
async function importRelease(env, me, b) {
  const errors = [];
  let manifest;
  try { manifest = JSON.parse(b.manifest_text); } catch { return err(400, 'the manifest is not valid JSON'); }
  errors.push(...validateManifest(manifest));
  const texts = { 'records.json': b.records_text, 'cases.json': b.cases_text };
  const digests = {};
  for (const f of FILES) {
    if (typeof texts[f] !== 'string' || !texts[f].length) { errors.push(`${f} is missing`); continue; }
    digests[f] = await sha256(texts[f]);
    if (manifest.files_sha256 && digests[f] !== manifest.files_sha256[f]) errors.push(`${f}: SHA-256 ${digests[f].slice(0, 12)}… does not match the manifest (${String(manifest.files_sha256[f]).slice(0, 12)}…)`);
  }
  if (errors.length) return err(400, 'the release was not imported', errors);
  if (await env.DB.prepare('SELECT id FROM releases WHERE id = ?').bind(manifest.release).first()) return err(409, `release ${manifest.release} already exists; releases are immutable`);
  let cases;
  try { cases = JSON.parse(texts['cases.json']); } catch { return err(400, 'cases.json is not valid JSON'); }
  if (!Array.isArray(cases) || cases.length !== manifest.cases) return err(400, 'cases.json does not match the manifest');
  const clash = cases.length ? (await env.DB.prepare(`SELECT id FROM review_cases WHERE id IN (${cases.map(() => '?').join(',')})`).bind(...cases.map(c => c.case_id)).all()).results : [];
  if (clash.length) return err(409, 'some case ids already exist in an earlier release; case ids must be unique', clash.map(x => x.id));
  const t = now();
  const st = [env.DB.prepare('INSERT INTO releases (id, contract, manifest_json, sha256_manifest, imported_at, imported_by) VALUES (?,?,?,?,?,?)')
    .bind(manifest.release, CONTRACT, b.manifest_text, await sha256(b.manifest_text), t, me.email)];
  for (const f of FILES) st.push(env.DB.prepare('INSERT INTO release_files (release_id, name, sha256, bytes, content) VALUES (?,?,?,?,?)')
    .bind(manifest.release, f, digests[f], new TextEncoder().encode(texts[f]).length, texts[f]));
  for (let i = 0; i < cases.length; i += 12) {          // 7 bound values per case; D1 allows 100 per statement
    const chunk = cases.slice(i, i + 12); const vals = [];
    for (const c of chunk) { const ev = canonical(c); vals.push(c.case_id, manifest.release, c.accession, c.kind, String(c.priority), ev, await sha256(ev)); }
    st.push(env.DB.prepare(`INSERT INTO review_cases (id, release_id, accession, kind, priority, evidence_json, evidence_sha256) VALUES ${chunk.map(() => '(?,?,?,?,?,?,?)').join(',')}`).bind(...vals));
  }
  st.push(await auditStmt(env, me.email, 'import release', manifest.release, { manifest_sha256: await sha256(b.manifest_text), files: digests }));
  await env.DB.batch(st);                                // one transaction: all or nothing
  return json({ imported: true, release: manifest.release, files_sha256: digests, cases: cases.length }, 201);
}

// ---------------------------------------------------------------- supplements (bre-supplement/1)
async function importSupplement(env, me, b) {
  const text = b && b.supplement_text;
  if (typeof text !== 'string' || !text.length) return err(400, 'supplement_text is missing');
  let s; try { s = JSON.parse(text); } catch { return err(400, 'the supplement is not valid JSON'); }
  const rel = s && typeof s.release === 'string' ? await env.DB.prepare('SELECT manifest_json FROM releases WHERE id = ?').bind(s.release).first() : null;
  if (!rel) return err(400, 'the supplement was not imported', [`release "${String(s && s.release)}" has not been imported`]);
  const errors = validateSupplement(s, JSON.parse(rel.manifest_json));
  const ids = Object.keys(s.cases || {});
  const known = new Set((await env.DB.prepare('SELECT id FROM review_cases WHERE release_id = ?').bind(s.release).all()).results.map(r => r.id));
  for (const id of ids) if (!known.has(id)) errors.push(`case ${id} is not a review case of release ${s.release}`);
  const rows = ids.map(id => [id, canonical(s.cases[id])]);
  for (const [id, t] of rows) if (new TextEncoder().encode(t).length > 1900000) errors.push(`case ${id}: its supplement entry is too large for one database row`);
  if (errors.length) return err(400, 'the supplement was not imported', errors);
  const digest = await sha256(text);
  if (await env.DB.prepare('SELECT id FROM supplements WHERE id = ? OR sha256 = ?').bind(s.supplement, digest).first()) return err(409, `supplement ${s.supplement} already exists; supplements are immutable`);
  const { cases, ...header } = s;
  const st = [env.DB.prepare('INSERT INTO supplements (id, release_id, kind, contract, header_json, sha256, bytes, imported_at, imported_by) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(s.supplement, s.release, s.kind, SUPPLEMENT_CONTRACT, canonical(header), digest, new TextEncoder().encode(text).length, now(), me.email)];
  for (const [id, t] of rows) st.push(env.DB.prepare('INSERT INTO supplement_cases (supplement_id, case_id, content_json) VALUES (?,?,?)').bind(s.supplement, id, t));
  st.push(await auditStmt(env, me.email, 'import supplement', s.supplement, { sha256: digest, release: s.release, cases: ids.length }));
  await env.DB.batch(st);                                // one transaction: all or nothing
  return json({ imported: true, supplement: s.supplement, sha256: digest, cases: ids.length }, 201);
}
async function supplementsFor(env, caseId) {
  const rows = (await env.DB.prepare(`SELECT s.id, s.kind, s.header_json, s.sha256, s.imported_at, c.content_json FROM supplement_cases c
      JOIN supplements s ON s.id = c.supplement_id WHERE c.case_id = ? ORDER BY s.imported_at`).bind(caseId).all()).results;
  return rows.map(r => ({ id: r.id, kind: r.kind, sha256: r.sha256, imported_at: r.imported_at, header: JSON.parse(r.header_json), entry: JSON.parse(r.content_json) }));
}

async function releaseList(env) {
  const rows = (await env.DB.prepare('SELECT id, manifest_json, sha256_manifest, imported_at FROM releases ORDER BY imported_at').all()).results;
  return rows.map(r => ({ id: r.id, manifest: JSON.parse(r.manifest_json), sha256_manifest: r.sha256_manifest, imported_at: r.imported_at }));
}

// ---------------------------------------------------------------- handler
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/explorer\/?/, '').replace(/\/$/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const M = request.method;
  if (!env.DB) return err(503, 'the Explorer database is not bound (D1 binding "DB")');
  if (parts[0] === 'worker') return PJ.workerRequest(request, env, parts.slice(1), { json, err, raw, audit, auditStmt, verifyAccessPayload, migrated, rebuilds: TV.workerRequest });
  if (parts[0] === 'publish') return TR.publisherRequest(request, env, parts.slice(1), { json, err, raw, auditStmt, verifyAccessPayload, migrated });
  let who;
  try { who = await identify(request, env); } catch (e) { return err(401, 'sign-in could not be verified', String(e.message || e)); }
  if (!who) return err(401, 'sign-in required (Cloudflare Access)');
  if (M !== 'GET') {
    const origin = request.headers.get('Origin');
    if (!origin || origin !== url.origin) return err(403, 'cross-origin requests are refused');
    const upload = M === 'PUT' && ((parts[0] === 'sources' || parts[0] === 'trees') && parts.length === 1
      || parts[0] === 'trees' && parts.length === 3 && parts[2] === 'alignment');     // the raw-file uploads (owner)
    if (!(request.headers.get('content-type') || '').startsWith(upload ? 'application/octet-stream' : 'application/json'))
      return err(415, upload ? 'uploads must be sent as application/octet-stream' : 'requests must be JSON');
  }
  const applied = await migrated(env);
  try {
    // ---- owner set-up (works before the schema exists)
    if (parts[0] === 'admin' && parts[1] === 'status' && M === 'GET') {
      if (!who.owner) return err(403, 'only the owner can see the set-up status');
      const have = Object.fromEntries((applied || []).map(r => [r.id, r.sha256]));
      const mig = [];
      for (const m of MIGRATIONS) { const h = await sha256(m.statements.join(';\n')); mig.push({ id: m.id, applied: !!have[m.id], changed_since_applied: !!have[m.id] && have[m.id] !== h }); }
      return json({ owner: who.email, migrations: mig, releases: applied ? (await releaseList(env)).map(r => ({ id: r.id, imported_at: r.imported_at })) : [] });
    }
    if (parts[0] === 'admin' && parts[1] === 'migrate' && M === 'POST') {
      if (!who.owner) return err(403, 'only the owner can change the database schema');
      const have = Object.fromEntries((applied || []).map(r => [r.id, r.sha256]));
      const done = [];
      for (const m of MIGRATIONS) {
        const h = await sha256(m.statements.join(';\n'));
        if (have[m.id]) { if (have[m.id] !== h) return err(409, `migration ${m.id} was changed after it was applied; refusing to continue`); continue; }
        await env.DB.batch([...m.statements.map(s => env.DB.prepare(s)),
          env.DB.prepare('INSERT INTO schema_migrations (id, sha256, applied_at, applied_by) VALUES (?,?,?,?)').bind(m.id, h, now(), who.email)]);
        done.push(m.id);
      }
      if (done.length) await audit(env, who.email, 'apply migrations', done.join(','), { done });
      return json({ applied: done });
    }
    if (!applied) return err(503, 'the Explorer is not set up yet; the owner must apply the database schema first');
    const me = who.reviewer;
    if (!me) return err(403, 'this account is not an active reviewer');

    if (M === 'GET' && parts[0] === 'me') return json({ display_name: me.display_name, role: me.role, formal_reviews_enabled: !!me.formal_reviews_enabled });

    // ---- evidence (restricted: served only here, never as static files)
    if (M === 'GET' && parts[0] === 'releases' && parts.length === 1) return json({ releases: await releaseList(env) });
    if (M === 'GET' && parts[0] === 'releases' && parts.length === 2) {
      const r = (await releaseList(env)).find(x => x.id === parts[1]);
      return r ? json(r) : err(404, 'no such release');
    }
    if (M === 'GET' && parts[0] === 'releases' && parts.length === 3 && FILES.includes(parts[2])) {
      const f = await env.DB.prepare('SELECT content, sha256 FROM release_files WHERE release_id = ? AND name = ?').bind(parts[1], parts[2]).first();
      if (!f) return err(404, 'no such release file');
      const res = raw(f.content); res.headers.set('x-content-sha256', f.sha256); return res;   // byte-for-byte as exported
    }

    // ---- review cases
    if (M === 'GET' && parts[0] === 'cases' && parts.length === 1) {
      const cs = (await env.DB.prepare('SELECT id, release_id, accession, kind, priority, evidence_sha256 FROM review_cases ORDER BY release_id, priority, id').all()).results;
      const rv = (await env.DB.prepare('SELECT id, case_id, reviewer_id, mode, decision, name_after_review, supersedes FROM reviews ORDER BY id').all()).results;
      const by = {}; for (const r of rv) (by[r.case_id] ||= []).push(r);
      return json({ cases: cs.map(c => { const cur = currentOf(by[c.id] || []); const mine = cur.find(r => r.reviewer_id === me.id);
        return { ...c, adjudication: adjudicate(cur.filter(r => r.mode === 'formal')).status, my_current_review: mine ? mine.decision : null, my_mode: mine ? mine.mode : null }; }) });
    }
    if (M === 'GET' && parts[0] === 'cases' && parts.length === 2) {
      const c = await env.DB.prepare('SELECT * FROM review_cases WHERE id = ?').bind(parts[1]).first();
      if (!c) return err(404, 'no such case');
      const all = (await env.DB.prepare('SELECT r.*, v.display_name FROM reviews r JOIN reviewers v ON v.id = r.reviewer_id WHERE case_id = ? ORDER BY r.id').bind(c.id).all()).results;
      const cur = currentOf(all); const mine = all.filter(r => r.reviewer_id === me.id);
      const reviewed = cur.some(r => r.reviewer_id === me.id);
      const reveal = url.searchParams.get('reveal') === '1' && me.role === 'owner';
      // Independence: other reviewers' decisions stay hidden until you have submitted your own review of this case.
      if (reveal && !reviewed) await audit(env, me.email, 'reveal reviews before own review', c.id, { case: c.id });
      const show = reviewed || reveal;
      const { evidence_json, ...meta } = c;
      return json({ case: meta, evidence: JSON.parse(evidence_json), adjudication: adjudicate(cur.filter(r => r.mode === 'formal')),
        my_reviews: mine.map(publicReview), others: show ? all.filter(r => r.reviewer_id !== me.id).map(publicReview) : null, others_hidden: !show,
        others_count: new Set(all.filter(r => r.reviewer_id !== me.id).map(r => r.reviewer_id)).size,
        acceptances: (await env.DB.prepare('SELECT id, target_release, decision, name_accepted, created_at FROM acceptances WHERE case_id = ?').bind(c.id).all()).results,
        supplements: await supplementsFor(env, c.id) });
    }
    if (M === 'POST' && parts[0] === 'reviews' && parts.length === 1) {
      if (me.role === 'observer') return err(403, 'observers cannot submit reviews');
      const b = await request.json();
      const c = await env.DB.prepare('SELECT id, evidence_sha256 FROM review_cases WHERE id = ?').bind(b.case_id).first();
      if (!c) return err(404, 'no such case');
      const errors = validateReview(b, c);
      const mode = b.mode === 'formal' ? 'formal' : 'test';
      if (mode === 'formal' && !me.formal_reviews_enabled) errors.push('formal reviews are not enabled for your account yet; this review can be submitted as a test review');
      if (b.supersedes != null) {
        const prev = await env.DB.prepare('SELECT r.*, (SELECT id FROM reviews WHERE supersedes = r.id) AS superseded_by FROM reviews r WHERE r.id = ?').bind(b.supersedes).first();
        if (!prev || prev.reviewer_id !== me.id || prev.case_id !== c.id) errors.push('you can only supersede your own review of this case');
        else if (prev.superseded_by) errors.push('that review has already been superseded');
        else if (prev.mode === 'formal' && mode === 'test') errors.push('a formal review cannot be superseded by a test review');
      }
      // Corroborators cited from a supplement must exist in that supplement's entry for this case.
      let cited = null;
      if (b.supplement_sha256 != null || (Array.isArray(b.cited) && b.cited.length)) {
        const sup = b.supplement_sha256 == null ? null : await env.DB.prepare(`SELECT c.content_json FROM supplements s JOIN supplement_cases c ON c.supplement_id = s.id
            WHERE s.sha256 = ? AND c.case_id = ?`).bind(String(b.supplement_sha256), c.id).first();
        if (!sup) errors.push('supplement_sha256 does not name a supplement of this case');
        else {
          const ok = new Set(citationsOf(JSON.parse(sup.content_json))); const xs = Array.isArray(b.cited) ? b.cited : [];
          if (xs.length > 200) errors.push('cite at most 200 corroborators');
          for (const x of xs.slice(0, 200)) if (typeof x !== 'string' || !CITATION.test(x) || !ok.has(x)) errors.push(`cited "${String(x).slice(0, 40)}" is not a corroborator of this case in that supplement`);
          cited = JSON.stringify([...new Set(xs)].sort());
        }
      }
      if (errors.length) return err(400, 'the review was not saved', errors);
      const r = await env.DB.prepare(`INSERT INTO reviews (case_id, reviewer_id, mode, decision, name_after_review, voucher_confirmed, identification_basis,
          boundary_interval, notes, supporting_references, evidence_sha256, supersedes, created_at, supplement_sha256, cited) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`)
        .bind(c.id, me.id, mode, b.decision, b.decision === 'other name' ? String(b.name_after_review).trim() : null, b.voucher_confirmed, String(b.identification_basis).trim(),
          b.boundary_interval != null ? JSON.stringify(b.boundary_interval) : null, String(b.notes).trim(), String(b.supporting_references || '').trim() || null,
          b.evidence_sha256, b.supersedes ?? null, now(), b.supplement_sha256 == null ? null : String(b.supplement_sha256), cited).first();
      await audit(env, me.email, mode === 'formal' ? 'submit formal review' : 'submit test review', c.id, { review_id: r.id, ...b });
      return json({ saved: true, review_id: r.id, mode }, 201);
    }

    // ---- genus review questions and decisions (bre-questions/1)
    const H = { json, err, audit, auditStmt, labelsReady: applied.some(m => m.id === '0013_placement_job_labels') };
    const genusReady = applied.some(m => m.id === '0003_genus_decisions') && applied.some(m => m.id === '0004_question_set_withdrawals');
    if (!genusReady && (parts[0] === 'question-sets' || parts[0] === 'decisions' || (parts[0] === 'admin' && parts[1] === 'question-sets') || (parts[0] === 'reviewers' && (parts.length === 1 && M === 'GET' || parts[2] === 'genera'))))
      return err(503, 'the database needs the genus-decisions update; the owner applies it on the set-up page');
    if (M === 'GET' && parts[0] === 'question-sets' && parts.length === 1) return Q.listSets(env, me, H, me.role === 'owner' && url.searchParams.get('withdrawn') === '1');
    if (M === 'GET' && parts[0] === 'question-sets' && parts.length === 2) return Q.getSet(env, me, parts[1], H);
    if (M === 'GET' && parts[0] === 'question-sets' && parts.length === 4 && parts[2] === 'questions') return Q.getQuestion(env, me, parts[1], parts[3], url.searchParams.get('reveal') === '1', H);
    if (M === 'POST' && parts[0] === 'question-sets' && parts.length === 5 && parts[2] === 'questions' && parts[4] === 'pass') {
      if (!applied.some(m => m.id === '0006_question_passes')) return err(503, "the database needs the 'beyond my expertise' update; the owner applies it on the set-up page");
      return Q.postPass(env, me, parts[1], parts[3], await request.json(), H);
    }
    if (M === 'POST' && parts[0] === 'decisions' && parts.length === 1) {
      const b = await request.json();
      const res = await Q.postDecision(env, me, b, H);
      if (res.status === 201) {           // a decided outcome changes the genus working set at once
        const g = await env.DB.prepare('SELECT genus FROM question_sets WHERE id = ?').bind(b.set_id).first();
        if (g) await WS.syncGenus(env, g.genus, me.email, H, { set_id: b.set_id, question_id: b.question_id });
      }
      return res;
    }

    // ---- genus working sets (bre-workingset/1)
    const wsReady = applied.some(m => m.id === '0005_working_sets');
    if (!wsReady && (parts[0] === 'working-sets' || (parts[0] === 'admin' && parts[1] === 'working-sets')))
      return err(503, 'the database needs the working-sets update; the owner applies it on the set-up page');
    if (M === 'GET' && parts[0] === 'working-sets' && parts.length === 1) return WS.listWorkingSets(env, H);
    if (M === 'GET' && parts[0] === 'working-sets' && parts.length === 2) return WS.getWorkingSet(env, parts[1], H);
    if (M === 'GET' && parts[0] === 'working-sets' && parts.length === 3 && parts[2] === 'changes') return WS.getChanges(env, parts[1], H);
    if (M === 'GET' && parts[0] === 'working-sets' && parts.length === 3 && (parts[2] === 'fasta' || parts[2] === 'csv'))
      return WS.exportWorkingSet(env, me, parts[1], parts[2], (url.searchParams.get('roles') || '').split(',').filter(Boolean), H);

    // ---- placement jobs and paper files (placementjobs.js)
    const pjReady = applied.some(m => m.id === '0007_placement_jobs');
    if (!pjReady && (parts[0] === 'placement' || parts[0] === 'sources'))
      return err(503, 'the database needs the placement update; the owner applies it on the set-up page');
    if (parts[0] === 'placement' || parts[0] === 'sources') return PJ.reviewerRequest(request, env, me, parts, url, { ...H, raw });

    // ---- reviewer trees (treereview.js)
    const trReady = applied.some(m => m.id === '0008_tree_reviews');
    if (!trReady && parts[0] === 'trees') return err(503, 'the database needs the tree-review update; the owner applies it on the set-up page');
    if (parts[0] === 'trees') {
      if (M === 'PUT' && parts.length === 1) return me.role === 'owner' ? await TR.upload(request, env, me, H) : err(403, 'only the owner can upload trees');
      // Personal versions ("My version"): each person's own, never the master tree (treeversions.js; needs the 0012 update).
      if (parts[2] === 'versions') return await TV.request(request, env, me, parts, { ...H, versionsReady: applied.some(m => m.id === '0012_tree_versions') });
      // Retractions (taking an answer back) need the 0011 update; everything else works without it.
      const TH = { ...H, retractReady: applied.some(m => m.id === '0011_tree_answer_retractions'), jobsForTree: PJ.jobsForTree };
      if ((M === 'POST' && parts[2] === 'withdraw') || (M === 'GET' && parts[2] === 'ledger') || (M === 'PUT' && parts[2] === 'alignment'))
        return me.role === 'owner' ? await TR.ownerRequest(request, env, me, parts, TH) : err(403, 'only the owner can do this');
      return await TR.reviewerRequest(request, env, me, parts, url, TH);
    }

    // ---- owner only
    if (me.role !== 'owner') return err(403, 'only the owner can do this');
    if (M === 'POST' && parts[0] === 'admin' && parts[1] === 'question-sets' && parts.length === 2) {
      const res = await Q.importQuestionSet(env, me, await request.json(), H);
      return res;
    }
    if (M === 'POST' && parts[0] === 'admin' && parts[1] === 'working-sets' && parts.length === 2) return WS.importWorkingSet(env, me, await request.json(), H);
    if (M === 'POST' && parts[0] === 'working-sets' && parts.length === 3 && parts[2] === 'changes') return WS.postChange(env, me, parts[1], await request.json(), H);
    if (M === 'POST' && parts[0] === 'working-sets' && parts.length === 5 && parts[2] === 'changes' && parts[4] === 'undo') return WS.undoChange(env, me, parts[1], Number(parts[3]), await request.json(), H);
    if (M === 'POST' && parts[0] === 'working-sets' && parts.length === 3 && parts[2] === 'sync') return H.json(await WS.syncGenus(env, parts[1], me.email, H) || { error: 'not set up' });
    if (M === 'POST' && parts[0] === 'admin' && parts[1] === 'question-sets' && parts.length === 4 && parts[3] === 'withdraw') return Q.withdrawSet(env, me, parts[2], await request.json(), H);
    if (M === 'GET' && parts[0] === 'question-sets' && parts.length === 3 && parts[2] === 'ledger') return Q.ledger(env, me, parts[1], H);
    if (M === 'POST' && parts[0] === 'reviewers' && parts.length === 3 && parts[2] === 'genera') return Q.setGenera(env, me, Number(parts[1]), await request.json(), H);
    if (M === 'POST' && parts[0] === 'admin' && parts[1] === 'releases') return importRelease(env, me, await request.json());
    if (M === 'POST' && parts[0] === 'admin' && parts[1] === 'supplements') return importSupplement(env, me, await request.json());
    if (M === 'POST' && parts[0] === 'acceptances') {
      const b = await request.json();
      const c = await env.DB.prepare('SELECT id, release_id, priority FROM review_cases WHERE id = ?').bind(b.case_id).first();
      if (!c) return err(404, 'no such case');
      if (!b.target_release || b.target_release === c.release_id) return err(400, 'an acceptance must target a FUTURE release, never the one the case belongs to');
      if (await env.DB.prepare('SELECT id FROM releases WHERE id = ?').bind(b.target_release).first()) return err(400, 'that release already exists; an acceptance can only target a future release');
      const all = (await env.DB.prepare('SELECT * FROM reviews WHERE case_id = ? ORDER BY id').bind(c.id).all()).results;
      const formal = currentOf(all).filter(r => r.mode === 'formal'); const a = adjudicate(formal);
      const need = c.priority === 'A' ? 2 : 1;
      if (formal.length < need) return err(409, `priority ${c.priority} cases need ${need} independent formal review${need > 1 ? 's' : ''}`, { adjudication: a });
      if (!(a.status === 'agreed' || (need === 1 && a.status === 'single formal review' && formal[0].decision !== 'unresolved')))
        return err(409, 'this case has no agreed formal outcome to accept', { adjudication: a });
      const res = await env.DB.prepare('INSERT INTO acceptances (case_id, target_release, accepted_by, basis_review_ids, decision, name_accepted, created_at) VALUES (?,?,?,?,?,?,?) RETURNING id')
        .bind(c.id, b.target_release, me.id, JSON.stringify(formal.map(r => r.id)), formal[0].decision, formal[0].name_after_review || null, now()).first();
      await audit(env, me.email, 'accept outcome into a future release', c.id, { acceptance_id: res.id, target_release: b.target_release, basis: formal.map(r => r.id) });
      return json({ accepted: true, acceptance_id: res.id, target_release: b.target_release, note: 'recorded for a future release; the current release is unchanged' }, 201);
    }
    if (parts[0] === 'members') return MB.ownerRequest(request, env, me, parts, { ...H, audit, afterChange: () => syncAccessAfter(env, me) });
    if (parts[0] === 'access-sync' && parts.length === 1) {
      if (M === 'GET') return json(await AS.syncAccess(env, { write: false }));
      if (M === 'POST') return json(await syncAccessAfter(env, me));
    }
    if (M === 'GET' && parts[0] === 'reviewers') {
      const rs = (await env.DB.prepare('SELECT id, email, display_name, role, formal_reviews_enabled, active, created_at FROM reviewers ORDER BY id').all()).results;
      const gs = (await env.DB.prepare('SELECT reviewer_id, genus FROM reviewer_genera ORDER BY genus').all()).results;
      return json({ reviewers: rs.map(r => ({ ...r, genera: gs.filter(g => g.reviewer_id === r.id).map(g => g.genus) })) });
    }
    if (M === 'POST' && parts[0] === 'reviewers' && parts.length === 1) {
      const b = await request.json();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email || '') || !['reviewer', 'observer'].includes(b.role) || !String(b.display_name || '').trim())
        return err(400, 'give an e-mail, a display name and a role (reviewer or observer)');
      if (await env.DB.prepare('SELECT id FROM reviewers WHERE email = ?').bind(lower(b.email)).first()) return err(409, 'that reviewer already exists');
      await env.DB.prepare('INSERT INTO reviewers (email, display_name, role, created_at) VALUES (?,?,?,?)').bind(lower(b.email), String(b.display_name).trim(), b.role, now()).run();
      await audit(env, me.email, 'add reviewer', lower(b.email), { role: b.role });
      return json({ added: true, access: await syncAccessAfter(env, me) }, 201);
    }
    if (M === 'POST' && parts[0] === 'reviewers' && parts.length === 3 && ['formal', 'active'].includes(parts[2])) {
      const b = await request.json(); const id = Number(parts[1]);
      const r = await env.DB.prepare('SELECT * FROM reviewers WHERE id = ?').bind(id).first();
      if (!r) return err(404, 'no such reviewer');
      if (r.role === 'owner' && parts[2] === 'active') return err(400, 'the owner account cannot be deactivated here');
      await env.DB.prepare(`UPDATE reviewers SET ${parts[2] === 'formal' ? 'formal_reviews_enabled' : 'active'} = ? WHERE id = ?`).bind(b.enabled ? 1 : 0, id).run();
      await audit(env, me.email, `${b.enabled ? 'enable' : 'disable'} ${parts[2] === 'formal' ? 'formal reviews' : 'account'}`, r.email, { enabled: !!b.enabled });
      return json(parts[2] === 'active' ? { updated: true, access: await syncAccessAfter(env, me) } : { updated: true });
    }
    if (M === 'GET' && parts[0] === 'audit') return json({ events: (await env.DB.prepare('SELECT * FROM audit_events ORDER BY id DESC LIMIT 500').all()).results });
    return err(404, 'no such endpoint');
  } catch (e) {
    return err(500, 'the server could not complete this request', String(e.message || e));
  }
}
