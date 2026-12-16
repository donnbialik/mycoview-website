// Placement jobs and paper files. Called from api.js.
//
// How a job flows
//  1. A signed-in reviewer (or the owner) pastes sequences on /explorer/placement/. The job is stored in D1, immutable.
//  2. The analysis computer (Donn's Mac Studio for now) asks the website for work every minute or so, through
//     Cloudflare Access with a SERVICE TOKEN (a machine login made in the Cloudflare dashboard). Nothing reaches into
//     the Mac: it only calls out, so no tunnel or open port is needed for jobs. Its token's Client ID must equal
//     env.WORKER_CLIENT_ID; without that variable the worker endpoints refuse everything (fail closed).
//  3. The engine (github.com/donnbialik/mycoview-placement) runs, then posts a result in mv-placement-result/1. The
//     website refuses a result whose verdicts do not show their evidence and provenance, or that does not credit its
//     methods (explorer/contract/placement.js).
//
// Paper files: trees, alignments and specimen tables from published studies. The owner uploads them with their
// citation; the bytes go to R2 (binding FILES), the citation and SHA-256 to D1. Reviewers can list and download them;
// the engine downloads them for the genus of each job. Files are never edited or deleted, only withdrawn with a reason.
import { JOB_CONTRACT, jobGenus, RESULT_CONTRACT, SOURCE_KINDS, MAX_SOURCE_BYTES, parseQueries, validateJobRequest, validateResult,
  validateSourceMeta, inspectSource, parseObservations, validateLabelRequest } from '../contract/placement.js';
import { canonical, sha256 } from '../contract/release.js';

const now = () => new Date().toISOString();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256Bytes = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes));
const ENDED = ['done', 'failed', 'cancelled'];

const STATUS_SQL = `(SELECT status FROM placement_job_events e WHERE e.job_id = j.id ORDER BY e.id DESC LIMIT 1)`;
const statusOf = s => s || 'waiting';

// The current title and iNaturalist observations of a job: the newest row of placement_job_labels (0013 update), else
// the title it was submitted with and no observations. Without the 0013 update only the submitted title exists.
const LABEL = f => `(SELECT l.${f} FROM placement_job_labels l WHERE l.job_id = j.id ORDER BY l.id DESC LIMIT 1)`;
const labelCols = h => h.labelsReady ? `, ${LABEL('id')} AS label_id, ${LABEL('title')} AS label_title, ${LABEL('observations_json')} AS label_obs, ${LABEL('at')} AS label_at` : '';
const labelOf = r => r.label_id != null
  ? { title: r.label_title, observations: JSON.parse(r.label_obs || '[]'), edited: r.label_at !== r.submitted_at }
  : { title: r.title, observations: [], edited: false };

async function activeSources(env, genus) {
  return (await env.DB.prepare(`SELECT id, kind, filename, bytes, sha256, citation, doi, source_url FROM source_files s
    WHERE genus = ? AND NOT EXISTS (SELECT 1 FROM source_file_withdrawals w WHERE w.source_id = s.id) ORDER BY uploaded_at`).bind(genus).all()).results;
}

