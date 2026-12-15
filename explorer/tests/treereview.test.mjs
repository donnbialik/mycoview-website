// Reviewer trees (mv-tree-review/1), in-process (node:sqlite stands in for D1, a Map for R2). Run: npm run explorer:test
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { onRequest } from '../server/api.js';
import { D1 } from './d1shim.mjs';
import { makeKeys, AUD } from './keys.mjs';
import { validateTreeBundle, TREE_CONTRACT } from '../contract/treereview.js';
import { tipOutcome, aliasesFrom } from '../server/treereview.js';
import { graftPlacements, parseNewick, writeNewick, validateTreePosition } from '../contract/treeposition.js';
import { validateResult } from '../contract/placement.js';
import zlib from 'node:zlib';

const OWNER = 'owner@example.org', R1 = 'r1@example.org', R2 = 'r2@example.org', OBS = 'obs@example.org';
class FakeR2 {
  constructor() { this.m = new Map(); this.meta = new Map(); }
  async put(k, v, o = {}) { this.m.set(k, new Uint8Array(v)); this.meta.set(k, o.customMetadata || {}); }
  async get(k) { const v = this.m.get(k); return v ? { body: v, customMetadata: this.meta.get(k) } : null; }
  async head(k) { const v = this.m.get(k); return v ? { size: v.byteLength, customMetadata: this.meta.get(k) } : null; }
}
const keys = await makeKeys();
const env = { DB: new D1(), FILES: new FakeR2(), ACCESS_AUD: AUD, ALLOW_TEST_KEYS: '1', ACCESS_TEST_JWKS: keys.jwks, OWNER_EMAIL: OWNER };
const ORIGIN = 'https://explorer.test';
async function req(method, path, { token, body, raw, headers: extra = {}, contentType = 'application/json' } = {}) {
  const headers = { ...extra };
  if (token) headers['Cf-Access-Jwt-Assertion'] = token;
  if (method !== 'GET') { headers.Origin = ORIGIN; headers['content-type'] = contentType; }
  const r = await onRequest({ request: new Request(`${ORIGIN}/api/explorer/${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), env });
  const text = await r.text(); let b = null; try { b = JSON.parse(text); } catch {}
  return { status: r.status, body: b, text };
}
const as = (email, method, path, body) => req(method, path, { token: keys.sign(email), body });

// A synthetic tree (invented accessions): 5 tips, 2 needing review.
const bundle = {
  contract: TREE_CONTRACT, id: 'testgenus-2026-12-01', genus: 'Testgenus', title: 'Testgenus reference tree (5 tips)', status: 'computationally generated',
  tree_sha256: 'a'.repeat(64), built: '2026-12-01T00:00:00Z', exporter: 'test', counts: { tips: 5, needs_review: 2 },
  tip_fields: ['id', 'name', 'provenance', 'role', 'specimen', 'source', 'copies'],
  tips: [['XX000001.1', 'Testgenus alpha', 'type', 'ingroup', 'H1', 'genbank', 0], ['XX000002.1', 'Testgenus alpha', 'unknown', 'ingroup', '', 'genbank', 0],
    ['XX000003.1', 'Testgenus beta', 'published', 'ingroup', '', 'genbank', 0], ['XX000004.1', 'Testgenus alpha', 'unknown', 'ingroup', '', 'genbank', 0],
    ['OUT0001', 'Othergenus gamma', 'type', 'outgroup', '', 'genbank', 0]],
  review: {
    'XX000002.1': { why_flagged: 'no publication', concern: 'agrees with the type next to it', assessment: 'agrees', links: [['GenBank record', 'https://www.ncbi.nlm.nih.gov/nuccore/XX000002.1']] },
    'XX000004.1': { why_flagged: 'no publication', concern: 'sits with beta', assessment: 'conflicts', links: [] },
  },
  newick: '(OUT0001:0.2,((XX000001.1:0.01,XX000002.1:0.01)99/100:0.05,(XX000003.1:0.01,XX000004.1:0.01)90/95:0.05)100/100:0.1);',
};
const text = JSON.stringify(bundle);
const bytes = new TextEncoder().encode(text);
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const meta = { contract: TREE_CONTRACT, id: bundle.id, genus: bundle.genus, title: bundle.title, sha256: sha, tree_sha256: bundle.tree_sha256, tips: 5, needs_review: 2, built: bundle.built };
const put = (email, m = meta, raw = bytes) => req('PUT', 'trees', { token: keys.sign(email), raw, contentType: 'application/octet-stream',
  headers: { 'X-Tree-Meta': Buffer.from(JSON.stringify(m)).toString('base64') } });

test('contract: the synthetic tree passes; broken ones are refused with reasons', () => {
  assert.deepEqual(validateTreeBundle(bundle), []);
  assert.ok(validateTreeBundle({ ...bundle, newick: bundle.newick.replace('OUT0001', 'ZZ1') }).some(e => e.includes('not in the tree')));
  assert.ok(validateTreeBundle({ ...bundle, review: { NOPE: { why_flagged: 'x', concern: 'y' } } }).some(e => e.includes('not a tip')));
  assert.ok(validateTreeBundle({ ...bundle, review: { 'XX000002.1': { why_flagged: 'x', concern: 'y', links: [['bad', 'http://x']] } } }).some(e => e.includes('https')));
  assert.ok(validateTreeBundle({ ...bundle, newick: '(a,(b,c);' }).some(e => e.includes('balance')));
  assert.deepEqual(validateTreeBundle({ ...bundle, review: { 'XX000002.1': { why_flagged: 'x', concern: 'y', tree_agrees: true } } }), []);
  assert.ok(validateTreeBundle({ ...bundle, review: { 'XX000002.1': { why_flagged: 'x', concern: 'y', tree_agrees: 'yes' } } }).some(e => e.includes('tree_agrees')));
});

test('contract: optional paper links, sections and clock', () => {
  const clock = { rate_per_site_per_myr: 0.0031, rate_low: 0.00142, rate_high: 0.00584, source: 'Ryberg & Matheny 2012', url: 'https://doi.org/10.1098/rspb.2011.2428', caveat: 'rough' };
  assert.deepEqual(validateTreeBundle({ ...bundle, papers: { 'XX000002.1': { cite: 'A paper', url: 'https://doi.org/10.1/x' } }, sections: [{ name: 'sect. A', indicators: ['G a'] }], clock }), []);
  assert.ok(validateTreeBundle({ ...bundle, papers: { NOPE: { url: 'https://x' } } }).some(e => e.includes('not a tip')));
  assert.ok(validateTreeBundle({ ...bundle, papers: { 'XX000002.1': { url: 'javascript:alert(1)' } } }).some(e => e.includes('https')));
  assert.ok(validateTreeBundle({ ...bundle, sections: [{ name: 'x' }] }).some(e => e.includes('sections')));
  assert.ok(validateTreeBundle({ ...bundle, clock: { ...clock, rate_low: 0.01 } }).some(e => e.includes('clock')));
  const methods = { steps: [{ title: 'Align', program: 'MAFFT', version: '7.526', text: 'L-INS-i', cite: [{ ref: 'Katoh & Standley 2013', doi: '10.1093/molbev/mst010' }] }],
    commands: ['mafft --localpair x.fasta'], script: 'https://github.com/x/y', files: 'https://github.com/x' };
  assert.deepEqual(validateTreeBundle({ ...bundle, methods }), []);
  assert.ok(validateTreeBundle({ ...bundle, methods: { steps: [] } }).some(e => e.includes('methods')));
  assert.ok(validateTreeBundle({ ...bundle, methods: { ...methods, script: 'javascript:alert(1)' } }).some(e => e.includes('methods.script')));
  assert.ok(validateTreeBundle({ ...bundle, methods: { steps: [{ ...methods.steps[0], cite: [{ ref: 'x', doi: 'nope' }] }] } }).some(e => e.includes('methods')));
  assert.deepEqual(validateTreeBundle({ ...bundle, tip_records: { 'XX000002.1': [['ITS', 'XX000002.1', 'https://www.ncbi.nlm.nih.gov/nuccore/XX000002.1']] } }), []);
  assert.ok(validateTreeBundle({ ...bundle, tip_records: { 'XX000002.1': [['ITS', 'x', 'javascript:alert(1)']] } }).some(e => e.includes('tip_records')));
  assert.ok(validateTreeBundle({ ...bundle, tip_records: { NOPE: [] } }).some(e => e.includes('not a tip')));
});

test('outcome: open, answered, disputed (a rename counts with its name)', () => {
  assert.equal(tipOutcome([]).status, 'open');
  assert.equal(tipOutcome([{ choice: 'use' }, { choice: 'use' }]).status, 'answered');
  assert.equal(tipOutcome([{ choice: 'use' }, { choice: 'exclude' }]).status, 'disputed');
  assert.equal(tipOutcome([{ choice: 'rename', detail: 'T. beta' }, { choice: 'rename', detail: 't. beta ' }]).status, 'answered');
  assert.equal(tipOutcome([{ choice: 'rename', detail: 'T. beta' }, { choice: 'rename', detail: 'T. gamma' }]).status, 'disputed');
});

test('set-up: before the tree update the endpoints say so; then reviewers are added', async () => {
  assert.equal((await as(OWNER, 'POST', 'admin/migrate', {})).status, 200);
  for (const [email, role] of [[R1, 'reviewer'], [R2, 'reviewer'], [OBS, 'observer']])
    assert.equal((await as(OWNER, 'POST', 'reviewers', { email, display_name: email.split('@')[0], role })).status, 201);
});

test('upload: owner only, fingerprint checked, immutable', async () => {
  assert.equal((await put(R1)).status, 403);
  assert.equal((await put(OWNER, { ...meta, sha256: 'b'.repeat(64) })).status, 400);
  assert.equal((await put(OWNER, { ...meta, id: 'Bad Id' })).status, 400);
  const r = await put(OWNER);
  assert.equal(r.status, 201, r.text);
  assert.equal((await put(OWNER)).status, 409);
  assert.ok(env.FILES.m.has('trees/' + bundle.id));
  const json = await req('PUT', 'trees', { token: keys.sign(OWNER), body: {} });
  assert.equal(json.status, 415, 'a tree upload must be raw bytes');
});

test('reading: every reviewer lists and opens the tree; the file comes back byte for byte', async () => {
  const l = await as(R1, 'GET', 'trees');
  assert.equal(l.status, 200);
  assert.equal(l.body.trees[0].id, bundle.id);
  assert.equal(l.body.trees[0].needs_review, 2);
  const f = await as(OBS, 'GET', `trees/${bundle.id}/file`);
  assert.equal(f.status, 200);
  assert.equal(f.text, text);
  assert.equal((await as(R1, 'GET', 'trees/nope')).status, 404);
});

test('answers: test until formal is enabled; rename needs a name; batches need a note; observers cannot answer', async () => {
  const base = { tree_sha256: sha };
  assert.equal((await as(OBS, 'POST', `trees/${bundle.id}/answers`, { ...base, tips: ['XX000002.1'], choice: 'use' })).status, 403);
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers`, { ...base, tips: ['XX000002.1'], choice: 'rename' })).status, 400);
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers`, { ...base, tips: ['XX000002.1', 'XX000004.1'], choice: 'use' })).status, 400);
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers`, { ...base, tips: ['XX000002.1'], choice: 'use', mode: 'formal' })).status, 400);
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers`, { tree_sha256: 'c'.repeat(64), tips: ['XX000002.1'], choice: 'use' })).status, 400);
  const ok = await as(R1, 'POST', `trees/${bundle.id}/answers`, { ...base, tips: ['XX000002.1'], choice: 'use', note: 'matches the holotype' });
  assert.equal(ok.status, 201, ok.text);
  assert.equal(ok.body.mode, 'test');
  const batch = await as(R1, 'POST', `trees/${bundle.id}/answers`, { ...base, tips: ['XX000002.1', 'XX000004.1'], choice: 'exclude', note: 'both from a contaminated run' });
  assert.equal(batch.status, 201);
  assert.ok(batch.body.batch);
});

test('independence: others see that someone answered, not what, until they answer; newest answer counts', async () => {
  const before = await as(R2, 'GET', `trees/${bundle.id}/answers`);
  assert.equal(before.body.tips['XX000002.1'].people, 1);
  assert.equal(before.body.tips['XX000002.1'].answers, null);
  const mine = await as(R1, 'GET', `trees/${bundle.id}/answers`);
  assert.equal(mine.body.mine['XX000002.1'].choice, 'exclude', 'the newer batch answer replaced the single one');
  assert.equal((await as(R2, 'POST', `trees/${bundle.id}/answers`, { tree_sha256: sha, tips: ['XX000002.1'], choice: 'rename', detail: 'Testgenus beta' })).status, 201);
  const after = await as(R2, 'GET', `trees/${bundle.id}/answers`);
  assert.equal(after.body.tips['XX000002.1'].answers.length, 2);
  const owner = await as(OWNER, 'GET', `trees/${bundle.id}/answers`);
  assert.equal(owner.body.tips['XX000004.1'].answers.length, 1);
});

test('changing your mind: the history keeps every answer; taking an answer back opens the tip again', async () => {
  const h = await as(R1, 'GET', `trees/${bundle.id}/history?tip=XX000002.1`);
  assert.equal(h.status, 200, h.text);
  assert.deepEqual(h.body.events.map(e => e.choice), ['use', 'exclude'], 'both of R1\'s answers, oldest first');
  assert.ok(h.body.events.every(e => e.reviewer === 'r1'), 'a reviewer sees only their own history');
  assert.equal((await as(OWNER, 'GET', `trees/${bundle.id}/history?tip=XX000002.1`)).body.events.length, 3, 'the owner sees everyone\'s');
  const counts = await as(R1, 'GET', `trees/${bundle.id}/answers`);
  assert.equal(counts.body.history['XX000002.1'], 2);
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers/retract`, { tips: ['XX000003.1'] })).status, 400, 'nothing to take back');
  assert.equal((await as(OBS, 'POST', `trees/${bundle.id}/answers/retract`, { tips: ['XX000002.1'] })).status, 403);
  const r = await as(R1, 'POST', `trees/${bundle.id}/answers/retract`, { tips: ['XX000002.1'], note: 'need to check the voucher' });
  assert.equal(r.status, 200, r.text);
  const after = await as(R1, 'GET', `trees/${bundle.id}/answers`);
  assert.equal(after.body.mine['XX000002.1'], undefined, 'the tip is open again for R1');
  assert.equal(after.body.tips['XX000002.1'].people, 1, 'only R2\'s answer is current');
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers/retract`, { tips: ['XX000002.1'] })).status, 400, 'already taken back');
  const h2 = await as(R1, 'GET', `trees/${bundle.id}/history?tip=XX000002.1`);
  assert.deepEqual(h2.body.events.map(e => e.kind), ['answer', 'answer', 'retraction']);
  assert.throws(() => env.DB.db.prepare('DELETE FROM tree_answer_retractions').run(), /append-only/);
  // answering again after taking it back works and counts
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers`, { tree_sha256: sha, tips: ['XX000002.1'], choice: 'unsure' })).status, 201);
  assert.equal((await as(R1, 'GET', `trees/${bundle.id}/answers`)).body.mine['XX000002.1'].choice, 'unsure');
});

