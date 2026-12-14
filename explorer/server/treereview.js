// Reviewer trees (contract mv-tree-review/1). Called from api.js, which has already verified the caller's identity and
// that they are an active reviewer (or the owner).
//
// Rules
//  * A tree file is uploaded by the owner. Its bytes go to R2 (binding FILES); its row in D1 is immutable. A newer build
//    of the same genus is a new tree; the old one can be withdrawn (a new row, never a delete).
//  * The server never parses the tree file (Workers Free allows 10 ms of CPU per request; a 4,000-tip tree is ~2 MB).
//    The set-up page checks the file against the contract before upload and sends a small summary with it; the server
//    checks the summary and the file's SHA-256.
//  * Answers are append-only. A reviewer's current answer about a tip is their newest row for it, unless they took that
//    answer back (a retraction row, migration 0011): then the tip is open again for them. Every answer and retraction
//    stays in the tip's history.
//  * A tree may have an ALIGNMENT FILE beside it (R2 key trees/<id>/alignment, gzip FASTA, uploaded by the owner once;
//    never replaced). The tree file names it with its SHA-256 when the exporter made both; the viewer checks it.
//  * Every answer is a test answer until the owner enables formal reviews for that person (shared with cases).
//  * Independence: other reviewers' answers about a tip stay hidden until you have answered that tip yourself
//    (the owner sees all). How many people answered is always shown.
//  * Answers are pinned to the SHA-256 of the tree file they were given on.
import { TREE_CONTRACT, TREE_CHOICES, MAX_TREE_BYTES, MAX_ALIGNMENT_BYTES, MAX_BATCH, needsName } from '../contract/treereview.js';

