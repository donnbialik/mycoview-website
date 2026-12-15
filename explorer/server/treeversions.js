// Personal versions of reviewer trees ("My version") and their rebuilds. Called from api.js, which has verified the
// caller; the worker endpoints are called from placementjobs.workerRequest, which has verified the analysis computer.
//
// Rules
//  * A version belongs to the person who made it. Nobody else sees it, the owner included: it is their own work.
//  * It never changes the master tree, the answers, or anything another person sees.
//  * Saves are append-only; the newest is the state. A save records which revision of the tree it was made on.
//  * A rebuild is a job for the analysis computer: re-infer the tree from the kept tips of one save. Rebuild jobs have
//    their own queue (not placement_jobs), so an analysis computer that does not know them is never handed one.
import { VERSION_CONTRACT, REBUILD_JOB, REBUILD_RESULT, MAX_NAME, MIN_REBUILD_TIPS, MAX_RESULT_BYTES, emptyState, normaliseState, validateState,
  topologyPart, validateRebuildResult } from '../contract/treeversion.js';
import { canonical, sha256 } from '../contract/release.js';
import { resolveTree, seriesOf } from './treereview.js';

const now = () => new Date().toISOString();
const ENDED = ['done', 'failed', 'cancelled'];
const ACTIVE_LIMIT = 3;            // unfinished rebuilds one person may have waiting at once
const NAME = /^[^\r\n\t<>]{1,80}$/;
const cleanName = s => String(s ?? '').trim().replace(/\s+/g, ' ');
const statusOf = s => s || 'waiting';
const STATUS_SQL = `(SELECT status FROM tree_rebuild_events e WHERE e.rebuild_id = r.id ORDER BY e.id DESC LIMIT 1)`;

async function saveRow(env, version, t, kind, name, state) {
  const n = normaliseState(state);
  const text = canonical(n);
  const digest = await sha256(text), topo = await sha256(canonical(topologyPart(n)));
  return { stmt: env.DB.prepare(`INSERT INTO tree_version_saves (version_id, tree_id, kind, name, state_json, sha256, topology_sha256, created_at)
    VALUES (?,?,?,?,?,?,?,?) RETURNING id`).bind(version, t.id, kind, name, text, digest, topo, now()), sha256: digest, topology_sha256: topo, state: n };
}

// The caller's versions of one series, each with its newest save (deleted versions left out).
async function myVersions(env, me, series) {
  const rows = (await env.DB.prepare(`SELECT v.id, v.created_at, v.from_version, s.id AS save_id, s.tree_id, s.kind, s.name, s.state_json, s.sha256, s.topology_sha256,
      s.created_at AS saved_at, (SELECT COUNT(*) FROM tree_version_saves x WHERE x.version_id = v.id) AS saves
    FROM tree_versions v JOIN tree_version_saves s ON s.id = (SELECT MAX(id) FROM tree_version_saves y WHERE y.version_id = v.id)
    WHERE v.reviewer_id = ? AND v.series = ? ORDER BY v.id`).bind(me.id, series).all()).results;
  return rows.filter(r => r.kind !== 'delete');
}
const pubVersion = (r, rebuilds = []) => ({ id: r.id, name: r.name, created_at: r.created_at, from_version: r.from_version, saved_at: r.saved_at,
  save_id: r.save_id, saved_on: r.tree_id, saves: r.saves, state: JSON.parse(r.state_json), sha256: r.sha256, topology_sha256: r.topology_sha256,
  rebuilds });