const fasta = bundle.tips.map(t => `>${t[0]}\nACGT-ACGTA\n`).join('');
const gz = zlib.gzipSync(Buffer.from(fasta));
const gzSha = crypto.createHash('sha256').update(gz).digest('hex');
const putAln = (email, m) => req('PUT', `trees/${bundle.id}/alignment`, { token: keys.sign(email), raw: gz, contentType: 'application/octet-stream',
  headers: { 'X-Alignment-Meta': Buffer.from(JSON.stringify(m)).toString('base64') } });

test('alignment: the owner adds it once beside the tree; every reviewer can download it', async () => {
  assert.equal((await as(R1, 'GET', `trees/${bundle.id}/alignment`)).status, 404);
  assert.equal((await as(R1, 'GET', `trees/${bundle.id}`)).body.tree.alignment, null);
  const m = { sha256: gzSha, sequences: 5, columns: 10, filename: 'testgenus.alignment.fasta.gz' };
  assert.equal((await putAln(R1, m)).status, 403);
  assert.equal((await putAln(OWNER, { ...m, sha256: 'd'.repeat(64) })).status, 400);
  const ok = await putAln(OWNER, m);
  assert.equal(ok.status, 201, ok.text);
  assert.equal((await putAln(OWNER, m)).status, 409, 'never replaced');
  const info = (await as(R1, 'GET', `trees/${bundle.id}`)).body.tree.alignment;
  assert.equal(info.sha256, gzSha); assert.equal(info.sequences, 5);
  const r = await onRequest({ request: new Request(`${ORIGIN}/api/explorer/trees/${bundle.id}/alignment`, { headers: { 'Cf-Access-Jwt-Assertion': keys.sign(OBS) } }), env });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-sha256'), gzSha);
  assert.equal(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString(), fasta);
});