const now = () => new Date().toISOString();
const TIP = /^[A-Za-z0-9_.'-]{1,80}$/;
const ID = /^[a-z0-9][a-z0-9-]{2,63}$/;

async function sha256Bytes(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function treeRow(env, id) {
  return env.DB.prepare(`SELECT t.*, w.reason AS withdrawn_reason, w.at AS withdrawn_at FROM review_trees t
      LEFT JOIN review_tree_withdrawals w ON w.tree_id = t.id WHERE t.id = ?`).bind(id).first();
}
const pubTree = t => ({ id: t.id, genus: t.genus, title: t.title, sha256: t.sha256, tree_sha256: t.tree_sha256, bytes: t.bytes, tips: t.tips,
  needs_review: t.needs_review, header: JSON.parse(t.header_json), uploaded_at: t.uploaded_at, withdrawn: t.withdrawn_at ? { reason: t.withdrawn_reason, at: t.withdrawn_at } : null });

// Current answer per (tip, reviewer): the newest row, unless that row was taken back (retracted: a Set of answer ids).
export function currentAnswers(rows, retracted = new Set()) {
  const cur = new Map();
  for (const r of rows) cur.set(`${r.tip}|${r.reviewer_id}`, r);
  return [...cur.values()].filter(r => !retracted.has(r.id));
}
async function retractedIds(env, h, treeId) {
  if (!h.retractReady) return new Set();
  return new Set((await env.DB.prepare('SELECT answer_id FROM tree_answer_retractions WHERE tree_id = ?').bind(treeId).all()).results.map(r => r.answer_id));
}
async function alignmentInfo(env, id) {
  if (!env.FILES || typeof env.FILES.head !== 'function') return null;
  const o = await env.FILES.head('trees/' + id + '/alignment');
  if (!o) return null;
  const m = o.customMetadata || {};
  return { sha256: m.sha256 || null, bytes: o.size, sequences: Number(m.sequences) || null, columns: Number(m.columns) || null,
    filename: m.filename || null, uploaded_at: m.uploaded_at || null };
}
const answerKey = a => a.choice + '|' + (needsName(a.choice) ? String(a.detail || '').trim().toLowerCase() : '');
// Where the formal answers about one tip stand.
export function tipOutcome(formal) {
  if (!formal.length) return { status: 'open', formal: 0 };
  if (new Set(formal.map(answerKey)).size > 1) return { status: 'disputed', formal: formal.length };
  return { status: 'answered', formal: formal.length, choice: formal[0].choice, detail: formal[0].detail || null };
}
const pubAnswer = a => ({ id: a.id, tip: a.tip, reviewer: a.display_name, mode: a.mode, choice: a.choice, detail: a.detail, note: a.note,
  batch: a.batch, tree_sha256: a.tree_sha256, created_at: a.created_at });

export async function reviewerRequest(request, env, me, parts, url, h) {
  const M = request.method;
  if (M === 'GET' && parts.length === 1) {
    const all = me.role === 'owner' && url.searchParams.get('withdrawn') === '1';
    const rows = (await env.DB.prepare(`SELECT t.*, w.reason AS withdrawn_reason, w.at AS withdrawn_at,
        (SELECT COUNT(DISTINCT tip) FROM tree_answers a WHERE a.tree_id = t.id) AS tips_answered
        FROM review_trees t LEFT JOIN review_tree_withdrawals w ON w.tree_id = t.id ${all ? '' : 'WHERE w.tree_id IS NULL'} ORDER BY t.genus, t.uploaded_at DESC`).all()).results;
    return h.json({ storage_ready: !!env.FILES, trees: rows.map(r => ({ ...pubTree(r), tips_answered: r.tips_answered })) });
  }
  const t = parts[1] ? await treeRow(env, parts[1]) : null;
  if (!t) return h.err(404, 'no such tree');
  if (t.withdrawn_at && me.role !== 'owner') return h.err(410, `this tree was withdrawn: ${t.withdrawn_reason}`);

  if (M === 'GET' && parts.length === 2) return h.json({ tree: { ...pubTree(t), alignment: await alignmentInfo(env, t.id) }, choices: TREE_CHOICES,
    can_retract: !!h.retractReady, me: { role: me.role, formal_reviews_enabled: !!me.formal_reviews_enabled } });
  if (M === 'GET' && parts.length === 3 && parts[2] === 'alignment') {
    if (!env.FILES) return h.err(503, 'file storage is not set up (R2 binding FILES)');
    const o = await env.FILES.get('trees/' + t.id + '/alignment');
    if (!o) return h.err(404, 'no alignment has been uploaded for this tree yet; the owner adds it on the set-up page');
    return new Response(o.body, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, max-age=3600',
      'x-sha256': (o.customMetadata && o.customMetadata.sha256) || '' } });
  }
  // Sequences people added to this tree (placement jobs that name it), for the viewer to draw.
  if (M === 'GET' && parts.length === 3 && parts[2] === 'added') return h.jobsForTree(env, me, t.id, h);
  // One tip's history: every answer and retraction (yours; the owner sees everyone's), oldest first.
  if (M === 'GET' && parts.length === 3 && parts[2] === 'history') {
    const tip = String(url.searchParams.get('tip') || '');
    if (!TIP.test(tip)) return h.err(400, 'name a tip');
    const owner = me.role === 'owner';
    const rows = (await env.DB.prepare(`SELECT a.*, r.display_name FROM tree_answers a JOIN reviewers r ON r.id = a.reviewer_id
        WHERE a.tree_id = ? AND a.tip = ? ${owner ? '' : 'AND a.reviewer_id = ?'} ORDER BY a.id`).bind(...(owner ? [t.id, tip] : [t.id, tip, me.id])).all()).results;
    const rets = h.retractReady ? (await env.DB.prepare(`SELECT x.*, r.display_name FROM tree_answer_retractions x JOIN reviewers r ON r.id = x.reviewer_id
        WHERE x.tree_id = ? AND x.tip = ? ${owner ? '' : 'AND x.reviewer_id = ?'} ORDER BY x.id`).bind(...(owner ? [t.id, tip] : [t.id, tip, me.id])).all()).results : [];
    const events = [...rows.map(a => ({ kind: 'answer', at: a.created_at, ...pubAnswer(a) })),
      ...rets.map(x => ({ kind: 'retraction', at: x.created_at, id: x.id, answer_id: x.answer_id, reviewer: x.display_name, note: x.note }))]
      .sort((a, b) => a.at.localeCompare(b.at) || (a.kind === 'answer' ? -1 : 1));
    return h.json({ tree: t.id, tip, events });
  }
  if (M === 'GET' && parts.length === 3 && parts[2] === 'file') {
    if (!env.FILES) return h.err(503, 'file storage is not set up (R2 binding FILES)');
    const o = await env.FILES.get('trees/' + t.id);
    if (!o) return h.err(404, 'the tree file is missing from storage');
    return new Response(o.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=3600', 'x-sha256': t.sha256 } });
  }
  if (M === 'GET' && parts.length === 3 && parts[2] === 'answers') {
    const rows = (await env.DB.prepare(`SELECT a.*, r.display_name FROM tree_answers a JOIN reviewers r ON r.id = a.reviewer_id
        WHERE a.tree_id = ? ORDER BY a.id`).bind(t.id).all()).results;
    const cur = currentAnswers(rows, await retractedIds(env, h, t.id));
    const byTip = {};
    for (const a of cur) (byTip[a.tip] ||= []).push(a);
    const mine = {}, tips = {};
    for (const [tip, as] of Object.entries(byTip)) {
      const my = as.find(a => a.reviewer_id === me.id);
      if (my) mine[tip] = pubAnswer(my);
      const see = me.role === 'owner' || !!my;
      tips[tip] = { people: as.length, outcome: tipOutcome(as.filter(a => a.mode === 'formal')), answers: see ? as.map(pubAnswer) : null };
      if (!see) tips[tip].outcome = { status: tips[tip].outcome.status === 'open' ? 'open' : 'answered by others', formal: tips[tip].outcome.formal };
    }
    // history: how many answers you have given about each tip (more than one means you changed your mind).
    const history = {};
    for (const a of rows) if (a.reviewer_id === me.id) history[a.tip] = (history[a.tip] || 0) + 1;
    return h.json({ tree: t.id, mine, tips, history });
  }
  if (M === 'POST' && parts.length === 3 && parts[2] === 'answers') return postAnswers(env, me, t, await request.json(), h);
  if (M === 'POST' && parts.length === 4 && parts[2] === 'answers' && parts[3] === 'retract') return retract(env, me, t, await request.json(), h);
  return h.err(404, 'no such endpoint');
}

async function postAnswers(env, me, t, b, h) {
  if (me.role === 'observer') return h.err(403, 'observers can read the tree but not answer');
  if (t.withdrawn_at) return h.err(410, 'this tree has been withdrawn; answers are closed');
  const e = [];
  const tips = Array.isArray(b && b.tips) ? [...new Set(b.tips.map(String))] : [];
  if (!tips.length) e.push('choose at least one tip');
  if (tips.length > MAX_BATCH) e.push(`at most ${MAX_BATCH} tips in one answer`);
  if (tips.some(x => !TIP.test(x))) e.push('a tip id is not valid');
  if (!Object.hasOwn(TREE_CHOICES, b.choice)) e.push('choose an answer');
  const detail = String(b.detail || '').trim().slice(0, 200);
  if (needsName(b.choice) && !detail) e.push('give the right name');
  const note = String(b.note || '').trim().slice(0, 4000);
  if (tips.length > 1 && !note) e.push('an answer about several tips at once needs a short note saying why they belong together');
  const mode = b.mode === 'formal' ? 'formal' : 'test';
  if (mode === 'formal' && !me.formal_reviews_enabled) e.push('formal answers are not enabled for your account yet; this one can be saved as a test answer');
  if (b.tree_sha256 !== t.sha256) e.push('the tree changed since you opened it; reload the page');
  if (e.length) return h.err(400, 'the answer was not saved', e);
  const batch = tips.length > 1 ? `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` : null;
  const at = now();
  const st = [];
  // 10 bound values per row; a statement holds at most 9 rows (D1: 100 bound parameters per statement).
  for (let i = 0; i < tips.length; i += 9) {
    const chunk = tips.slice(i, i + 9);
    st.push(env.DB.prepare(`INSERT INTO tree_answers (tree_id, tip, reviewer_id, mode, choice, detail, note, batch, tree_sha256, created_at) VALUES ${chunk.map(() => '(?,?,?,?,?,?,?,?,?,?)').join(',')}`)
      .bind(...chunk.flatMap(tip => [t.id, tip, me.id, mode, b.choice, needsName(b.choice) ? detail : null, note || null, batch, t.sha256, at])));
  }
  st.push(await h.auditStmt(env, me.email, mode === 'formal' ? 'record formal tree answer' : 'record test tree answer', t.id, { tips: tips.length, first: tips[0], choice: b.choice, detail, batch }));
  await env.DB.batch(st);
  return h.json({ saved: tips.length, mode, batch }, 201);
}

// Take back your current answers about some tips (they become open again for you). The answers stay in the history.
async function retract(env, me, t, b, h) {
  if (!h.retractReady) return h.err(503, 'the database needs the "take back an answer" update; the owner applies it on the set-up page');
  if (me.role === 'observer') return h.err(403, 'observers cannot answer');
  if (t.withdrawn_at) return h.err(410, 'this tree has been withdrawn; answers are closed');
  const tips = Array.isArray(b && b.tips) ? [...new Set(b.tips.map(String))] : [];
  if (!tips.length || tips.length > MAX_BATCH || tips.some(x => !TIP.test(x))) return h.err(400, 'name the tips whose answers you take back');
  const rows = (await env.DB.prepare('SELECT id, tip FROM tree_answers WHERE tree_id = ? AND reviewer_id = ? ORDER BY id').bind(t.id, me.id).all()).results;
  const gone = await retractedIds(env, h, t.id);
  const newest = new Map(); for (const r of rows) newest.set(r.tip, r.id);
  const ids = tips.map(tip => [tip, newest.get(tip)]).filter(([, id]) => id && !gone.has(id));
  if (!ids.length) return h.err(400, 'you have no current answer about those tips');
  const note = String(b.note || '').trim().slice(0, 4000) || null;
  const at = now();
  const st = [];
  for (let i = 0; i < ids.length; i += 14) {
    const chunk = ids.slice(i, i + 14);
    st.push(env.DB.prepare(`INSERT INTO tree_answer_retractions (answer_id, tree_id, tip, reviewer_id, note, created_at) VALUES ${chunk.map(() => '(?,?,?,?,?,?)').join(',')}`)
      .bind(...chunk.flatMap(([tip, id]) => [id, t.id, tip, me.id, note, at])));
  }
  st.push(await h.auditStmt(env, me.email, 'take back tree answer', t.id, { tips: ids.length, first: ids[0][0] }));
  await env.DB.batch(st);
  return h.json({ retracted: ids.length });
}

// Owner: upload a tree file (raw bytes; X-Tree-Meta carries the summary the set-up page read from it).
export async function upload(request, env, me, h) {
  if (!env.FILES) return h.err(503, 'file storage is not set up yet: add an R2 bucket binding named FILES to the Pages project (see explorer/PLACEMENT.md)');
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request.headers.get('X-Tree-Meta') || ''), c => c.charCodeAt(0)))); }
  catch { return h.err(400, 'the tree details could not be read'); }
  const e = [];
  if (!meta || meta.contract !== TREE_CONTRACT) e.push(`contract must be "${TREE_CONTRACT}"`);
  if (!ID.test(meta && meta.id || '')) e.push('id must be a short lowercase id');
  if (!/^[A-Z][a-z]+$/.test(meta && meta.genus || '')) e.push('genus must be a genus name');
  if (typeof (meta && meta.title) !== 'string' || !meta.title) e.push('title is required');
  if (!/^[0-9a-f]{64}$/.test(meta && meta.tree_sha256 || '')) e.push('tree_sha256 is required');
  if (!Number.isInteger(meta && meta.tips) || meta.tips < 3) e.push('tips must be a count');
  if (!Number.isInteger(meta && meta.needs_review) || meta.needs_review < 0) e.push('needs_review must be a count');
  if (e.length) return h.err(400, 'the tree was not added', e);
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_TREE_BYTES) return h.err(413, `tree files can be at most ${MAX_TREE_BYTES / 1048576} MB`);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.byteLength) return h.err(400, 'the file is empty');
  if (bytes.byteLength > MAX_TREE_BYTES) return h.err(413, `tree files can be at most ${MAX_TREE_BYTES / 1048576} MB`);
  const digest = await sha256Bytes(bytes);
  if (digest !== meta.sha256) return h.err(400, 'the file changed on the way (its fingerprint does not match); try again');
  if (await env.DB.prepare('SELECT id FROM review_trees WHERE id = ? OR sha256 = ?').bind(meta.id, digest).first()) return h.err(409, `tree ${meta.id} (or this exact file) is already uploaded; tree files are immutable`);
  await env.FILES.put('trees/' + meta.id, bytes, { sha256: digest, customMetadata: { genus: meta.genus, contract: TREE_CONTRACT } });
  const header = { built: meta.built || null, exporter: meta.exporter || null, source: meta.source || null, counts: meta.counts || null };
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO review_trees (id, genus, contract, title, sha256, tree_sha256, bytes, tips, needs_review, header_json, uploaded_by, uploaded_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(meta.id, meta.genus, TREE_CONTRACT, meta.title, digest, meta.tree_sha256, bytes.byteLength, meta.tips, meta.needs_review,
      JSON.stringify(header), me.email, now()),
    await h.auditStmt(env, me.email, 'upload review tree', meta.id, { sha256: digest, tips: meta.tips, needs_review: meta.needs_review })]);
  return h.json({ added: true, id: meta.id, sha256: digest }, 201);
}