// ---------------------------------------------------------------- people (reviewers and the owner)
export async function reviewerRequest(request, env, me, parts, url, h) {
  const M = request.method;
  const owner = me.role === 'owner';

  // ---- placement jobs
  if (parts[0] === 'placement' && parts[1] === 'jobs') {
    if (M === 'GET' && parts.length === 2) {
      const all = owner && url.searchParams.get('all') === '1';
      const rows = (await env.DB.prepare(`SELECT j.id, j.genus, j.title, j.queries, j.submitted_by, j.submitted_at, ${STATUS_SQL} AS status${labelCols(h)}
        FROM placement_jobs j ${all ? '' : 'WHERE j.submitted_by = ?'} ORDER BY j.id DESC LIMIT 200`).bind(...(all ? [] : [me.email])).all()).results;
      return h.json({ jobs: rows.map(({ label_id, label_title, label_obs, label_at, ...r }) => ({ ...r, ...labelOf({ ...r, label_id, label_title, label_obs, label_at }),
        status: statusOf(r.status), submitted_by: all ? r.submitted_by : undefined })) });
    }
    if (M === 'POST' && parts.length === 2) {
      if (me.role === 'observer') return h.err(403, 'observers can look but not submit jobs');
      const b = await request.json();
      const errors = validateJobRequest(b);
      if (errors.length) return h.err(400, 'the job was not submitted', errors);
      const job = { contract: JOB_CONTRACT, genus: jobGenus(b.genus), title: b.title ? String(b.title).trim() : null,
        queries: parseQueries(b.sequences_text).queries, options: { count_boundary_substitutions: false, learn_mode: false, ...(b.options || {}) } };
      if (b.review_tree) {
        // Added from the tree viewer: the job goes to that tree's genus, and remembers the tree (and its fingerprint) so
        // the viewer can draw the result on it.
        const t = await env.DB.prepare(`SELECT t.id, t.genus, t.title, t.sha256, t.tree_sha256, w.tree_id AS withdrawn FROM review_trees t
          LEFT JOIN review_tree_withdrawals w ON w.tree_id = t.id WHERE t.id = ?`).bind(String(b.review_tree.id)).first().catch(() => null);
        if (!t) return h.err(400, 'the job was not submitted', ['no such reviewer tree']);
        if (t.withdrawn) return h.err(400, 'the job was not submitted', ['that tree has been withdrawn']);
        job.genus = t.genus;
        job.review_tree = { id: t.id, title: t.title, tree_sha256: t.tree_sha256, file_sha256: t.sha256 };
      }
      const text = canonical(job); const digest = await sha256(text);
      const at = now();
      const observations = parseObservations(b.observations).ids;
      if (observations.length && !h.labelsReady) return h.err(503, 'the database needs the job-titles update before observations can be saved; the owner applies it on the set-up page');
      const res = await env.DB.prepare('INSERT INTO placement_jobs (genus, title, contract, job_json, sha256, queries, submitted_by, submitted_at) VALUES (?,?,?,?,?,?,?,?) RETURNING id')
        .bind(job.genus, job.title, JOB_CONTRACT, text, digest, job.queries.length, me.email, at).first();
      // Observations given with the job are bookkeeping, not part of what is run: they go in the labels list (same time
      // as the submission, so the job does not read as edited).
      if (observations.length) await env.DB.prepare('INSERT INTO placement_job_labels (job_id, title, observations_json, actor, at) VALUES (?,?,?,?,?)')
        .bind(res.id, job.title, JSON.stringify(observations), me.email, at).run();
      await h.audit(env, me.email, 'submit placement job', String(res.id), { sha256: digest, genus: job.genus, queries: job.queries.length, review_tree: job.review_tree ? job.review_tree.id : undefined });
      return h.json({ submitted: true, id: res.id, sha256: digest, queries: job.queries.length }, 201);
    }
    const id = Number(parts[2]);
    if (!Number.isInteger(id)) return h.err(404, 'no such job');
    const j = await env.DB.prepare('SELECT * FROM placement_jobs WHERE id = ?').bind(id).first();
    if (!j || (!owner && j.submitted_by !== me.email)) return h.err(404, 'no such job');
    const events = (await env.DB.prepare('SELECT status, detail, actor, at FROM placement_job_events WHERE job_id = ? ORDER BY id').bind(id).all()).results;
    const status = statusOf(events.length ? events[events.length - 1].status : null);
    if (M === 'GET' && parts.length === 3) {
      const r = await env.DB.prepare('SELECT contract, result_json, sha256, worker, created_at FROM placement_results WHERE job_id = ?').bind(id).first();
      const labels = h.labelsReady ? (await env.DB.prepare('SELECT id, title, observations_json, actor, at FROM placement_job_labels WHERE job_id = ? ORDER BY id').bind(id).all()).results : [];
      const last = labels[labels.length - 1];
      return h.json({ id, status, job: JSON.parse(j.job_json), sha256: j.sha256, submitted_at: j.submitted_at, submitted_by: owner ? j.submitted_by : undefined,
        ...labelOf(last ? { ...j, label_id: last.id, label_title: last.title, label_obs: last.observations_json, label_at: last.at } : j),
        labels_ready: !!h.labelsReady,
        label_history: labels.map(l => ({ title: l.title, observations: JSON.parse(l.observations_json), at: l.at,
          by: l.actor === me.email ? 'you' : (owner ? l.actor : 'the owner') })),
        events: events.map(e => ({ status: e.status, detail: e.detail && JSON.parse(e.detail), at: e.at, by: e.actor === 'analysis computer' ? e.actor : (owner ? e.actor : undefined) })),
        result: r ? { contract: r.contract, sha256: r.sha256, created_at: r.created_at, ...JSON.parse(r.result_json) } : null });
    }
    // Rename a job or set its iNaturalist observations, at any time (before or after it runs). The job and its result
    // do not change; a new row in placement_job_labels does, and the newest row wins. Body: { title, observations }
    // with observations as text (numbers or links, separated by commas or spaces); an empty title clears it.
    if (M === 'POST' && parts.length === 4 && parts[3] === 'label') {
      if (!h.labelsReady) return h.err(503, 'the database needs the job-titles update; the owner applies it on the set-up page');
      const b = await request.json().catch(() => null);
      const errors = validateLabelRequest(b);
      if (errors.length) return h.err(400, 'the title was not saved', errors);
      const title = String(b.title ?? '').trim() || null;
      const observations = parseObservations(b.observations).ids;
      const cur = await env.DB.prepare('SELECT title, observations_json FROM placement_job_labels WHERE job_id = ? ORDER BY id DESC LIMIT 1').bind(id).first();
      const before = cur ? { title: cur.title, observations: JSON.parse(cur.observations_json) } : { title: j.title, observations: [] };
      if (before.title === title && JSON.stringify(before.observations) === JSON.stringify(observations)) return h.json({ saved: false, unchanged: true, title, observations });
      await env.DB.batch([
        env.DB.prepare('INSERT INTO placement_job_labels (job_id, title, observations_json, actor, at) VALUES (?,?,?,?,?)').bind(id, title, JSON.stringify(observations), me.email, now()),
        await h.auditStmt(env, me.email, 'edit placement job title', String(id), { title, observations, before })]);
      return h.json({ saved: true, title, observations });
    }
    if (M === 'POST' && parts.length === 4 && parts[3] === 'cancel') {
      if (ENDED.includes(status)) return h.err(409, `this job has already ended (${status})`);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO placement_job_events (job_id, status, detail, actor, at) VALUES (?,?,?,?,?)').bind(id, 'cancelled', null, me.email, now()),
        await h.auditStmt(env, me.email, 'cancel placement job', String(id), null)]);
      return h.json({ cancelled: true });
    }
    return h.err(404, 'no such endpoint');
  }

  // ---- paper files
  if (parts[0] === 'sources') {
    if (M === 'GET' && parts.length === 1) {
      const rows = (await env.DB.prepare(`SELECT s.id, s.genus, s.kind, s.filename, s.bytes, s.sha256, s.citation, s.doi, s.source_url, s.notes, s.summary_json,
        s.uploaded_at, w.reason AS withdrawn_reason, w.at AS withdrawn_at FROM source_files s LEFT JOIN source_file_withdrawals w ON w.source_id = s.id
        ORDER BY s.genus, s.uploaded_at DESC`).all()).results;
      return h.json({ storage_ready: !!env.FILES, kinds: SOURCE_KINDS, files: rows.map(({ summary_json, ...r }) => ({ ...r, summary: JSON.parse(summary_json) })) });
    }
    if (M === 'GET' && parts.length === 3 && parts[2] === 'file') {
      const s = await env.DB.prepare('SELECT id, filename, sha256 FROM source_files WHERE id = ?').bind(parts[1]).first();
      if (!s) return h.err(404, 'no such file');
      if (!env.FILES) return h.err(503, 'file storage is not set up (R2 binding "FILES")');
      const obj = await env.FILES.get('sources/' + s.id);
      if (!obj) return h.err(410, 'the stored file is missing; tell the owner');
      await h.audit(env, me.email, 'download paper file', s.id, { sha256: s.sha256 });
      return new Response(obj.body, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow',
        'x-content-type-options': 'nosniff', 'content-disposition': `attachment; filename="${s.filename.replace(/[^\w.\-]+/g, '_')}"`, 'x-sha256': s.sha256 } });
    }
    if (!owner) return h.err(403, 'only the owner can add or withdraw paper files');
    if (M === 'PUT' && parts.length === 1) return upload(request, env, me, h);
    if (M === 'POST' && parts.length === 3 && parts[2] === 'withdraw') {
      const b = await request.json();
      if (!String(b.reason || '').trim()) return h.err(400, 'say why the file is withdrawn');
      const s = await env.DB.prepare('SELECT id FROM source_files WHERE id = ?').bind(parts[1]).first();
      if (!s) return h.err(404, 'no such file');
      if (await env.DB.prepare('SELECT source_id FROM source_file_withdrawals WHERE source_id = ?').bind(s.id).first()) return h.err(409, 'already withdrawn');
      await env.DB.batch([
        env.DB.prepare('INSERT INTO source_file_withdrawals (source_id, reason, actor, at) VALUES (?,?,?,?)').bind(s.id, String(b.reason).trim().slice(0, 2000), me.email, now()),
        await h.auditStmt(env, me.email, 'withdraw paper file', s.id, { reason: b.reason })]);
      return h.json({ withdrawn: true });
    }
  }
  return h.err(404, 'no such endpoint');
}