const position = { side_tips: ['XX000003.1', 'XX000004.1'], edge_length: 0.04, side_distance: 0.01, pendant_length: 0.003, lwr: 0.92,
  tree_sha256: 'a'.repeat(64), alignment_sha256: 'e'.repeat(64), aligned_sequence: 'ACGT-ACGTT' };
test('tree position: checked in the result; drawn on the right branch whichever side it is named from', () => {
  assert.deepEqual(validateTreePosition(position), []);
  assert.ok(validateTreePosition({ ...position, side_distance: 0.5 }).some(e => e.includes('longer than the branch')));
  assert.ok(validateTreePosition({ ...position, lwr: 2 }).some(e => e.includes('lwr')));
  assert.ok(validateTreePosition({ ...position, side_tips: ['bad tip!'] }).some(e => e.includes('side_tips')));
  const g = graftPlacements(bundle.newick, [{ id: 'Q_one', position }]);
  assert.deepEqual(g.drawn, ['Q_one']);
  // The branch above (XX3,XX4) has length 0.05 here; the sequence joins it 1/4 of the way up from the XX3/XX4 end.
  assert.match(g.newick, /\(\(XX000003\.1:0\.01,XX000004\.1:0\.01\)90\/95:0\.0125,Q_one:0\.003\):0\.0375/);
  // Named from the other side (the complement), the same spot comes out.
  const other = { ...position, side_tips: ['OUT0001', 'XX000001.1', 'XX000002.1'], side_distance: 0.03 };
  assert.equal(graftPlacements(bundle.newick, [{ id: 'Q_one', position: other }]).newick, g.newick);
  // A reference left out for the query (absent) is ignored when matching; tips added earlier too.
  const two = graftPlacements(bundle.newick, [{ id: 'Q_one', position }, { id: 'Q_two', position: { ...position, side_tips: ['XX000001.1'], absent_tips: ['XX000002.1'], side_distance: 0 } }]);
  assert.deepEqual(two.drawn, ['Q_one', 'Q_two']);
  const miss = graftPlacements(bundle.newick, [{ id: 'Q_x', position: { ...position, side_tips: ['XX000001.1', 'XX000003.1'] } }]);
  assert.equal(miss.drawn.length, 0); assert.match(miss.missed[0].why, /not in this tree/);
  assert.equal(writeNewick(parseNewick(bundle.newick)), bundle.newick, 'the tree round-trips unchanged');
});