async function versionRow(env, me, series, vid) {
  const all = await myVersions(env, me, series);
  return all.find(v => v.id === Number(vid)) || null;
}
async function rebuildsOf(env, versionIds) {
  if (!versionIds.length) return [];
  return (await env.DB.prepare(`SELECT r.id, r.version_id, r.save_id, r.tree_id, r.topology_sha256, r.requested_at, ${STATUS_SQL} AS status,
      (SELECT detail FROM tree_rebuild_events e WHERE e.rebuild_id = r.id ORDER BY e.id DESC LIMIT 1) AS detail,
      (SELECT at FROM tree_rebuild_events e WHERE e.rebuild_id = r.id ORDER BY e.id DESC LIMIT 1) AS status_at,
      x.summary_json, x.sha256 AS result_sha256, x.created_at AS result_at
    FROM tree_rebuilds r LEFT JOIN tree_rebuild_results x ON x.rebuild_id = r.id
    WHERE r.version_id IN (${versionIds.map(() => '?').join(',')}) ORDER BY r.id DESC`).bind(...versionIds).all()).results
    .map(r => ({ id: r.id, version_id: r.version_id, save_id: r.save_id, tree_id: r.tree_id, topology_sha256: r.topology_sha256, requested_at: r.requested_at,
      status: statusOf(r.status), status_at: r.status_at, detail: r.detail ? JSON.parse(r.detail) : null,
      result: r.summary_json ? { sha256: r.result_sha256, created_at: r.result_at, ...JSON.parse(r.summary_json) } : null }));
}

