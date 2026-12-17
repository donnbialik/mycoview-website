// Placement jobs and paper files, in-process (node:sqlite stands in for D1, a Map for R2). Run: npm run explorer:test
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { onRequest } from '../server/api.js';
import { D1 } from './d1shim.mjs';
import { makeKeys, AUD } from './keys.mjs';
import { parseQueries, validateResult, validateJobRequest, jobGenus, parseSources, classifyToken, resolveSources, needsLookup, inspectSource, RESULT_CONTRACT } from '../contract/placement.js';

const OWNER = 'owner@example.org', R1 = 'r1@example.org', R2 = 'r2@example.org', OBS = 'obs@example.org';
const WORKER = 'worker-client-id.access';
class FakeR2 {
  constructor() { this.m = new Map(); }
  async put(k, v) { this.m.set(k, new Uint8Array(v)); }
  async get(k) { const v = this.m.get(k); return v ? { body: v } : null; }
}
const keys = await makeKeys();
const db = new D1(); const files = new FakeR2();
const env = { DB: db, FILES: files, ACCESS_AUD: AUD, ALLOW_TEST_KEYS: '1', ACCESS_TEST_JWKS: keys.jwks, OWNER_EMAIL: OWNER, WORKER_CLIENT_ID: WORKER };
const ORIGIN = 'https://explorer.test';
const workerToken = (cn = WORKER) => keys.sign(undefined, { common_name: cn });
async function req(method, path, { token, body, raw, headers: extra = {}, origin = ORIGIN, contentType = 'application/json', e = env } = {}) {
  const headers = { ...extra };
  if (token) headers['Cf-Access-Jwt-Assertion'] = token;
  if (method !== 'GET') { if (origin) headers.Origin = origin; headers['content-type'] = contentType; }
  const r = await onRequest({ request: new Request(`${ORIGIN}/api/explorer/${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), env: e });
  const buf = new Uint8Array(await r.arrayBuffer()); const text = new TextDecoder().decode(buf); let b = null; try { b = JSON.parse(text); } catch {}
  return { status: r.status, body: b, text, buf, headers: r.headers };
}
const as = (email, method, path, body) => req(method, path, { token: keys.sign(email), body });
const wk = (method, path, body, cn) => req(method, 'worker/' + path, { token: workerToken(cn), body, origin: null });

const SEQ = 'ACGT'.repeat(60);
const fasta = n => Array.from({ length: n }, (_, i) => `>q${i + 1}\n${SEQ}`).join('\n');
const upload = (email, bytes, meta, opts = {}) => req('PUT', 'sources', { token: keys.sign(email), raw: bytes, contentType: 'application/octet-stream',
  headers: { 'X-Source-Meta': Buffer.from(JSON.stringify({ sha256: crypto.createHash('sha256').update(bytes).digest('hex'), ...meta })).toString('base64') }, ...opts });
const goodResult = job => ({
  contract: RESULT_CONTRACT, engine: { name: 'mycoview-placement', version: '0.4.0' }, reference_set: { genus: 'Clitocybula', version: 'refset 2026-12-06' },
  methods: [{ name: 'EPA-ng', version: '0.3.8', citation: 'Barbera et al. 2019, Systematic Biology 68:365' }],
  queries: job.queries.map(q => ({ label: q.label, verdict: 'unresolved', verdict_reason: 'nearest references disagree',
    evidence: [{ method: 'placement', result: 'two equally likely branches', explanation_url: '/investigate/explorer/' }],
    nearest: [{ name: 'Clitocybula oculus', accession: 'MH000001', provenance: 'type_material', counts_as_support: true },
      { name: "Clitocybula sp. 'IN01'", accession: 'iNat1', provenance: 'sequence_derived', counts_as_support: false }] })),
});

test('set-up: schema applied, reviewers added', async () => {
  assert.equal((await as(OWNER, 'POST', 'admin/migrate', {})).status, 200);
  assert.equal((await as(OWNER, 'POST', 'reviewers', { email: R1, display_name: 'R one', role: 'reviewer' })).status, 201);
  assert.equal((await as(OWNER, 'POST', 'reviewers', { email: R2, display_name: 'R two', role: 'reviewer' })).status, 201);
  assert.equal((await as(OWNER, 'POST', 'reviewers', { email: OBS, display_name: 'Obs', role: 'observer' })).status, 201);
});

test('parseQueries: plain and FASTA, U to T, refuses junk, short and duplicate labels', () => {
  assert.equal(parseQueries(SEQ).queries[0].label, 'query_1');
  assert.equal(parseQueries('>a x\n' + SEQ.replace(/T/g, 'U').toLowerCase()).queries[0].sequence, SEQ);
  assert.ok(parseQueries('>a\nACGTXX' + SEQ).errors[0].includes('not DNA'));
  assert.ok(parseQueries('>a\nACGT').errors[0].includes('shorter'));
  assert.ok(parseQueries(`>a\n${SEQ}\n>a\n${SEQ}`).errors[0].includes('twice'));
});

test('genus is optional: empty or "auto" means the tool decides (stored as Auto); a chosen genus is one capitalised word', () => {
  assert.equal(jobGenus(''), 'Auto'); assert.equal(jobGenus(undefined), 'Auto'); assert.equal(jobGenus(' automatic '), 'Auto');
  assert.equal(jobGenus('Clitocybula'), 'Clitocybula');
  assert.deepEqual(validateJobRequest({ genus: '', sequences_text: fasta(1) }), []);
  assert.deepEqual(validateJobRequest({ sequences_text: fasta(1) }), []);
  assert.deepEqual(validateJobRequest({ genus: 'Megacollybia', sequences_text: fasta(1) }), []);
  assert.ok(validateJobRequest({ genus: 'clitocybula', sequences_text: fasta(1) })[0].includes('leave it empty'));
});

test('sources: iNaturalist numbers and links, GenBank accessions and links, FASTA and a plain sequence, in any mix', () => {
  assert.deepEqual(classifyToken('401480266'), { kind: 'inat', id: '401480266' });
  assert.deepEqual(classifyToken('https://www.inaturalist.org/observations/254321161'), { kind: 'inat', id: '254321161' });
  assert.deepEqual(classifyToken('inat:12345'), { kind: 'inat', id: '12345' });
  assert.deepEqual(classifyToken('or238881.1'), { kind: 'genbank', acc: 'OR238881.1' });
  assert.deepEqual(classifyToken('NR_119695'), { kind: 'genbank', acc: 'NR_119695' });
  assert.deepEqual(classifyToken('https://www.ncbi.nlm.nih.gov/nuccore/MN906164.1'), { kind: 'genbank', acc: 'MN906164.1' });
  assert.equal(classifyToken('hello'), null);
  const p = parseSources('401480266, OR238881.1\n>mine\nACGTACGT\nACGT\nfoo');
  assert.deepEqual(p.items.map(i => i.kind), ['inat', 'genbank', 'fasta']);
  assert.match(p.errors[0], /"foo" is not/);
  assert.equal(needsLookup(fasta(2)), false); assert.equal(needsLookup('401480266'), true);
  assert.equal(needsLookup('ACGT'.repeat(40)), false);
});

test('sources: look-ups become labelled FASTA that the job accepts; missing records and fields are reported, not dropped silently', async () => {
  const seq = 'ACGT'.repeat(40);
  const getJson = async u => { assert.match(u, /api\.inaturalist\.org\/v1\/observations\/111111,222222/); return { results: [
    { id: 111111, taxon: { name: 'Clitocybula oculus' }, user: { login: 'a' }, ofvs: [{ name: 'DNA Barcode ITS', value: seq.toLowerCase() }, { name: 'Sequencing technology', value: 'Nanopore (ONT)' }] },
    { id: 222222, taxon: { name: 'Mycena' }, ofvs: [] }] }; };
  const getText = async u => { assert.match(u, /efetch\.fcgi\?db=nuccore/); assert.match(u, /OR238881\.1/);
    return `>OR238881.1 Clitocybula fuscostriata voucher X internal transcribed spacer 1\n${seq}\n`; };
  const r = await resolveSources('111111\n222222\nhttps://www.ncbi.nlm.nih.gov/nuccore/OR238881.1\nAB999999', { getJson, getText });
  const { queries, errors } = parseQueries(r.fasta);
  assert.deepEqual(errors, []);
  assert.deepEqual(queries.map(q => q.label), ['iNat_111111_Clitocybula_oculus', 'OR238881.1_Clitocybula_fuscostriata']);
  assert.equal(queries[0].sequence, seq);
  assert.match(r.notes[0], /Nanopore/);
  assert.equal(r.problems.length, 2);
  assert.match(r.problems[0], /222222.*no DNA Barcode ITS field/); assert.match(r.problems[1], /AB999999: not found/);
});

test('jobs: reviewers submit, observers cannot, people see only their own jobs (owner sees all)', async () => {
  assert.equal((await as(OBS, 'POST', 'placement/jobs', { genus: 'Clitocybula', sequences_text: fasta(1) })).status, 403);
  const bad = await as(R1, 'POST', 'placement/jobs', { genus: 'clitocybula', sequences_text: 'hello' });
  assert.equal(bad.status, 400); assert.ok(bad.body.detail.length >= 2);
  assert.equal((await as(R1, 'POST', 'placement/jobs', { genus: 'Clitocybula', sequences_text: fasta(1), options: { surprise: true } })).status, 400);
  const a = await as(R1, 'POST', 'placement/jobs', { genus: 'Clitocybula', title: 'Akron set', sequences_text: fasta(2) });
  assert.equal(a.status, 201); assert.equal(a.body.queries, 2);
  const mine = await as(R1, 'GET', 'placement/jobs');
  assert.equal(mine.body.jobs.length, 1); assert.equal(mine.body.jobs[0].status, 'waiting'); assert.equal(mine.body.jobs[0].submitted_by, undefined);
  assert.equal((await as(R2, 'GET', 'placement/jobs')).body.jobs.length, 0);
  assert.equal((await as(R2, 'GET', `placement/jobs/${a.body.id}`)).status, 404);
  assert.equal((await as(OWNER, 'GET', 'placement/jobs?all=1')).body.jobs[0].submitted_by, R1);
  const one = await as(R1, 'GET', `placement/jobs/${a.body.id}`);
  assert.equal(one.body.job.queries[0].label, 'q1'); assert.equal(one.body.result, null);
});

test('worker endpoints: refuse people, other service tokens, and everything without WORKER_CLIENT_ID', async () => {
  assert.equal((await req('POST', 'worker/jobs/claim', { token: keys.sign(OWNER), body: {} })).status, 403);
  assert.equal((await wk('POST', 'jobs/claim', {}, 'someone-else')).status, 403);
  assert.equal((await req('POST', 'worker/jobs/claim', { body: {} })).status, 401);
  assert.equal((await req('POST', 'worker/jobs/claim', { token: keys.forge('x'), body: {} })).status, 401);
  assert.equal((await req('POST', 'worker/jobs/claim', { token: workerToken(), body: {}, e: { ...env, WORKER_CLIENT_ID: '' } })).status, 503);
  // a service token is not a person: it cannot use the reviewer API
  assert.equal((await req('GET', 'placement/jobs', { token: workerToken() })).status, 401);
});

test('paper files: owner uploads with a citation; checked, fingerprinted, listed, downloadable, never duplicated', async () => {
  const tree = Buffer.from('((A_MH1:0.1,B_MH2:0.2):0.05,(C_MH3:0.1,D:0.3));\n');
  const meta = { kind: 'tree', genus: 'Clitocybula', filename: 'tree.nwk', citation: 'Na et al. 2024, MycoKeys 105', doi: '10.3897/mycokeys.105.118826' };
  assert.equal((await upload(R1, tree, meta)).status, 403);
  const noCite = await upload(OWNER, tree, { ...meta, citation: '' });
  assert.equal(noCite.status, 400);
  const tampered = await upload(OWNER, tree, { ...meta, sha256: '0'.repeat(64) });
  assert.equal(tampered.status, 400);
  assert.equal((await req('PUT', 'sources', { token: keys.sign(OWNER), raw: tree, contentType: 'text/plain' })).status, 415);
  assert.equal((await upload(OWNER, tree, meta, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await upload(OWNER, tree, meta, { e: { ...env, FILES: undefined } })).status, 503);
  const ok = await upload(OWNER, tree, meta);
  assert.equal(ok.status, 201, ok.text); assert.equal(ok.body.summary.tips, 4); assert.equal(ok.body.summary.has_branch_lengths, true);
  assert.equal((await upload(OWNER, tree, meta)).status, 409);
  const list = await as(R1, 'GET', 'sources');
  assert.equal(list.body.files.length, 1); assert.equal(list.body.files[0].citation, meta.citation);
  const dl = await as(R1, 'GET', `sources/${ok.body.id}/file`);
  assert.equal(dl.status, 200); assert.equal(Buffer.from(dl.buf).toString(), tree.toString());
  const audit = (await as(OWNER, 'GET', 'audit')).body.events.map(e => e.action);
  assert.ok(audit.includes('add paper file') && audit.includes('download paper file'));
  // the database refuses edits
  assert.throws(() => db.db.exec("UPDATE source_files SET citation = 'x'"));
  assert.throws(() => db.db.exec('DELETE FROM source_files'));
});

test('a job runs end to end: claim, files for its genus, running, result with evidence; ended jobs stay ended', async () => {
  const c = await wk('POST', 'jobs/claim', { engine: 'mycoview-placement 0.4.0' });
  assert.equal(c.status, 200); assert.equal(c.body.job.genus, 'Clitocybula'); assert.equal(c.body.sources.length, 1);
  assert.equal((await wk('POST', 'jobs/claim', {})).status, 204);                     // nothing else waiting
  const src = await wk('GET', `sources/${c.body.sources[0].id}/file`);
  assert.equal(src.status, 200); assert.equal(src.headers.get('x-sha256'), c.body.sources[0].sha256);
  assert.equal((await wk('POST', `jobs/${c.body.id}/running`, { note: 'placing' })).status, 200);
  assert.equal((await as(R1, 'GET', `placement/jobs/${c.body.id}`)).body.status, 'running');

  // results that hide evidence, provenance or credits are refused
  const job = c.body.job;
  const noEvidence = goodResult(job); noEvidence.queries[0].evidence = [];
  assert.equal((await wk('POST', `jobs/${c.body.id}/result`, noEvidence)).status, 400);
  const derivedSupport = goodResult(job); derivedSupport.queries[0].nearest[1].counts_as_support = true;
  const r1 = await wk('POST', `jobs/${c.body.id}/result`, derivedSupport);
  assert.equal(r1.status, 400); assert.ok(r1.body.detail.some(x => x.includes('cannot count as support')));
  const noCredit = goodResult(job); noCredit.methods = [];
  assert.equal((await wk('POST', `jobs/${c.body.id}/result`, noCredit)).status, 400);
  const missing = goodResult(job); missing.queries.pop();
  assert.equal((await wk('POST', `jobs/${c.body.id}/result`, missing)).status, 400);

  const ok = await wk('POST', `jobs/${c.body.id}/result`, goodResult(job));
  assert.equal(ok.status, 201, ok.text);
  const seen = await as(R1, 'GET', `placement/jobs/${c.body.id}`);
  assert.equal(seen.body.status, 'done'); assert.equal(seen.body.result.queries[0].verdict, 'unresolved'); assert.equal(seen.body.result.sha256, ok.body.sha256);
  assert.equal((await wk('POST', `jobs/${c.body.id}/result`, goodResult(job))).status, 409);
  assert.equal((await as(R1, 'POST', `placement/jobs/${c.body.id}/cancel`, {})).status, 409);
  assert.throws(() => db.db.exec(`INSERT INTO placement_job_events (job_id, status, actor, at) VALUES (${c.body.id}, 'running', 'x', 'now')`));
});

test('cancel and failure: a cancelled job is never handed out; a failure needs a reason', async () => {
  const a = await as(R1, 'POST', 'placement/jobs', { genus: 'Clitocybula', sequences_text: fasta(1) });
  assert.equal((await as(R2, 'POST', `placement/jobs/${a.body.id}/cancel`, {})).status, 404);
  assert.equal((await as(R1, 'POST', `placement/jobs/${a.body.id}/cancel`, {})).status, 200);
  assert.equal((await wk('POST', 'jobs/claim', {})).status, 204);
  const b = await as(R2, 'POST', 'placement/jobs', { genus: 'Clitocybula', sequences_text: fasta(1) });
  const c = await wk('POST', 'jobs/claim', {}); assert.equal(c.body.id, b.body.id);
  assert.equal((await wk('POST', `jobs/${c.body.id}/failed`, {})).status, 400);
  assert.equal((await wk('POST', `jobs/${c.body.id}/failed`, { reason: 'IQ-TREE ran out of memory' })).status, 200);
  assert.equal((await as(R2, 'GET', `placement/jobs/${c.body.id}`)).body.status, 'failed');
});

test('withdrawn paper files are no longer handed to the engine', async () => {
  const id = (await as(OWNER, 'GET', 'sources')).body.files[0].id;
  assert.equal((await as(R1, 'POST', `sources/${id}/withdraw`, { reason: 'x' })).status, 403);
  assert.equal((await as(OWNER, 'POST', `sources/${id}/withdraw`, {})).status, 400);
  assert.equal((await as(OWNER, 'POST', `sources/${id}/withdraw`, { reason: 'tips mislabelled in the supplement' })).status, 200);
  await as(R1, 'POST', 'placement/jobs', { genus: 'Clitocybula', sequences_text: fasta(1) });
  assert.equal((await wk('POST', 'jobs/claim', {})).body.sources.length, 0);
  assert.equal((await as(R1, 'GET', 'sources')).body.files[0].withdrawn_reason, 'tips mislabelled in the supplement');
});

test('inspectSource: alignment, unaligned FASTA, NEXUS tree, specimen table', () => {
  const enc = s => new TextEncoder().encode(s);
  assert.equal(inspectSource('alignment', enc('>a\nAC-T\n>b\nACGT\n')).summary.aligned, true);
  assert.ok(inspectSource('alignment', enc('>a\nACT\n>b\nACGT\n')).warnings[0].includes('not an alignment'));
  assert.equal(inspectSource('tree', enc('#NEXUS\nbegin trees;\n tree t1 = [&R] ((a,b),c);\nend;')).summary.tips, 3);
  assert.ok(inspectSource('tree', enc('hello')).warnings.length);
  const t = inspectSource('specimen_table', enc('Species\tVoucher\tGenBank ITS\nC. oculus\tTENN 1\tMH1\n'));
  assert.equal(t.summary.rows, 1); assert.equal(t.warnings.length, 0);
  assert.equal(validateResult({}, null).length > 0, true);
});

test('inspectSource: support values on internal nodes are not counted as tips', () => {
  const enc = s => new TextEncoder().encode(s);
  const s = inspectSource('tree', enc("((A|MH1:0.1,'B c':0.2)95.2/100:0.05,(C:0.1,D:0.3)88/97:0.2);")).summary;
  assert.equal(s.tips, 4);
});

test('a tree excerpt is checked and becomes an iNaturalist comment', async () => {
  const { validateResult, inatComment } = await import('../contract/placement.js');
  const base = JSON.parse(JSON.stringify(globalThis.__okResult ?? null));
  const q = { label: 'iNat_1_X', verdict: 'matches_known', verdict_reason: 'Groups with X.', evidence: [{ method: 'm', result: 'r' }],
    nearest: [{ name: 'Ramaria sp. PNW10', accession: 'iNat 329926759', provenance: 'expert_vouchered', counts_as_support: true, identity: 0.998, query_covered: 1 },
              { name: 'Ramaria rubrievanescens', accession: 'JX310409.1', provenance: 'unknown', counts_as_support: false, identity: 0.97, source_url: 'https://www.ncbi.nlm.nih.gov/nuccore/JX310409.1' }],
    tree: 'Ramaria', tree_excerpt: { text: ' ┌── a\n─┤ 100\n └── ◀ this sequence', caption: 'ITS ML tree excerpt.' } };
  const text = inatComment(q, { engine: { name: 'mycoview-placement', version: '0.7.0' } }, 'https://mycoview.com/m');
  assert.match(text, /\[iNat 329926759\]\(https:\/\/www\.inaturalist\.org\/observations\/329926759\)/);
  assert.match(text, /\[JX310409\.1\]\(https:\/\/www\.ncbi/);
  assert.match(text, /```\n ┌── a/);
  assert.match(text, /not independently documented/);
  assert.match(text, /^\*\*\[MycoView Placement Check\]\(https:\/\/mycoview\.com\/m\): /);   // bold verdict line with a link
  assert.match(text, /\*\*Closest references\*\*/);
  // a documented record outside the judged group is not called undocumented (job 10, 12 Dec 2026)
  const typed = inatComment({ ...q, nearest: [{ name: 'Neometulocladosporiella seifertii', accession: 'MW175352.1',
    provenance: 'type_material', counts_as_support: false, role: 'neighbour_not_onthefly', identity: 0.939,
    source_url: 'https://www.ncbi.nlm.nih.gov/nuccore/MW175352.1' }] }, { engine: {} }, 'https://mycoview.com/m');
  assert.match(typed, /seifertii\* \[type\] · 93\.9%/);
  assert.match(typed, /neighbouring genus on this tree; not counted for this verdict/);
  assert.doesNotMatch(typed, /not independently documented/);
  // closest documented species get their own list, even behind five identical undocumented records (rules 0.16.0)
  const crowd = Array.from({ length: 6 }, (_, i) => ({ name: 'Pluteus sp. AJ-2015l', accession: `KR02201${i}.1`,
    provenance: 'unknown', counts_as_support: false, identity: 1, why_listed: 'closest by identity' }));
  const anchored = inatComment({ ...q, nearest: [...crowd.slice(0, 5),
    { name: 'Pluteus longistriatus', accession: 'ON006965.1', provenance: 'expert_unvouchered', counts_as_support: true,
      identity: 0.9641, query_covered: 0.98, why_listed: 'closest documented species' },
    { name: 'Pluteus spaniophyllus', accession: 'PP516619.1', provenance: 'type_material', counts_as_support: true,
      identity: 0.9547, why_listed: 'closest documented species' }] }, { engine: {} }, 'https://mycoview.com/m');
  assert.match(anchored, /\*\*Closest documented species\*\*[^\n]*\n\n\* ON006965\.1 · \*Pluteus longistriatus\* · 96\.4%/);
  assert.match(anchored, /spaniophyllus\* \[type\] · 95\.5%/);
  assert.equal((anchored.match(/KR02201/g) || []).length, 5);
  assert.doesNotMatch(text, /Closest documented species/);
  assert.match(text, /\[how this reading was made\]\(https:\/\/mycoview\.com\/m\)/);
  const bad = { ...q, tree_excerpt: { text: 'x' } };
  const errs = validateResult({ queries: [bad] }, null).filter(e => e.includes('tree_excerpt'));
  assert.equal(errs.length, 1);
  void base;
});

test('title and iNaturalist observations: set at submission or edited afterwards; the job itself never changes', async () => {
  const { parseObservations } = await import('../contract/placement.js');
  assert.deepEqual(parseObservations('401480266, https://www.inaturalist.org/observations/254321161 iNat 12; 401480266').ids, [401480266, 254321161, 12]);
  assert.ok(parseObservations('OR238881.1').errors.length);
  // given with the job: stored as observations, and the job does not read as edited
  const a = await as(R1, 'POST', 'placement/jobs', { genus: 'Clitocybula', title: 'plate 4', observations: '401480266', sequences_text: fasta(1) });
  assert.equal(a.status, 201);
  let one = await as(R1, 'GET', `placement/jobs/${a.body.id}`);
  assert.deepEqual(one.body.observations, [401480266]); assert.equal(one.body.title, 'plate 4'); assert.equal(one.body.edited, false);
  assert.equal((await as(R1, 'POST', 'placement/jobs', { genus: 'Clitocybula', observations: 'not-a-number', sequences_text: fasta(1) })).status, 400);
  // an ended (done) job can be renamed by its submitter; its fingerprint and job record stay the same
  const done = (await as(R1, 'GET', 'placement/jobs')).body.jobs.find(j => j.status === 'done');
  assert.ok(done, 'an earlier test leaves a done job');
  const before = await as(R1, 'GET', `placement/jobs/${done.id}`);
  const e = await as(R1, 'POST', `placement/jobs/${done.id}/label`, { title: '  Akron, plate 4  ', observations: 'https://www.inaturalist.org/observations/254321161' });
  assert.equal(e.status, 200, JSON.stringify(e.body)); assert.equal(e.body.saved, true);
  const after = await as(R1, 'GET', `placement/jobs/${done.id}`);
  assert.equal(after.body.title, 'Akron, plate 4'); assert.deepEqual(after.body.observations, [254321161]); assert.equal(after.body.edited, true);
  assert.equal(after.body.sha256, before.body.sha256); assert.deepEqual(after.body.job, before.body.job); assert.equal(after.body.result.sha256, before.body.result.sha256);
  assert.equal(after.body.label_history.at(-1).by, 'you');
  const listed = (await as(R1, 'GET', 'placement/jobs')).body.jobs.find(j => j.id === done.id);
  assert.equal(listed.title, 'Akron, plate 4'); assert.deepEqual(listed.observations, [254321161]);
  // saving the same thing again adds nothing; clearing the title works; bad input is refused
  assert.equal((await as(R1, 'POST', `placement/jobs/${done.id}/label`, { title: 'Akron, plate 4', observations: '254321161' })).body.unchanged, true);
  assert.equal((await as(R1, 'POST', `placement/jobs/${done.id}/label`, { title: 'x'.repeat(201) })).status, 400);
  assert.equal((await as(R1, 'POST', `placement/jobs/${done.id}/label`, { observations: 'hello' })).status, 400);
  assert.equal((await as(R1, 'POST', `placement/jobs/${done.id}/label`, { title: '', observations: '' })).status, 200);
  assert.equal((await as(R1, 'GET', `placement/jobs/${done.id}`)).body.title, null);
  // only the submitter or the owner; the owner's change is shown to the submitter as the owner's
  assert.equal((await as(R2, 'POST', `placement/jobs/${done.id}/label`, { title: 'mine now' })).status, 404);
  assert.equal((await as(OWNER, 'POST', `placement/jobs/${done.id}/label`, { title: 'owner named it' })).status, 200);
  const h = (await as(R1, 'GET', `placement/jobs/${done.id}`)).body.label_history;
  assert.equal(h.at(-1).by, 'the owner'); assert.equal(h.length, 3);
  // the list of changes is append-only in the database itself
  await assert.rejects(db.prepare('UPDATE placement_job_labels SET title = ?').bind('sneaky').run());
  await assert.rejects(db.prepare('DELETE FROM placement_job_labels').run());
});