test('adding sequences: a job names the tree, takes its genus, and comes back for the viewer to draw', async () => {
  const seq = 'ACGT'.repeat(40);
  const bad = await as(R1, 'POST', 'placement/jobs', { genus: '', sequences_text: `>Q_one\n${seq}`, review_tree: { id: 'no-such-tree' } });
  assert.equal(bad.status, 400);
  const j = await as(R1, 'POST', 'placement/jobs', { genus: '', sequences_text: `>Q_one\n${seq}`, review_tree: { id: bundle.id } });
  assert.equal(j.status, 201, j.text);
  const job = (await as(R1, 'GET', `placement/jobs/${j.body.id}`)).body.job;
  assert.equal(job.genus, 'Testgenus');
  assert.equal(job.review_tree.tree_sha256, bundle.tree_sha256);
  const list = await as(R1, 'GET', `trees/${bundle.id}/added`);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.body.jobs.length, 1); assert.equal(list.body.jobs[0].status, 'waiting'); assert.deepEqual(list.body.jobs[0].labels, ['Q_one']);
  assert.equal((await as(R2, 'GET', `trees/${bundle.id}/added`)).body.jobs.length, 0, 'other reviewers do not see your jobs');
  assert.equal((await as(OWNER, 'GET', `trees/${bundle.id}/added`)).body.jobs.length, 1, 'the owner sees every job');
  // a result with a tree position passes the result contract; a broken one is refused
  const result = { contract: 'mv-placement-result/1', engine: { name: 'e', version: '1' }, reference_set: { genus: 'Testgenus', version: 'v' },
    methods: [{ name: 'EPA-ng', version: '0.3.8', citation: 'Barbera et al. 2019' }],
    queries: [{ label: 'Q_one', verdict: 'unresolved', verdict_reason: 'test', evidence: [{ method: 'm', result: 'r' }], nearest: [], tree_position: position }] };
  assert.deepEqual(validateResult(result, job), []);
  assert.ok(validateResult({ ...result, queries: [{ ...result.queries[0], tree_position: { ...position, lwr: -1 } }] }, job).length);
});