// Jobs that added sequences to one reviewer tree: the caller's own (the owner sees everyone's), newest first, with
// what the viewer needs to draw them. Results are returned whole (they are small) so the panel can show the evidence.
// treeIds: the tree's revisions (sequences added on any revision of a series are drawn on all of them: the graft finds
// the branch by its tips, not by the file).
export async function jobsForTree(env, me, treeIds, h) {
  const owner = me.role === 'owner';
  const ids = Array.isArray(treeIds) ? treeIds : [treeIds];
  const rows = (await env.DB.prepare(`SELECT j.id, j.title, j.job_json, j.submitted_by, j.submitted_at, ${STATUS_SQL} AS status${labelCols(h)},
      r.result_json, r.sha256 AS result_sha256, r.created_at AS result_at
      FROM placement_jobs j LEFT JOIN placement_results r ON r.job_id = j.id
      WHERE json_extract(j.job_json, '$.review_tree.id') IN (${ids.map(() => '?').join(',')}) ${owner ? '' : 'AND j.submitted_by = ?'} ORDER BY j.id DESC LIMIT 100`)
    .bind(...ids, ...(owner ? [] : [me.email])).all()).results;
  return h.json({ jobs: rows.map(r => {
    const job = JSON.parse(r.job_json);
    const lab = labelOf(r);
    return { id: r.id, title: lab.title, observations: lab.observations, status: statusOf(r.status), submitted_at: r.submitted_at, submitted_by: owner ? r.submitted_by : undefined,
      mine: r.submitted_by === me.email, labels: job.queries.map(q => q.label), review_tree: job.review_tree,
      result: r.result_json ? { sha256: r.result_sha256, created_at: r.result_at, ...JSON.parse(r.result_json) } : null };
  }) });
}

