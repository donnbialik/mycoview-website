// Personal tree versions ("My version") and rebuilds, in-process (node:sqlite stands in for D1, a Map for R2).
// Run: npm run explorer:test
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { onRequest } from '../server/api.js';
import { D1 } from './d1shim.mjs';
import { makeKeys, AUD } from './keys.mjs';
import { TREE_CONTRACT } from '../contract/treereview.js';
import { parseNewick } from '../contract/treeposition.js';
import { normaliseState, validateState, pruneNewick, rerootNewick, versionNewick, validateRebuildResult, REBUILD_RESULT, REBUILD_JOB } from '../contract/treeversion.js';
import { buildPackage } from '../../src/scripts/explorer/treeexport.js';
import { versionBundle } from '../../src/scripts/explorer/myversion.js';

const OWNER = 'owner@example.org', R1 = 'r1@example.org', R2 = 'r2@example.org', OBS = 'obs@example.org';
const WORKER = 'worker-client-id.access';
class FakeR2 {
  constructor() { this.m = new Map(); this.meta = new Map(); }
  async put(k, v, o = {}) { this.m.set(k, typeof v === 'string' ? new TextEncoder().encode(v) : new Uint8Array(v)); this.meta.set(k, o.customMetadata || {}); }
  async get(k) { const v = this.m.get(k); return v ? { body: v, customMetadata: this.meta.get(k) } : null; }
  async head(k) { const v = this.m.get(k); return v ? { size: v.byteLength, customMetadata: this.meta.get(k) } : null; }
}
const keys = await makeKeys();
const env = { DB: new D1(), FILES: new FakeR2(), ACCESS_AUD: AUD, ALLOW_TEST_KEYS: '1', ACCESS_TEST_JWKS: keys.jwks, OWNER_EMAIL: OWNER, WORKER_CLIENT_ID: WORKER };
const ORIGIN = 'https://explorer.test';
async function req(method, path, { token, body, raw, headers: extra = {}, origin = ORIGIN, contentType = 'application/json', e = env } = {}) {
  const headers = { ...extra };
  if (token) headers['Cf-Access-Jwt-Assertion'] = token;
  if (method !== 'GET') { if (origin) headers.Origin = origin; headers['content-type'] = contentType; }
  const r = await onRequest({ request: new Request(`${ORIGIN}/api/explorer/${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), env: e });
  const text = await r.text(); let b = null; try { b = JSON.parse(text); } catch {}
  return { status: r.status, body: b, text };
}
const as = (email, method, path, body) => req(method, path, { token: keys.sign(email), body });
const wk = (method, path, body) => req(method, 'worker/' + path, { token: keys.sign(undefined, { common_name: WORKER }), body, origin: null });

const TIPS = ['XX000001.1', 'XX000002.1', 'XX000003.1', 'XX000004.1', 'OUT0001'];
const bundle = {
  contract: TREE_CONTRACT, id: 'vgenus-2026-12-01', series: 'vgenus', genus: 'Vgenus', title: 'Vgenus reference tree (5 tips)', status: 'computationally generated',
  tree_sha256: 'a'.repeat(64), built: '2026-12-01T00:00:00Z', exporter: 'test', counts: { tips: 5, needs_review: 1 }, model: 'TIM2+G4', outgroups: ['genbank:OUT0001'],
  tip_fields: ['id', 'name', 'provenance', 'role', 'specimen', 'source', 'copies'],
  tips: [['XX000001.1', 'Vgenus alpha', 'type', 'ingroup', 'H1', 'genbank', 0], ['XX000002.1', 'Vgenus alpha', 'unknown', 'ingroup', '', 'genbank', 0],
    ['XX000003.1', 'Vgenus beta', 'published', 'ingroup', '', 'genbank', 0], ['XX000004.1', 'Vgenus alpha', 'unknown', 'ingroup', '', 'genbank', 0],
    ['OUT0001', 'Othergenus gamma', 'type', 'outgroup', '', 'genbank', 0]],
  review: { 'XX000004.1': { why_flagged: 'no publication', concern: 'sits with beta', assessment: 'conflicts', links: [] } },
  newick: '(OUT0001:0.2,((XX000001.1:0.01,XX000002.1:0.01)99/100:0.05,(XX000003.1:0.01,XX000004.1:0.01)90/95:0.05)100/100:0.1);',
};
const bytes = new TextEncoder().encode(JSON.stringify(bundle));
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const meta = { contract: TREE_CONTRACT, id: bundle.id, genus: bundle.genus, title: bundle.title, sha256: sha, tree_sha256: bundle.tree_sha256, tips: 5, needs_review: 1, built: bundle.built };
const put = () => req('PUT', 'trees', { token: keys.sign(OWNER), raw: bytes, contentType: 'application/octet-stream', headers: { 'X-Tree-Meta': Buffer.from(JSON.stringify(meta)).toString('base64') } });
const leaves = n => n.children ? n.children.flatMap(leaves) : [n.name];

test('contract: states are normalised and checked; tips must be on the tree', () => {
  const n = normaliseState({ drop: ['b', 'a', 'a'], rename: { x: '  New  name ', y: '' }, outgroup: ['c'] });
  assert.deepEqual(n, { drop: ['a', 'b'], rename: { x: 'New name' }, outgroup: ['c'], note: '' });
  assert.deepEqual(validateState(normaliseState({ drop: ['XX000002.1'] }), TIPS), []);
  assert.ok(validateState(normaliseState({ drop: ['NOPE1'] }), TIPS).some(e => e.includes('not on this tree')));
  assert.ok(validateState(normaliseState({ drop: ['OUT0001'], outgroup: ['OUT0001'] })).some(e => e.includes('outgroup')));
  assert.ok(validateState(normaliseState({ rename: { 'XX000001.1': 'bad (label)' } })).some(e => e.includes('label')));
  assert.ok(validateState(normaliseState({ drop: TIPS.slice(0, 3) }), TIPS).some(e => e.includes('at least 3')));
});

test('pruning keeps branch lengths additive and support on the surviving split', () => {
  const p = pruneNewick(bundle.newick, ['OUT0001', 'XX000001.1', 'XX000003.1', 'XX000004.1']);
  assert.equal(p, '(OUT0001:0.2,(XX000001.1:0.06,(XX000003.1:0.01,XX000004.1:0.01)90/95:0.05)100/100:0.1);');
});

test('rerooting: on a clade, on one tip, and on tips that are not one group', () => {
  const a = rerootNewick(bundle.newick, ['XX000003.1', 'XX000004.1']);
  assert.ok(a.exact);
  const r = parseNewick(a.newick);
  assert.deepEqual(leaves(r.children[0]).sort(), ['XX000003.1', 'XX000004.1']);
  assert.match(a.newick, /\)90\/95:0\.025/, 'the split keeps its support when the root moves onto its branch');
  assert.match(a.newick, /\(XX000001\.1:0\.01,XX000002\.1:0\.01\)99\/100:0\.05/, 'untouched clades keep theirs');
  const b = rerootNewick(bundle.newick, ['XX000001.1', 'XX000003.1']);
  assert.equal(b.exact, false);
  assert.deepEqual(b.extra.sort(), ['XX000002.1', 'XX000004.1']);
  const sum = nw => { let s = 0; const w = n => { s += Number(n.len) || 0; (n.children || []).forEach(w); }; w(parseNewick(nw)); return s; };
  assert.ok(Math.abs(sum(a.newick) - sum(bundle.newick)) < 1e-9, 'rerooting keeps the total tree length');
  const v = versionNewick(bundle.newick, TIPS, { drop: ['XX000002.1'], outgroup: ['XX000001.1'] });
  assert.deepEqual(leaves(parseNewick(v.newick).children[0]), ['XX000001.1']);
});

test('access: each person sees only their own versions', async () => {
  assert.equal((await as(OWNER, 'POST', 'admin/migrate', {})).status, 200);
  for (const [email, role] of [[R1, 'reviewer'], [R2, 'reviewer'], [OBS, 'observer']])
    assert.equal((await as(OWNER, 'POST', 'reviewers', { email, display_name: email.split('@')[0], role })).status, 201);
  assert.equal((await put()).status, 201);
  assert.equal((await as(R1, 'GET', 'trees/vgenus/versions')).body.versions.length, 0);
  assert.equal((await as(R1, 'POST', 'trees/vgenus/versions', { name: '' })).status, 400);
  const c = await as(R1, 'POST', 'trees/vgenus/versions', { name: 'Alpha only' });
  assert.equal(c.status, 201);
  assert.equal(c.body.version.name, 'Alpha only');
  assert.deepEqual(c.body.version.state, { drop: [], rename: {}, outgroup: [], note: '' });
  assert.equal((await as(R1, 'POST', 'trees/vgenus/versions', { name: 'alpha ONLY' })).status, 409, 'names are unique per person and tree');
  assert.equal((await as(R2, 'GET', 'trees/vgenus/versions')).body.versions.length, 0, 'another reviewer does not see it');
  assert.equal((await as(OWNER, 'GET', 'trees/vgenus/versions')).body.versions.length, 0, 'nor does the owner');
  assert.equal((await as(R2, 'POST', `trees/vgenus/versions/${c.body.version.id}/save`, { state: { drop: [] } })).status, 404);
  assert.equal((await as(OBS, 'POST', 'trees/vgenus/versions', { name: 'Mine' })).status, 201, 'observers may keep versions too: they change nothing shared');
});

test('saves are append-only; a stale page is refused; copies and deletes', async () => {
  const v = (await as(R1, 'GET', 'trees/vgenus/versions')).body.versions[0];
  const s1 = await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { base: v.save_id, state: { drop: ['XX000002.1'], rename: { 'XX000004.1': 'Vgenus beta - my call' }, outgroup: ['OUT0001'] } });
  assert.equal(s1.status, 200); assert.ok(s1.body.saved);
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { base: v.save_id, state: { drop: [] } })).status, 409, 'saving from an older state is refused');
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { base: s1.body.save_id, state: { drop: ['XX000002.1'], outgroup: ['XX000002.1'] } })).status, 400);
  const same = await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { base: s1.body.save_id, state: s1.body.state });
  assert.equal(same.body.unchanged, true, 'saving the same state adds no row');
  const renamed = await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { base: s1.body.save_id, name: 'Alpha and beta' });
  assert.ok(renamed.body.saved);
  const saves = (await as(R1, 'GET', `trees/vgenus/versions/${v.id}/saves`)).body.saves;
  assert.equal(saves.length, 3);
  assert.deepEqual(saves[0].counts, { drop: 1, rename: 1, outgroup: 1 });
  const cp = await as(R1, 'POST', 'trees/vgenus/versions', { name: 'Copy', from: v.id });
  assert.deepEqual(cp.body.version.state.drop, ['XX000002.1']);
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${cp.body.version.id}/delete`, {})).status, 200);
  const list = (await as(R1, 'GET', 'trees/vgenus/versions')).body.versions;
  assert.deepEqual(list.map(x => x.name), ['Alpha and beta']);
  await assert.rejects(env.DB.prepare('DELETE FROM tree_version_saves').run(), /append-only/);
});