test('formal answers decide; the ledger lists current answers; withdrawal stops answers', async () => {
  const id = (await as(OWNER, 'GET', 'reviewers')).body.reviewers.find(r => r.email === R1).id;
  assert.equal((await as(OWNER, 'POST', `reviewers/${id}/formal`, { enabled: true })).status, 200);
  assert.equal((await as(R1, 'POST', `trees/${bundle.id}/answers`, { tree_sha256: sha, tips: ['XX000004.1'], choice: 'rename', detail: 'Testgenus beta', mode: 'formal' })).status, 201);
  assert.equal((await as(R1, 'GET', `trees/${bundle.id}/ledger`)).status, 403);
  const l = await as(OWNER, 'GET', `trees/${bundle.id}/ledger`);
  assert.equal(l.status, 200);
  assert.equal(l.body.contract, 'mv-tree-answers/1');
  assert.equal(l.body.tips['XX000004.1'].outcome.status, 'answered');
  assert.equal(l.body.tips['XX000004.1'].outcome.detail, 'Testgenus beta');
  assert.equal(l.body.tips['XX000002.1'].outcome.status, 'open', 'test answers never count');
  assert.equal((await as(OWNER, 'POST', `trees/${bundle.id}/withdraw`, { reason: 'rebuilt' })).status, 200);
  assert.equal((await as(R1, 'GET', `trees/${bundle.id}`)).status, 410);
  assert.equal((await as(R1, 'GET', 'trees')).body.trees.length, 0);
  assert.equal((await as(OWNER, 'POST', `trees/${bundle.id}/answers`, { tree_sha256: sha, tips: ['XX000004.1'], choice: 'use' })).status, 410, 'answers are closed on a withdrawn tree');
});

test('six-locus tree: a branch finds its gene and site concordance whichever side it is drawn from', async () => {
  const { concordanceOf } = await import('../../src/scripts/explorer/treetools.js');
  const leaf = name => ({ data: { name } });
  const ab = { data: { name: '90/99' }, children: [leaf('A'), leaf('B')] };
  const cde = { data: { name: '80/95' }, children: [leaf('C'), leaf('D'), leaf('E')] };
  const tips = { A: {}, B: {}, C: {}, D: {}, E: {} };
  const bundle = { loci: ['ITS', 'LSU'], concordance: { branches: { 'A|B': { gCF: 50, sCF: 41.2 } } } };
  assert.deepEqual(concordanceOf(ab, tips, bundle), { gCF: 50, sCF: 41.2 });
  assert.deepEqual(concordanceOf(cde, tips, bundle), { gCF: 50, sCF: 41.2 });   // same branch, larger side
  assert.equal(concordanceOf(ab, tips, {}), null);                                  // ITS trees carry none
});

// ---------------------------------------------------------------- series, revisions, carried answers, the publisher
import { seriesOfId } from '../contract/treereview.js';
import { movedTips } from '../contract/treeposition.js';
const PUBLISHER = 'publisher-client-id.access';
const pubToken = (cn = PUBLISHER) => keys.sign(undefined, { common_name: cn });
const pubReq = (method, path, { token = pubToken(), raw, headers = {}, e = env, contentType = 'application/octet-stream' } = {}) =>
  onRequest({ request: new Request(`${ORIGIN}/api/explorer/publish/${path}`, { method, raw, body: raw,
    headers: { ...(token ? { 'Cf-Access-Jwt-Assertion': token } : {}), ...(method !== 'GET' ? { 'content-type': contentType } : {}), ...headers } }), env: e })
    .then(async r => { const t = await r.text(); let b = null; try { b = JSON.parse(t); } catch {} return { status: r.status, body: b, text: t }; });
function revision(id, newick, content) {
  const b = { ...bundle, id, series: 'otherg', newick, content_sha256: content };
  const t = JSON.stringify(b), by = new TextEncoder().encode(t);
  const s = crypto.createHash('sha256').update(by).digest('hex');
  return { b, by, sha: s, meta: { ...meta, id, sha256: s, series: 'otherg', content_sha256: content } };
}
const r1 = revision('otherg-2026-12-01-11111111', bundle.newick, '1'.repeat(64));
// Revision 2: XX000004.1 now sits with alpha instead of beta.
const r2 = revision('otherg-2026-12-02-22222222', '(OUT0001:0.2,((XX000001.1:0.01,XX000002.1:0.01,XX000004.1:0.01)99/100:0.05,XX000003.1:0.06)100/100:0.1);', '2'.repeat(64));
const publish = (rev, token) => pubReq('PUT', 'trees', { token, raw: rev.by, headers: { 'X-Tree-Meta': Buffer.from(JSON.stringify(rev.meta)).toString('base64') } });

test('series: names come from the upload, or from the id for older trees', () => {
  assert.equal(seriesOfId('pluteus-2026-12-08-r5'), 'pluteus');
  assert.equal(seriesOfId('pluteus-2026-12-08-1e70ec4f'), 'pluteus');
  assert.equal(seriesOfId('camarophyllopsis-va01-2026-12-14'), 'camarophyllopsis-va01');
  assert.equal(seriesOfId('panaeolus-multilocus-2026-12-14'), 'panaeolus-multilocus');
});