export async function ownerRequest(request, env, me, parts, h) {
  const M = request.method;
  const t = parts[1] ? await treeRow(env, parts[1]) : null;
  if (!t) return h.err(404, 'no such tree');
  if (M === 'POST' && parts.length === 3 && parts[2] === 'withdraw') {
    const b = await request.json();
    if (t.withdrawn_at) return h.err(409, 'this tree is already withdrawn');
    if (!String(b.reason || '').trim()) return h.err(400, 'give a reason');
    await env.DB.batch([env.DB.prepare('INSERT INTO review_tree_withdrawals (tree_id, reason, actor, at) VALUES (?,?,?,?)').bind(t.id, String(b.reason).trim().slice(0, 2000), me.email, now()),
      await h.auditStmt(env, me.email, 'withdraw review tree', t.id, { reason: b.reason })]);
    return h.json({ withdrawn: true });
  }
  if (M === 'PUT' && parts.length === 3 && parts[2] === 'alignment') return uploadAlignment(request, env, me, t, h);
  if (M === 'GET' && parts.length === 3 && parts[2] === 'ledger') {
    // Every reviewer's current answer, for the placement engine to read back (contract mv-tree-answers/1).
    const rows = (await env.DB.prepare(`SELECT a.*, r.display_name FROM tree_answers a JOIN reviewers r ON r.id = a.reviewer_id
        WHERE a.tree_id = ? ORDER BY a.id`).bind(t.id).all()).results;
    const cur = currentAnswers(rows, await retractedIds(env, h, t.id));
    const byTip = {};
    for (const a of cur) (byTip[a.tip] ||= []).push(a);
    return h.json({ contract: 'mv-tree-answers/1', tree: t.id, genus: t.genus, tree_file_sha256: t.sha256, exported: now(),
      rule: 'current answer per reviewer per tip (a taken-back answer is no answer); only formal answers count; a tip with different formal answers is disputed',
      tips: Object.fromEntries(Object.entries(byTip).map(([tip, as]) => [tip, { outcome: tipOutcome(as.filter(a => a.mode === 'formal')), answers: as.map(pubAnswer) }])) });
  }
  return h.err(404, 'no such endpoint');
}