let rebuildId, job;
test('rebuild: requested once per tips-and-root, collected by the analysis computer, refused without its evidence', async () => {
  const v = (await as(R1, 'GET', 'trees/vgenus/versions')).body.versions[0];
  const r = await as(R1, 'POST', `trees/vgenus/versions/${v.id}/rebuild`, {});
  assert.equal(r.status, 201); assert.equal(r.body.kept, 4);
  rebuildId = r.body.id;
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${v.id}/rebuild`, {})).status, 409, 'the same tips and root are not rebuilt twice');
  assert.equal((await wk('POST', 'jobs/claim', {})).status, 204, 'rebuilds are not placement jobs: an older analysis computer never sees them');
  const c = await wk('POST', 'rebuilds/claim', { engine: 'mycoview-placement 0.15.0' });
  assert.equal(c.status, 200); job = c.body.job;
  assert.equal(job.contract, REBUILD_JOB);
  assert.deepEqual(job.drop, ['XX000002.1']); assert.deepEqual(job.outgroup, ['OUT0001']);
  assert.equal(job.tree.sha256, sha);
  const f = await wk('GET', `trees/${job.tree.id}/file`);
  assert.equal(f.status, 200); assert.equal(crypto.createHash('sha256').update(f.text).digest('hex'), sha);
  assert.equal((await as(R1, 'GET', `trees/${job.tree.id}/file`)).status, 200, 'people still read it the usual way');
  assert.equal((await wk('POST', `rebuilds/${rebuildId}/running`, { note: 'IQ-TREE started' })).status, 200);
  const bad = await wk('POST', `rebuilds/${rebuildId}/result`, { ...good(), newick: '(XX000001.1:1,XX000002.1:1,XX000003.1:1,OUT0001:1);', credits: [] });
  assert.equal(bad.status, 400);
  assert.ok(bad.body.detail.some(e => e.includes('dropped')) && bad.body.detail.some(e => e.includes('credits')));
});
const good = () => ({
  contract: REBUILD_RESULT, engine: { name: 'mycoview-placement', version: '0.15.0' }, tree: { id: job.tree.id, sha256: job.tree.sha256 },
  version: { id: job.version.id, state_sha256: job.version.state_sha256 }, tips: 4,
  newick: '(OUT0001:0.21,(XX000001.1:0.05,(XX000003.1:0.01,XX000004.1:0.01)88/97:0.05)100/100:0.1);', model: 'K2P+G4', log_likelihood: -1234.5,
  support: { what: 'SH-aLRT/UFBoot (1000 replicates each)' },
  alignment: { sequences: 4, columns: 600, sha256: 'c'.repeat(64), about: 'subset of the master alignment, all-gap columns removed, trimAl -gappyout', data_gz_base64: 'H4sIAAAAAAAAAwMAAAAAAAAAAAA=' },
  methods: { steps: [{ title: 'Tree', text: 'IQ-TREE 3, ModelFinder, 1000 UFBoot and SH-aLRT.', cite: [{ ref: 'Wong et al. 2026', doi: '10.1093/molbev/msag117' }] }], commands: ['iqtree3 -s x'] },
  credits: ['IQ-TREE 3 (Wong et al. 2026)'], warnings: [],
});

test('rebuild result: stored in R2, summarised in D1, shown only to its owner', async () => {
  assert.deepEqual(validateRebuildResult(good(), job), []);
  const s = await wk('POST', `rebuilds/${rebuildId}/result`, good());
  assert.equal(s.status, 201);
  assert.ok(env.FILES.m.has(`rebuilds/${rebuildId}.json`));
  assert.equal((await wk('POST', `rebuilds/${rebuildId}/result`, good())).status, 409, 'a finished rebuild takes no second result');
  const v = (await as(R1, 'GET', 'trees/vgenus/versions')).body.versions[0];
  assert.equal(v.rebuilds[0].status, 'done');
  assert.equal(v.rebuilds[0].result.model, 'K2P+G4');
  assert.equal(v.rebuilds[0].result.alignment.data_gz_base64, undefined, 'the list carries the summary, not the alignment');
  const full = await as(R1, 'GET', `trees/vgenus/versions/${v.id}/rebuilds/${rebuildId}`);
  assert.equal(full.status, 200); assert.equal(full.body.result.newick, good().newick);
  assert.equal((await as(R2, 'GET', `trees/vgenus/versions/${v.id}/rebuilds/${rebuildId}`)).status, 404);
  // A rename does not need a new tree; dropping another tip does.
  await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { state: { ...v.state, rename: { 'XX000001.1': 'Vgenus alpha holotype' } } });
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${v.id}/rebuild`, {})).status, 409);
  await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { state: { ...v.state, drop: ['XX000002.1', 'XX000003.1'] } });
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${v.id}/rebuild`, {})).status, 400, 'IQ-TREE needs at least 4 tips');
  await as(R1, 'POST', `trees/vgenus/versions/${v.id}/save`, { state: { ...v.state, drop: ['XX000003.1'] } });
  const again = await as(R1, 'POST', `trees/vgenus/versions/${v.id}/rebuild`, {});
  assert.equal(again.status, 201);
  assert.equal((await as(R1, 'POST', `trees/vgenus/versions/${v.id}/rebuilds/${again.body.id}/cancel`, {})).status, 200);
  assert.equal((await wk('POST', 'rebuilds/claim', {})).status, 204, 'a cancelled rebuild is not handed out');
});

test('export: a pruned version and a rebuilt version, each labelled for what it is', async () => {
  const state = { drop: ['XX000002.1'], rename: { 'XX000004.1': 'Vgenus beta' }, outgroup: [], note: '' };
  const pruned = versionBundle(bundle, { id: 7, name: 'Alpha and beta', state }, null);
  assert.equal(pruned.tips.length, 4);
  assert.equal(pruned.tips.find(t => t[0] === 'XX000004.1')[1], 'Vgenus beta');
  const p = await buildPackage({ bundle: pruned, meta: { series: 'vgenus' } });
  assert.match(p.name, /PRUNED/);
  const readme = p.files.find(f => f.name.endsWith('README.md')).data;
  assert.match(readme, /not rebuilt/i);
  const table = p.files.find(f => f.name.endsWith('table_sequences.csv')).data;
  assert.match(table, /name_in_master_tree/); assert.match(table, /XX000004\.1,Vgenus beta,.*Vgenus alpha/);
  assert.ok(!table.includes('XX000002.1'));
  const rebuilt = versionBundle(bundle, { id: 7, name: 'Alpha and beta', state }, { id: 3, created_at: '2026-12-15T10:00:00Z', ...good() });
  const q = await buildPackage({ bundle: rebuilt, meta: { series: 'vgenus' } });
  assert.match(q.name, /REBUILT/);
  assert.equal(q.files.find(f => f.name.endsWith('tree.nwk')).data.trim(), good().newick);
  assert.match(q.files.find(f => f.name.endsWith('methods.md')).data, /IQ-TREE 3, ModelFinder/);
});