test('publisher: refused without PUBLISHER_CLIENT_ID, for people and for other tokens', async () => {
  assert.equal((await pubReq('GET', 'trees/otherg')).status, 503);
  env.PUBLISHER_CLIENT_ID = PUBLISHER;
  assert.equal((await pubReq('GET', 'trees/otherg', { token: keys.sign(OWNER) })).status, 403, 'a person, even the owner');
  assert.equal((await pubReq('GET', 'trees/otherg', { token: pubToken('someone-else.access') })).status, 403);
  assert.equal((await pubReq('GET', 'trees/otherg', { token: null })).status, 401);
  assert.equal((await pubReq('GET', 'trees/otherg')).status, 404, 'no such series yet');
  assert.equal((await pubReq('GET', `trees/${bundle.id}/answers`)).status, 404, 'it cannot read answers');
  assert.equal((await pubReq('GET', `trees/${bundle.id}/file`)).status, 404, 'or files');
  const noSeries = { ...r1.meta }; delete noSeries.content_sha256;
  assert.equal((await pubReq('PUT', 'trees', { raw: r1.by, headers: { 'X-Tree-Meta': Buffer.from(JSON.stringify(noSeries)).toString('base64') } })).status, 400);
  assert.equal((await pubReq('PUT', 'trees', { raw: r1.by, contentType: 'application/json', headers: { 'X-Tree-Meta': Buffer.from(JSON.stringify(r1.meta)).toString('base64') } })).status, 415);
  const bad = await pubReq('PUT', 'trees', { raw: r1.by, headers: { 'X-Tree-Meta': Buffer.from(JSON.stringify({ ...r1.meta, id: 'pluteus-2026-12-01-11111111' })).toString('base64') } });
  assert.equal(bad.status, 400, 'the id must start with the series name');
});

test('publisher: adds revisions, refuses unchanged content, says which is newest', async () => {
  const a = await publish(r1);
  assert.equal(a.status, 201, a.text);
  assert.equal(a.body.link, '/explorer/tree/?id=otherg');
  // a reviewer answers on revision 1
  assert.equal((await as(R2, 'POST', `trees/${r1.b.id}/answers`, { tree_sha256: r1.sha, tips: ['XX000004.1'], choice: 'rename', detail: 'Testgenus beta' })).status, 201);
  assert.equal((await as(R2, 'POST', `trees/${r1.b.id}/answers`, { tree_sha256: r1.sha, tips: ['XX000002.1'], choice: 'use' })).status, 201);
  const n = await pubReq('GET', 'trees/otherg');
  assert.equal(n.body.newest.id, r1.b.id);
  assert.equal(n.body.newest.content_sha256, r1.meta.content_sha256);
  const same = revision('otherg-2026-12-01-11111112', bundle.newick, '1'.repeat(64));
  assert.equal((await publish(same)).status, 409, 'same content as the newest: nothing to add');
  assert.equal((await publish(r2)).status, 201);
  assert.equal((await pubReq('GET', 'trees/otherg')).body.newest.id, r2.b.id);
  const audit = (await as(OWNER, 'GET', 'audit')).body;
  if (audit && audit.events) assert.ok(audit.events.some(e => e.action === 'publish review tree revision' && e.actor === 'publisher (GitHub)'));
});

test('permanent link: ?id=<series> opens the newest revision; answers carry forward and keep their revision', async () => {
  const t = await as(R2, 'GET', 'trees/otherg');
  assert.equal(t.status, 200, t.text);
  assert.equal(t.body.tree.id, r2.b.id);
  assert.equal(t.body.tree.series, 'otherg');
  assert.equal(t.body.tree.newest, r2.b.id);
  assert.deepEqual(t.body.tree.revisions.map(r => r.id), [r1.b.id, r2.b.id]);
  const old = await as(R2, 'GET', `trees/${r1.b.id}`);
  assert.equal(old.body.tree.id, r1.b.id, 'an exact id still opens that revision');
  assert.equal(old.body.tree.newest, r2.b.id);
  const f = await as(R2, 'GET', 'trees/otherg/file');
  assert.equal(f.status, 200); assert.equal(JSON.parse(f.text).id, r2.b.id);
  const ans = await as(R2, 'GET', `trees/${r2.b.id}/answers`);
  assert.equal(ans.body.mine['XX000004.1'].choice, 'rename', 'carried from revision 1');
  assert.equal(ans.body.mine['XX000004.1'].tree, r1.b.id, 'and still says where it was given');
  assert.deepEqual(ans.body.revisions, [r1.b.id, r2.b.id]);
  // answers on the older revision do not see later ones
  assert.equal((await as(R2, 'POST', `trees/${r2.b.id}/answers`, { tree_sha256: r2.sha, tips: ['XX000002.1'], choice: 'exclude' })).status, 201);
  assert.equal((await as(R2, 'GET', `trees/${r1.b.id}/answers`)).body.mine['XX000002.1'].choice, 'use');
  assert.equal((await as(R2, 'GET', `trees/${r2.b.id}/answers`)).body.mine['XX000002.1'].choice, 'exclude');
  // the history spans revisions; taking back a carried answer works on the new revision
  const h = await as(R2, 'GET', `trees/${r2.b.id}/history?tip=XX000002.1`);
  assert.deepEqual(h.body.events.map(e => e.tree), [r1.b.id, r2.b.id]);
  assert.equal((await as(R2, 'POST', `trees/${r2.b.id}/answers/retract`, { tips: ['XX000004.1'] })).status, 200);
  assert.equal((await as(R2, 'GET', `trees/${r2.b.id}/answers`)).body.mine['XX000004.1'], undefined);
  // the ledger spans revisions too
  const l = await as(OWNER, 'GET', `trees/${r2.b.id}/ledger`);
  assert.deepEqual(l.body.revisions, [r1.b.id, r2.b.id]);
  assert.equal(l.body.series, 'otherg');
  // the list marks the newest revision of each series
  const list = (await as(R2, 'GET', 'trees')).body.trees.filter(x => x.series === 'otherg');
  assert.deepEqual(list.map(x => [x.id, x.newest, x.revisions]), [[r2.b.id, true, 2], [r1.b.id, false, 2]]);
  // withdrawing the newest sends the permanent link back to the one before
  assert.equal((await as(OWNER, 'POST', `trees/${r2.b.id}/withdraw`, { reason: 'test' })).status, 200);
  assert.equal((await as(R2, 'GET', 'trees/otherg')).body.tree.id, r1.b.id);
  // and an old link straight to the withdrawn revision opens the live one instead of 'withdrawn'
  const gone = await as(R2, 'GET', `trees/${r2.b.id}`);
  assert.equal(gone.status, 200, gone.text);
  assert.equal(gone.body.tree.id, r1.b.id);
  assert.equal(gone.body.tree.requested, r2.b.id);
  assert.equal((await as(OWNER, 'GET', `trees/${r2.b.id}`)).body.tree.id, r2.b.id, 'the owner still sees the withdrawn one');
});

