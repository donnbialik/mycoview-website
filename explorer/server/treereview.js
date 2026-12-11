// Reviewer trees (contract mv-tree-review/1). Called from api.js, which has already verified the caller's identity and
// that they are an active reviewer (or the owner).
//
// Rules
//  * A tree file is uploaded by the owner. Its bytes go to R2 (binding FILES); its row in D1 is immutable. A newer build
//    of the same genus is a new tree; the old one can be withdrawn (a new row, never a delete).
//  * The server never parses the tree file (Workers Free allows 10 ms of CPU per request; a 4,000-tip tree is ~2 MB).
//    The set-up page checks the file against the contract before upload and sends a small summary with it; the server
//    checks the summary and the file's SHA-256.
//  * Answers are append-only. A reviewer's current answer about a tip is their newest row for it.
//  * Every answer is a test answer until the owner enables formal reviews for that person (shared with cases).
//  * Independence: other reviewers' answers about a tip stay hidden until you have answered that tip yourself
//    (the owner sees all). How many people answered is always shown.
//  * Answers are pinned to the SHA-256 of the tree file they were given on.
import { TREE_CONTRACT, TREE_CHOICES, MAX_TREE_BYTES, MAX_BATCH, needsName } from '../contract/treereview.js';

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

// Current answer per (tip, reviewer): the newest row.
export function currentAnswers(rows) {
  const cur = new Map();
  for (const r of rows) cur.set(`${r.tip}|${r.reviewer_id}`, r);
  return [...cur.values()];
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

  if (M === 'GET' && parts.length === 2) return h.json({ tree: pubTree(t), choices: TREE_CHOICES, me: { role: me.role, formal_reviews_enabled: !!me.formal_reviews_enabled } });
  if (M === 'GET' && parts.length === 3 && parts[2] === 'file') {
    if (!env.FILES) return h.err(503, 'file storage is not set up (R2 binding FILES)');
    const o = await env.FILES.get('trees/' + t.id);
    if (!o) return h.err(404, 'the tree file is missing from storage');
    return new Response(o.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=3600', 'x-sha256': t.sha256 } });
  }
  if (M === 'GET' && parts.length === 3 && parts[2] === 'answers') {
    const rows = (await env.DB.prepare(`SELECT a.*, r.display_name FROM tree_answers a JOIN reviewers r ON r.id = a.reviewer_id
        WHERE a.tree_id = ? ORDER BY a.id`).bind(t.id).all()).results;
    const cur = currentAnswers(rows);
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
    return h.json({ tree: t.id, mine, tips, history: rows.filter(a => a.reviewer_id === me.id).length });
  }
  if (M === 'POST' && parts.length === 3 && parts[2] === 'answers') return postAnswers(env, me, t, await request.json(), h);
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
  if (M === 'GET' && parts.length === 3 && parts[2] === 'ledger') {
    // Every reviewer's current answer, for the placement engine to read back (contract mv-tree-answers/1).
    const rows = (await env.DB.prepare(`SELECT a.*, r.display_name FROM tree_answers a JOIN reviewers r ON r.id = a.reviewer_id
        WHERE a.tree_id = ? ORDER BY a.id`).bind(t.id).all()).results;
    const cur = currentAnswers(rows);
    const byTip = {};
    for (const a of cur) (byTip[a.tip] ||= []).push(a);
    return h.json({ contract: 'mv-tree-answers/1', tree: t.id, genus: t.genus, tree_file_sha256: t.sha256, exported: now(),
      rule: 'current answer per reviewer per tip; only formal answers count; a tip with different formal answers is disputed',
      tips: Object.fromEntries(Object.entries(byTip).map(([tip, as]) => [tip, { outcome: tipOutcome(as.filter(a => a.mode === 'formal')), answers: as.map(pubAnswer) }])) });
  }
  return h.err(404, 'no such endpoint');
}