// Owner: the tree's alignment (gzip-compressed aligned FASTA, as the exporter writes it). Raw bytes; X-Alignment-Meta
// carries what the set-up page read from it. Stored once; a tree's alignment is never replaced.
async function uploadAlignment(request, env, me, t, h) {
  if (!env.FILES) return h.err(503, 'file storage is not set up yet: add an R2 bucket binding named FILES');
  if (t.withdrawn_at) return h.err(410, 'this tree has been withdrawn');
  let meta;
  try { meta = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(request.headers.get('X-Alignment-Meta') || ''), c => c.charCodeAt(0)))); }
  catch { return h.err(400, 'the alignment details could not be read'); }
  const e = [];
  if (!/^[0-9a-f]{64}$/.test(meta && meta.sha256 || '')) e.push('sha256 is required');
  if (!Number.isInteger(meta && meta.sequences) || meta.sequences < 3) e.push('sequences must be a count');
  if (!Number.isInteger(meta && meta.columns) || meta.columns < 1) e.push('columns must be a count');
  if (e.length) return h.err(400, 'the alignment was not added', e);
  if (Number(request.headers.get('content-length') || 0) > MAX_ALIGNMENT_BYTES) return h.err(413, `alignment files can be at most ${MAX_ALIGNMENT_BYTES / 1048576} MB`);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.byteLength) return h.err(400, 'the file is empty');
  if (bytes.byteLength > MAX_ALIGNMENT_BYTES) return h.err(413, `alignment files can be at most ${MAX_ALIGNMENT_BYTES / 1048576} MB`);
  const digest = await sha256Bytes(bytes);
  if (digest !== meta.sha256) return h.err(400, 'the file changed on the way (its fingerprint does not match); try again');
  if (await env.FILES.head('trees/' + t.id + '/alignment')) return h.err(409, 'this tree already has its alignment; alignments are never replaced');
  const at = now();
  await env.FILES.put('trees/' + t.id + '/alignment', bytes, { sha256: digest, customMetadata: { sha256: digest, sequences: String(meta.sequences),
    columns: String(meta.columns), filename: String(meta.filename || '').slice(0, 200), uploaded_at: at, uploaded_by: me.email } });
  await h.audit(env, me.email, 'upload tree alignment', t.id, { sha256: digest, sequences: meta.sequences, columns: meta.columns, bytes: bytes.byteLength });
  return h.json({ added: true, sha256: digest }, 201);
}