async function upload(request, env, me, h) {
  if (!env.FILES) return h.err(503, 'file storage is not set up yet: add an R2 bucket binding named FILES to the Pages project (see explorer/PLACEMENT.md)');
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request.headers.get('X-Source-Meta') || ''), c => c.charCodeAt(0)))); }
  catch { return h.err(400, 'the file details could not be read'); }
  const errors = validateSourceMeta(meta);
  if (errors.length) return h.err(400, 'the file was not added', errors);
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_SOURCE_BYTES) return h.err(413, `files can be at most ${MAX_SOURCE_BYTES / 1048576} MB`);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.byteLength) return h.err(400, 'the file is empty');
  if (bytes.byteLength > MAX_SOURCE_BYTES) return h.err(413, `files can be at most ${MAX_SOURCE_BYTES / 1048576} MB`);
  const digest = await sha256Bytes(bytes);
  if (digest !== meta.sha256) return h.err(400, 'the file changed on the way (its fingerprint does not match); try again');
  const dupe = await env.DB.prepare('SELECT id, citation FROM source_files WHERE sha256 = ?').bind(digest).first();
  if (dupe) return h.err(409, 'this exact file is already in the library', { id: dupe.id, citation: dupe.citation });
  const { summary, warnings } = inspectSource(meta.kind, bytes, meta.filename);
  const id = `${meta.genus.toLowerCase()}-${digest.slice(0, 12)}`;
  await env.FILES.put('sources/' + id, bytes, { sha256: digest, customMetadata: { genus: meta.genus, kind: meta.kind, filename: meta.filename } });
  const clean = v => (v == null || String(v).trim() === '' ? null : String(v).trim());
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO source_files (id, genus, kind, filename, bytes, sha256, citation, doi, source_url, notes, summary_json, uploaded_by, uploaded_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, meta.genus, meta.kind, meta.filename, bytes.byteLength, digest, meta.citation.trim(), clean(meta.doi),
      clean(meta.source_url), clean(meta.notes), JSON.stringify({ ...summary, warnings }), me.email, now()),
    await h.auditStmt(env, me.email, 'add paper file', id, { sha256: digest, kind: meta.kind, genus: meta.genus, citation: meta.citation })]);
  return h.json({ added: true, id, sha256: digest, summary, warnings }, 201);
}