test('relabelled specimen: an answer given under one of its records follows it to its new label', async () => {
  // multi-locus series "speci": revision 1 labels a specimen XX000004.1 (its ITS); revision 2 labels it YY000009.1 (a
  // better ITS), and lists XX000004.1 among the specimen's records
  const mk = (id, b, content) => {
    const t = JSON.stringify(b), by = new TextEncoder().encode(t), s = crypto.createHash('sha256').update(by).digest('hex');
    return { b, by, sha: s, meta: { ...meta, id, sha256: s, series: 'speci', content_sha256: content, ...(b.tip_records ? { tip_records: true } : {}) } };
  };
  const s1 = mk('speci-2026-12-01-aaaaaaaa', { ...bundle, id: 'speci-2026-12-01-aaaaaaaa', series: 'speci' }, 'a'.repeat(64));
  const tips2 = bundle.tips.map(t => t[0] === 'XX000004.1' ? ['YY000009.1', ...t.slice(1)] : t);
  const s2 = mk('speci-2026-12-02-bbbbbbbb', { ...bundle, id: 'speci-2026-12-02-bbbbbbbb', series: 'speci', tips: tips2, review: {},
    newick: bundle.newick.replace('XX000004.1', 'YY000009.1'),
    tip_records: { 'YY000009.1': [['ITS', 'YY000009.1', 'https://www.ncbi.nlm.nih.gov/nuccore/YY000009.1'], ['LSU', 'XX000004.1', 'https://www.ncbi.nlm.nih.gov/nuccore/XX000004.1']],
      'XX000001.1': [['ITS', 'XX000001.1', 'https://www.ncbi.nlm.nih.gov/nuccore/XX000001.1'], ['LSU', 'XX000002.1', 'https://x.test/XX000002.1']] } }, 'b'.repeat(64));
  assert.deepEqual(validateTreeBundle(s2.b), []);
  assert.equal((await publish(s1)).status, 201);
  assert.equal((await as(R2, 'POST', `trees/${s1.b.id}/answers`, { tree_sha256: s1.sha, tips: ['XX000004.1'], choice: 'rename', detail: 'Testgenus beta' })).status, 201);
  assert.equal((await as(R2, 'POST', `trees/${s1.b.id}/answers`, { tree_sha256: s1.sha, tips: ['XX000002.1'], choice: 'use' })).status, 201);
  const up = await publish(s2);
  assert.equal(up.status, 201, up.text);
  const ans = (await as(R2, 'GET', 'trees/speci/answers')).body;
  assert.equal(ans.mine['YY000009.1'].choice, 'rename', 'found under the specimen\'s new label');
  assert.equal(ans.mine['YY000009.1'].tip_was, 'XX000004.1');
  assert.equal(ans.mine['XX000004.1'], undefined);
  assert.equal(ans.mine['XX000002.1'].choice, 'use', 'a record that is itself a tip stays that tip');
  const hist = (await as(R2, 'GET', 'trees/speci/history?tip=YY000009.1')).body;
  assert.deepEqual(hist.events.map(e => [e.kind, e.tip_was]), [['answer', 'XX000004.1']]);
  assert.equal((await as(OWNER, 'GET', `trees/${s2.b.id}/ledger`)).body.tips['YY000009.1'].answers[0].detail, 'Testgenus beta');
  assert.equal((await as(R2, 'POST', `trees/${s2.b.id}/answers/retract`, { tips: ['YY000009.1'] })).status, 200, 'taken back under the new label');
  assert.equal((await as(R2, 'GET', 'trees/speci/answers')).body.mine['YY000009.1'], undefined);
  assert.equal((await as(R2, 'GET', 'trees')).body.trees.find(x => x.id === s2.b.id).header.aliases, undefined, 'the list stays small');
  assert.deepEqual(aliasesFrom(s2.b), { 'XX000004.1': 'YY000009.1' });
});