// /api/explorer/trees/<tree>/versions[/...]
export async function request(request, env, me, parts, h) {
  const M = request.method;
  if (!h.versionsReady) return h.err(503, 'the database needs the "my version" update (0012); the owner applies it on the set-up page');
  let t = await resolveTree(env, parts[1]);
  if (!t) return h.err(404, 'no such tree');
  if (t.withdrawn_at) { const nl = await resolveTree(env, seriesOf(t)); if (nl && !nl.withdrawn_at) t = nl; else if (me.role !== 'owner') return h.err(410, 'this tree was withdrawn'); }
  const series = seriesOf(t);
  const sub = parts.slice(3);
  const body = async () => { try { return await request.json(); } catch { return {}; } };

  if (M === 'GET' && sub.length === 0) {
    const vs = await myVersions(env, me, series);
    const rb = await rebuildsOf(env, vs.map(v => v.id));
    return h.json({ series, tree: t.id, contract: VERSION_CONTRACT, can_rebuild: !!(env.WORKER_CLIENT_ID && env.FILES),
      versions: vs.map(v => pubVersion(v, rb.filter(r => r.version_id === v.id))) });
  }
  if (M === 'POST' && sub.length === 0) {
    const b = await body();
    const name = cleanName(b.name);
    if (!NAME.test(name) || name.length > MAX_NAME) return h.err(400, `give the version a name (1-${MAX_NAME} characters, one line)`);
    let state = emptyState(), from = null;
    if (b.from != null) {
      const src = await versionRow(env, me, series, b.from);
      if (!src) return h.err(404, 'no such version of yours to copy');
      state = JSON.parse(src.state_json); from = src.id;
    } else if (b.state != null) state = b.state;
    const errors = validateState(normaliseState(state));
    if (errors.length) return h.err(400, 'the version was not saved', errors);
    if ((await myVersions(env, me, series)).some(v => v.name.toLowerCase() === name.toLowerCase())) return h.err(409, `you already have a version called "${name}"`);
    const v = await env.DB.prepare('INSERT INTO tree_versions (series, reviewer_id, from_version, created_at) VALUES (?,?,?,?) RETURNING id').bind(series, me.id, from, now()).first();
    const s = await saveRow(env, v.id, t, 'save', name, state);
    await env.DB.batch([s.stmt, await h.auditStmt(env, me.email, 'create tree version', String(v.id), { series, name, from })]);
    return h.json({ created: true, version: pubVersion((await versionRow(env, me, series, v.id))) }, 201);
  }
  const vid = Number(sub[0]);
  const v = Number.isInteger(vid) ? await versionRow(env, me, series, vid) : null;
  if (!v) return h.err(404, 'no such version of yours');

  if (M === 'POST' && sub.length === 2 && sub[1] === 'save') {
    const b = await body();
    // Two open pages saving the same version: refuse the older one instead of losing a change.
    if (b.base != null && Number(b.base) !== v.save_id) return h.err(409, 'this version was changed elsewhere (another tab?); reload to see the newest state', { save_id: v.save_id });
    const name = b.name == null ? v.name : cleanName(b.name);
    if (!NAME.test(name)) return h.err(400, `a version name is 1-${MAX_NAME} characters, one line`);
    if (name.toLowerCase() !== v.name.toLowerCase() && (await myVersions(env, me, series)).some(x => x.name.toLowerCase() === name.toLowerCase()))
      return h.err(409, `you already have a version called "${name}"`);
    const state = b.state == null ? JSON.parse(v.state_json) : normaliseState(b.state);
    const errors = validateState(state);
    if (errors.length) return h.err(400, 'the version was not saved', errors);
    const s = await saveRow(env, v.id, t, 'save', name, state);
    if (s.sha256 === v.sha256 && name === v.name) return h.json({ saved: false, unchanged: true, save_id: v.save_id, sha256: v.sha256 });
    const res = await s.stmt.first();
    return h.json({ saved: true, save_id: res.id, sha256: s.sha256, topology_sha256: s.topology_sha256, state: s.state });
  }
  if (M === 'POST' && sub.length === 2 && sub[1] === 'delete') {
    const s = await saveRow(env, v.id, t, 'delete', v.name, JSON.parse(v.state_json));
    await env.DB.batch([s.stmt, await h.auditStmt(env, me.email, 'delete tree version', String(v.id), { series, name: v.name })]);
    return h.json({ deleted: true });
  }
  if (M === 'GET' && sub.length === 2 && sub[1] === 'saves') {
    const rows = (await env.DB.prepare('SELECT id, tree_id, kind, name, state_json, sha256, created_at FROM tree_version_saves WHERE version_id = ? ORDER BY id DESC LIMIT 500').bind(v.id).all()).results;
    return h.json({ version: v.id, saves: rows.map(r => { const s = JSON.parse(r.state_json); return { id: r.id, tree: r.tree_id, kind: r.kind, name: r.name, sha256: r.sha256, at: r.created_at,
      counts: { drop: s.drop.length, rename: Object.keys(s.rename).length, outgroup: s.outgroup.length }, state: s }; }) });
  }
  if (M === 'POST' && sub.length === 2 && sub[1] === 'rebuild') {
    if (!env.WORKER_CLIENT_ID) return h.err(503, 'the analysis computer is not set up on this site, so trees cannot be rebuilt here');
    if (!env.FILES) return h.err(503, 'file storage is not set up (R2 binding FILES)');
    const state = JSON.parse(v.state_json);
    const kept = t.tips - state.drop.length;
    if (kept < MIN_REBUILD_TIPS) return h.err(400, `keep at least ${MIN_REBUILD_TIPS} tips to rebuild`);
    const mine = await rebuildsOf(env, (await myVersions(env, me, series)).map(x => x.id));
    const same = mine.find(r => r.version_id === v.id && r.topology_sha256 === v.topology_sha256 && r.tree_id === t.id && !['failed', 'cancelled'].includes(r.status));
    if (same) return h.err(409, same.status === 'done' ? 'this version has already been rebuilt with these tips and root' : 'a rebuild of this version with these tips and root is already on its way', { rebuild: same.id });
    const active = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM tree_rebuilds r WHERE r.requested_by = ? AND COALESCE(${STATUS_SQL}, 'waiting') NOT IN ('done', 'failed', 'cancelled')`).bind(me.id).first()).n;
    if (active >= ACTIVE_LIMIT) return h.err(429, `you already have ${active} rebuilds waiting or running; wait for one to finish`);
    const job = { contract: REBUILD_JOB, tree: { id: t.id, series, sha256: t.sha256, tree_sha256: t.tree_sha256, genus: t.genus, title: t.title, tips: t.tips },
      version: { id: v.id, name: v.name, save_id: v.save_id, state_sha256: v.sha256, topology_sha256: v.topology_sha256 },
      drop: state.drop, outgroup: state.outgroup, requested_at: now() };
    const text = canonical(job), digest = await sha256(text);
    const r = await env.DB.prepare(`INSERT INTO tree_rebuilds (version_id, save_id, tree_id, contract, job_json, sha256, topology_sha256, requested_by, requested_at)
      VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`).bind(v.id, v.save_id, t.id, REBUILD_JOB, text, digest, v.topology_sha256, me.id, job.requested_at).first();
    await h.audit(env, me.email, 'request tree rebuild', String(r.id), { version: v.id, tree: t.id, kept, sha256: digest });
    return h.json({ requested: true, id: r.id, kept }, 201);
  }
  if (sub.length >= 3 && sub[1] === 'rebuilds') {
    const rid = Number(sub[2]);
    const r = Number.isInteger(rid) && (await rebuildsOf(env, [v.id])).find(x => x.id === rid);
    if (!r) return h.err(404, 'no such rebuild of this version');
    if (M === 'GET' && sub.length === 3) {
      let result = null;
      if (r.status === 'done') {
        const o = env.FILES && await env.FILES.get(`rebuilds/${rid}.json`);
        if (!o) return h.err(410, 'the stored result is missing; tell the owner');
        result = JSON.parse(await new Response(o.body).text());
      }
      const events = (await env.DB.prepare('SELECT status, detail, actor, at FROM tree_rebuild_events WHERE rebuild_id = ? ORDER BY id').bind(rid).all()).results
        .map(e => ({ status: e.status, detail: e.detail ? JSON.parse(e.detail) : null, at: e.at }));
      const job = JSON.parse((await env.DB.prepare('SELECT job_json FROM tree_rebuilds WHERE id = ?').bind(rid).first()).job_json);
      return h.json({ ...r, job, events, result: result ? { sha256: r.result.sha256, ...result } : null });
    }
    if (M === 'POST' && sub.length === 4 && sub[3] === 'cancel') {
      if (ENDED.includes(r.status)) return h.err(409, `this rebuild has already ended (${r.status})`);
      await env.DB.batch([env.DB.prepare('INSERT INTO tree_rebuild_events (rebuild_id, status, detail, actor, at) VALUES (?,?,?,?,?)').bind(rid, 'cancelled', null, me.email, now()),
        await h.auditStmt(env, me.email, 'cancel tree rebuild', String(rid), null)]);
      return h.json({ cancelled: true });
    }
  }
  return h.err(404, 'no such endpoint');
}

// /api/explorer/worker/rebuilds/... and /worker/trees/<id>/file, for the analysis computer.
export async function workerRequest(request, env, parts, h, actor) {
  const M = request.method;
  if (!(await h.migrated(env) || []).some(m => m.id === '0012_tree_versions')) return h.err(503, 'the database needs the "my version" update (0012)');
  const ev = (id, status, detail) => env.DB.prepare('INSERT INTO tree_rebuild_events (rebuild_id, status, detail, actor, at) VALUES (?,?,?,?,?)')
    .bind(id, status, detail == null ? null : JSON.stringify(detail), actor, now());
  if (M === 'POST' && parts[0] === 'rebuilds' && parts[1] === 'claim' && parts.length === 2) {
    const b = await request.json().catch(() => ({}));
    const j = await env.DB.prepare(`SELECT id, job_json, sha256 FROM tree_rebuilds r WHERE NOT EXISTS (SELECT 1 FROM tree_rebuild_events e WHERE e.rebuild_id = r.id)
      ORDER BY id LIMIT 1`).first();
    if (!j) return new Response(null, { status: 204 });
    const res = await env.DB.prepare(`INSERT INTO tree_rebuild_events (rebuild_id, status, detail, actor, at) SELECT ?, 'claimed', ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM tree_rebuild_events WHERE rebuild_id = ?)`).bind(j.id, JSON.stringify({ engine: String(b.engine || '').slice(0, 200) || null }), actor, now(), j.id).run();
    if (!res.meta || res.meta.changes !== 1) return h.err(409, 'another worker took this rebuild; ask again');
    return h.json({ id: j.id, sha256: j.sha256, job: JSON.parse(j.job_json) });
  }
  // The tree file a rebuild names (it carries the alignment).
  if (M === 'GET' && parts[0] === 'trees' && parts.length === 3 && parts[2] === 'file') {
    const t = await env.DB.prepare('SELECT id, sha256 FROM review_trees WHERE id = ?').bind(parts[1]).first();
    if (!t || !env.FILES) return h.err(404, 'no such tree');
    const o = await env.FILES.get('trees/' + t.id);
    if (!o) return h.err(410, 'the stored tree file is missing');
    return new Response(o.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-sha256': t.sha256 } });
  }
  if (M === 'POST' && parts[0] === 'rebuilds' && parts.length === 3 && ['running', 'failed', 'result'].includes(parts[2])) {
    const id = Number(parts[1]);
    const j = Number.isInteger(id) && await env.DB.prepare('SELECT id, job_json FROM tree_rebuilds WHERE id = ?').bind(id).first();
    if (!j) return h.err(404, 'no such rebuild');
    const last = await env.DB.prepare('SELECT status FROM tree_rebuild_events WHERE rebuild_id = ? ORDER BY id DESC LIMIT 1').bind(id).first();
    if (!last) return h.err(409, 'claim the rebuild first');
    if (ENDED.includes(last.status)) return h.err(409, `this rebuild has already ended (${last.status})`);
    const b = await request.json();
    if (parts[2] === 'running') { await ev(id, 'running', b.note ? { note: String(b.note).slice(0, 2000) } : null).run(); return h.json({ ok: true }); }
    if (parts[2] === 'failed') {
      if (!String(b.reason || '').trim()) return h.err(400, 'say why the rebuild failed (reason)');
      await env.DB.batch([ev(id, 'failed', { reason: String(b.reason).slice(0, 4000) }), await h.auditStmt(env, actor, 'tree rebuild failed', String(id), { reason: b.reason })]);
      return h.json({ ok: true });
    }
    if (!env.FILES) return h.err(503, 'file storage is not set up (R2 binding FILES)');
    const job = JSON.parse(j.job_json);
    const errors = validateRebuildResult(b, job);
    if (errors.length) return h.err(400, 'the result was refused', errors);
    const text = canonical(b);
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > MAX_RESULT_BYTES) return h.err(413, `the result is larger than ${MAX_RESULT_BYTES / 1048576} MB`);
    const digest = await sha256(text);
    await env.FILES.put(`rebuilds/${id}.json`, text, { sha256: digest, customMetadata: { tree: job.tree.id, version: String(job.version.id) } });
    const { data_gz_base64, ...aln } = b.alignment;
    const summary = { engine: b.engine, tips: b.tips, model: b.model, log_likelihood: b.log_likelihood ?? null, support: b.support, alignment: aln, warnings: b.warnings || [] };
    await env.DB.batch([
      env.DB.prepare('INSERT INTO tree_rebuild_results (rebuild_id, contract, sha256, bytes, summary_json, worker, created_at) VALUES (?,?,?,?,?,?,?)')
        .bind(id, REBUILD_RESULT, digest, bytes, JSON.stringify(summary), `${b.engine.name} ${b.engine.version}`, now()),
      ev(id, 'done', { sha256: digest }),
      await h.auditStmt(env, actor, 'tree rebuild result', String(id), { sha256: digest })]);
    return h.json({ stored: true, sha256: digest }, 201);
  }
  return h.err(404, 'no such endpoint');
}