// ---------------------------------------------------------------- the analysis computer
export async function workerRequest(request, env, parts, h) {
  const M = request.method;
  if (!env.WORKER_CLIENT_ID) return h.err(503, 'the analysis computer is not set up (WORKER_CLIENT_ID)');
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return h.err(401, 'sign-in required (Cloudflare Access service token)');
  let payload;
  try { payload = await h.verifyAccessPayload(token, env); } catch (e) { return h.err(401, 'sign-in could not be verified', String(e.message || e)); }
  if (payload.email || payload.common_name !== env.WORKER_CLIENT_ID) return h.err(403, 'only the analysis computer can use these endpoints');
  if (M !== 'GET' && !(request.headers.get('content-type') || '').startsWith('application/json')) return h.err(415, 'requests must be JSON');
  const applied = await h.migrated(env);
  if (!applied || !applied.some(m => m.id === '0007_placement_jobs')) return h.err(503, 'the database needs the placement update');
  const actor = 'analysis computer';
  const ev = (id, status, detail) => env.DB.prepare('INSERT INTO placement_job_events (job_id, status, detail, actor, at) VALUES (?,?,?,?,?)')
    .bind(id, status, detail == null ? null : JSON.stringify(detail), actor, now());
  try {
    // Rebuilds of personal tree versions (treeversions.js) and the tree files they name.
    if (parts[0] === 'rebuilds' || parts[0] === 'trees') return await h.rebuilds(request, env, parts, h, actor);
    // Take the oldest waiting job, or answer 204 when there is none.
    if (M === 'POST' && parts[0] === 'jobs' && parts[1] === 'claim' && parts.length === 2) {
      const b = await request.json().catch(() => ({}));
      const j = await env.DB.prepare(`SELECT id, job_json, sha256 FROM placement_jobs j WHERE NOT EXISTS (SELECT 1 FROM placement_job_events e WHERE e.job_id = j.id)
        ORDER BY id LIMIT 1`).first();
      if (!j) return new Response(null, { status: 204 });
      const r = await env.DB.prepare(`INSERT INTO placement_job_events (job_id, status, detail, actor, at) SELECT ?, 'claimed', ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM placement_job_events WHERE job_id = ?)`).bind(j.id, JSON.stringify({ engine: String(b.engine || '').slice(0, 200) || null }), actor, now(), j.id).run();
      if (!r.meta || r.meta.changes !== 1) return h.err(409, 'another worker took this job; ask again');
      const job = JSON.parse(j.job_json);
      return h.json({ id: j.id, sha256: j.sha256, job, sources: await activeSources(env, job.genus) });
    }
    if (M === 'GET' && parts[0] === 'sources' && parts.length === 3 && parts[2] === 'file') {
      const s = await env.DB.prepare('SELECT id, sha256 FROM source_files WHERE id = ?').bind(parts[1]).first();
      if (!s || !env.FILES) return h.err(404, 'no such file');
      const obj = await env.FILES.get('sources/' + s.id);
      if (!obj) return h.err(410, 'the stored file is missing');
      return new Response(obj.body, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-sha256': s.sha256 } });
    }
    if (M === 'POST' && parts[0] === 'jobs' && parts.length === 3 && ['running', 'failed', 'result'].includes(parts[2])) {
      const id = Number(parts[1]);
      const j = Number.isInteger(id) && await env.DB.prepare('SELECT id, job_json FROM placement_jobs WHERE id = ?').bind(id).first();
      if (!j) return h.err(404, 'no such job');
      const last = await env.DB.prepare('SELECT status FROM placement_job_events WHERE job_id = ? ORDER BY id DESC LIMIT 1').bind(id).first();
      if (!last) return h.err(409, 'claim the job first');
      if (ENDED.includes(last.status)) return h.err(409, `this job has already ended (${last.status})`);
      const b = await request.json();
      if (parts[2] === 'running') { await ev(id, 'running', b.note ? { note: String(b.note).slice(0, 2000) } : null).run(); return h.json({ ok: true }); }
      if (parts[2] === 'failed') {
        if (!String(b.reason || '').trim()) return h.err(400, 'say why the job failed (reason)');
        await env.DB.batch([ev(id, 'failed', { reason: String(b.reason).slice(0, 4000) }), await h.auditStmt(env, actor, 'placement job failed', String(id), { reason: b.reason })]);
        return h.json({ ok: true });
      }
      const errors = validateResult(b, JSON.parse(j.job_json));
      if (errors.length) return h.err(400, 'the result was refused', errors);
      const text = canonical(b); const digest = await sha256(text);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO placement_results (job_id, contract, result_json, sha256, worker, created_at) VALUES (?,?,?,?,?,?)')
          .bind(id, RESULT_CONTRACT, text, digest, `${b.engine.name} ${b.engine.version}`, now()),
        ev(id, 'done', { sha256: digest }),
        await h.auditStmt(env, actor, 'placement result', String(id), { sha256: digest })]);
      return h.json({ stored: true, sha256: digest }, 201);
    }
    return h.err(404, 'no such endpoint');
  } catch (e) {
    return h.err(500, 'the server could not complete this request', String(e.message || e));
  }
}