test('moved: a tip whose neighbours changed between revisions (not when tips were only added, or the tree rerooted)', () => {
  // XX000004.1 left beta for alpha: it moved, beta lost its neighbour, and alpha's two tips gained one.
  assert.deepEqual([...movedTips(r1.b.newick, r2.b.newick, ['XX000001.1', 'XX000002.1', 'XX000003.1', 'XX000004.1'])].sort(),
    ['XX000001.1', 'XX000002.1', 'XX000003.1', 'XX000004.1']);
  const t = '((A:1,B:1):1,(C:1,(D:1,E:1):1):1,F:1);';
  assert.equal(movedTips(t, '(F:1,((B:1,A:1):1,((E:1,D:1):1,C:1):1):1);', 'ABCDEF'.split('')).size, 0);
  assert.equal(movedTips(t, '(((A:1,N:1):1,B:1):1,(C:1,(D:1,E:1):1):1,F:1);', 'ABCDEF'.split('')).size, 0);
});

test('publication package: table, tree files, alignments with partitions, methods, checksums, a valid zip', async () => {
  const { buildPackage, zip, newickToNexus, crc32 } = await import('../../src/scripts/explorer/treeexport.js');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const b = { ...bundle, loci: ['ITS', 'LSU'], alignment_lengths: { ITS: 4, LSU: 3 }, outgroups: ['genbank:OUT0001'],
    tip_records: { 'XX000001.1': [['ITS', 'XX000001.1', 'https://x.test/1'], ['LSU', 'ZZ000001.1', 'https://x.test/2']] },
    papers: { 'XX000003.1': { cite: 'A paper (2020)', url: 'https://doi.org/10.1/x' } },
    methods: { steps: [{ title: 'Align', program: 'MAFFT', version: '7.526', text: 'L-INS-i.', cite: [{ ref: 'Katoh & Standley 2013, MBE', doi: '10.1093/molbev/mst010' }] }], commands: ['mafft --localpair x.fasta'] },
    credits: ['Viewer drawing: Dikarya tree viewer by Alan Rockefeller (MIT)'] };
  const rows = new Map(b.tips.map(t => [t[0], t[0] === 'XX000002.1' ? 'ACGT---' : 'ACGTACG']));
  const outcomes = { 'XX000004.1': { outcome: { status: 'answered', choice: 'exclude' } }, 'XX000002.1': { outcome: { status: 'answered', choice: 'rename', detail: 'Testgenus beta' } } };
  const pkg = await buildPackage({ bundle: b, meta: { series: 'testgenus' }, tipOutcomes: outcomes, alignmentRows: rows, svg: '<svg/>' });
  const byName = Object.fromEntries(pkg.files.map(f => [f.name.split('/').slice(1).join('/'), f.data]));
  for (const f of ['README.md', 'table_sequences.csv', 'tree.nwk', 'tree.nex', 'alignment_combined.fasta', 'alignment_combined.nex', 'alignment_combined.phy',
    'partitions.nex', 'partitions.txt', 'loci/ITS.fasta', 'loci/LSU.fasta', 'methods.md', 'figure.svg', 'credits.md', 'checksums.sha256', 'outgroup.txt']) assert.ok(byName[f] !== undefined, f);
  assert.match(byName['partitions.txt'], /DNA, ITS = 1-4\nDNA, LSU = 5-7/);
  assert.ok(!byName['loci/LSU.fasta'].includes('XX000002.1'), 'a specimen without the locus is left out of that locus');
  assert.match(byName['table_sequences.csv'], /XX000001\.1,Testgenus alpha,type specimen,yes,H1,ingroup,XX000001\.1,ZZ000001\.1/);
  assert.match(byName['table_sequences.csv'], /XX000002\.1.*name corrected,Testgenus beta/);
  assert.match(byName['README.md'], /marked 1 "don't use"/);
  assert.match(byName['README.md'], /re-run the analysis/);
  assert.ok(pkg.name.endsWith('-publication-DRAFT.zip'), 'a draft until the tree is rebuilt from the answers');
  assert.match(byName['README.md'], /^# DRAFT: /);
  assert.match(byName['README.md'], /All 2 flagged tips have an answer/);
  const fin = await buildPackage({ bundle: { ...b, review_applied: { rebuilt: true, note: 'answers of 2026-12-20' } }, tipOutcomes: outcomes });
  assert.ok(fin.name.endsWith('-publication.zip'));
  assert.match(fin.files[0].data, /\*\*Final\*\*/);
  assert.match(byName['methods.md'], /Katoh & Standley 2013, MBE\. https:\/\/doi\.org\/10\.1093\/molbev\/mst010/);
  assert.match(newickToNexus(b.newick, ['A'], 't'), /\)'99\/100':0\.05/);
  assert.equal(byName['checksums.sha256'].trim().split('\n').length, pkg.files.length - 1);
  const z = await zip(pkg.files);
  assert.equal(new DataView(z.buffer).getUint32(z.length - 22, true), 0x06054b50);
  globalThis.__lastZip = z;
});
