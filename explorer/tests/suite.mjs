// The Explorer's security and scientific-integrity checks, written once and run two ways:
//   unit.test.mjs  in-process, against node:sqlite (fast; every push)
//   e2e.mjs        over HTTP against the real Cloudflare runtime (wrangler pages dev: workerd + local D1)
// `req(method, path, {token, body, origin, contentType})` -> {status, body, text, headers}.
import assert from 'node:assert/strict';
import { syntheticRelease, syntheticSupplement, syntheticQuestions, syntheticWorkingSet } from './fixture.mjs';
import { effectsOf } from '../contract/workingset.js';
import { validateQuestionSet } from '../contract/questions.js';

export const OWNER = 'owner@example.org', R1 = 'r1@example.org', R2 = 'r2@example.org', OBS = 'observer@example.org';

export function suite(test, ctx) {
  const { req, keys } = ctx;
  const as = (email, method, path, body, extra = {}) => req(method, path, { token: keys.sign(email), body, ...extra });
  const REL = syntheticRelease('synthetic-v1');
  const importBody = r => ({ manifest_text: r.manifest_text, records_text: r.records_text, cases_text: r.cases_text });
  const review = (case_id, evidence_sha256, x = {}) => ({ case_id, evidence_sha256, decision: 'accept name', voucher_confirmed: 'unknown',
    identification_basis: 'published morphology and host', notes: 'checked the publication', ...x });
  const hash = async (email, id) => (await as(email, 'GET', 'cases/' + id)).body.case.evidence_sha256;
  const A = REL.cases[0].case_id, A2 = REL.cases[1].case_id, B = REL.cases[2].case_id;

  test('no token: every endpoint refuses (401), including every evidence URL', async () => {
    for (const p of ['me', 'releases', 'releases/synthetic-v1', 'releases/synthetic-v1/records.json', 'releases/synthetic-v1/cases.json', 'cases', `cases/${A}`, 'audit', 'reviewers', 'admin/status'])
      assert.equal((await req('GET', p, {})).status, 401, p);
    assert.equal((await req('POST', 'reviews', { body: {} })).status, 401);
    assert.equal((await req('POST', 'admin/migrate', { body: {} })).status, 401);
  });
  test('forged, expired and wrong-audience tokens are refused', async () => {
    assert.equal((await req('GET', 'me', { token: keys.forge(OWNER) })).status, 401);
    assert.equal((await req('GET', 'me', { token: keys.sign(OWNER, { exp: 1 }) })).status, 401);
    assert.equal((await req('GET', 'me', { token: keys.sign(OWNER, { aud: ['someone-else'] }) })).status, 401);
    assert.equal((await req('GET', 'me', { token: 'not.a.token' })).status, 401);
  });
  test('before set-up: nothing is served; only the owner may apply the schema', async () => {
    assert.equal((await as(OWNER, 'GET', 'cases')).status, 503);
    assert.equal((await as(R1, 'POST', 'admin/migrate', {})).status, 403);
    const s = await as(OWNER, 'GET', 'admin/status');
    assert.equal(s.status, 200); assert.ok(s.body.migrations.every(m => !m.applied));
  });
  test('state-changing requests need a same-origin JSON request', async () => {
    assert.equal((await as(OWNER, 'POST', 'admin/migrate', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await as(OWNER, 'POST', 'admin/migrate', {}, { origin: null })).status, 403);
    assert.equal((await as(OWNER, 'POST', 'admin/migrate', {}, { contentType: 'text/plain' })).status, 415);
  });
  test('owner applies the schema once; it is recorded and audited', async () => {
    const m = await as(OWNER, 'POST', 'admin/migrate', {});
    assert.equal(m.status, 200, JSON.stringify(m.body)); assert.deepEqual(m.body.applied, ['0001_release1', '0002_supplements', '0003_genus_decisions', '0004_question_set_withdrawals', '0005_working_sets', '0006_question_passes', '0007_placement_jobs', '0008_tree_reviews', '0009_tool_members', '0010_profiles', '0011_tree_answer_retractions', '0012_tree_versions', '0013_placement_job_labels']);
    assert.deepEqual((await as(OWNER, 'POST', 'admin/migrate', {})).body.applied, []);
    assert.ok((await as(OWNER, 'GET', 'admin/status')).body.migrations.every(x => x.applied && !x.changed_since_applied));
  });
  test('an unknown account is refused even with a valid sign-in', async () => {
    assert.equal((await as('stranger@example.org', 'GET', 'releases/synthetic-v1/records.json')).status, 403);
    assert.equal((await as('stranger@example.org', 'GET', 'cases')).status, 403);
  });
  test('release import: refused on a hash mismatch, a bad contract or by a non-owner', async () => {
    const bad = importBody(REL); bad.records_text = bad.records_text.replace('Testus alpha', 'Testus gamma');
    const r = await as(OWNER, 'POST', 'admin/releases', bad); assert.equal(r.status, 400); assert.match(r.body.detail.join(' '), /does not match the manifest/);
    const m = { ...REL.manifest, human_review: { status: 'complete', label: 'validated' } };
    const r2 = await as(OWNER, 'POST', 'admin/releases', { ...importBody(REL), manifest_text: JSON.stringify(m) });
    assert.equal(r2.status, 400); assert.match(r2.body.detail.join(' '), /human_review/);
    assert.equal((await as(R1, 'POST', 'admin/releases', importBody(REL))).status, 403);
  });
  test('release import: accepted once, byte-for-byte, then immutable', async () => {
    const r = await as(OWNER, 'POST', 'admin/releases', importBody(REL));
    assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.cases, REL.cases.length);
    assert.equal((await as(OWNER, 'POST', 'admin/releases', importBody(REL))).status, 409);
    const f = await as(OWNER, 'GET', 'releases/synthetic-v1/records.json');
    assert.equal(f.status, 200); assert.equal(f.text, REL.records_text); assert.equal(f.headers.get('x-content-sha256'), REL.manifest.files_sha256['records.json']);
    assert.equal(f.headers.get('cache-control'), 'no-store');
    const l = await as(OWNER, 'GET', 'releases'); assert.equal(l.body.releases[0].manifest.human_review.status, 'none');
  });
  test('owner adds reviewers and an observer; formal reviews start disabled', async () => {
    for (const [e, n, role] of [[R1, 'Reviewer One', 'reviewer'], [R2, 'Reviewer Two', 'reviewer'], [OBS, 'Observer', 'observer']]) {
      const a = await as(OWNER, 'POST', 'reviewers', { email: e, display_name: n, role });
      assert.equal(a.status, 201);
      assert.equal(a.body.access.configured, false, 'without CF_API_TOKEN the answer says Cloudflare Access was not updated');
    }
    const st = await as(OWNER, 'GET', 'access-sync'); assert.equal(st.status, 200); assert.equal(st.body.configured, false);
    assert.equal((await as(R1, 'GET', 'access-sync')).status, 403, 'only the owner sees the sign-in list status');
    assert.equal((await as(R1, 'POST', 'reviewers', { email: 'x@example.org', display_name: 'X', role: 'reviewer' })).status, 403);
    assert.equal((await as(OWNER, 'POST', 'reviewers', { email: 'y@example.org', display_name: 'Y', role: 'owner' })).status, 400, 'nobody can be made owner');
    const me = await as(R1, 'GET', 'me'); assert.equal(me.status, 200); assert.equal(me.body.formal_reviews_enabled, false);
    assert.equal(me.body.email, undefined, 'the API does not echo e-mail addresses to pages');
  });
  test('every case is loaded and unreviewed; reviewers can read the evidence', async () => {
    const r = await as(R1, 'GET', 'cases'); assert.equal(r.body.cases.length, REL.cases.length);
    assert.ok(r.body.cases.every(c => c.adjudication === 'unreviewed'));
    const c = await as(R1, 'GET', 'cases/' + A); assert.equal(c.body.evidence.accession, REL.cases[0].accession);
  });
  test('reviews default to test mode; test reviews never count; formal is refused until enabled', async () => {
    const h = await hash(OWNER, A);
    assert.equal((await as(OWNER, 'POST', 'reviews', review(A, h, { mode: 'formal' }))).status, 400);
    const t = await as(OWNER, 'POST', 'reviews', review(A, h)); assert.equal(t.status, 201); assert.equal(t.body.mode, 'test');
    assert.equal((await as(OWNER, 'GET', 'cases/' + A)).body.adjudication.status, 'unreviewed');
  });
  test('observers cannot review; incomplete or stale reviews are refused with reasons', async () => {
    const h = await hash(R1, A);
    assert.equal((await as(OBS, 'POST', 'reviews', review(A, h))).status, 403);
    const r = await as(R1, 'POST', 'reviews', review(A, 'stale', { decision: 'other name', notes: '' }));
    assert.equal(r.status, 400); assert.equal(r.body.detail.length, 3);
  });
  test('corrections supersede (once, own reviews only); history keeps both', async () => {
    const h = await hash(R1, B);
    const a = (await as(R1, 'POST', 'reviews', review(B, h))).body.review_id;
    const b = await as(R1, 'POST', 'reviews', review(B, h, { decision: 'unresolved', supersedes: a })); assert.equal(b.status, 201);
    assert.equal((await as(R1, 'POST', 'reviews', review(B, h, { supersedes: a }))).status, 400, 'cannot supersede twice');
    assert.equal((await as(R2, 'POST', 'reviews', review(B, h, { supersedes: b.body.review_id }))).status, 400, "cannot supersede another reviewer's review");
    assert.equal((await as(R1, 'GET', 'cases/' + B)).body.my_reviews.length, 2);
  });
  test('independence: others hidden until you review; an owner reveal is audited', async () => {
    const v = await as(R2, 'GET', 'cases/' + B); assert.equal(v.body.others_hidden, true); assert.equal(v.body.others, null); assert.equal(v.body.others_count, 1);
    await as(R2, 'POST', 'reviews', review(B, await hash(R2, B)));
    const w = await as(R2, 'GET', 'cases/' + B); assert.equal(w.body.others_hidden, false); assert.equal(w.body.others.length, 2);
    const o = await as(OWNER, 'GET', 'cases/' + A2 + '?reveal=1'); assert.equal(o.body.others_hidden, false);
    const au = await as(OWNER, 'GET', 'audit'); assert.ok(au.body.events.some(e => e.action === 'reveal reviews before own review'));
    assert.equal((await as(R1, 'GET', 'audit')).status, 403);
  });
  test('formal outcome needs two agreeing formal reviews for priority A; acceptance only into a FUTURE release', async () => {
    const ids = Object.fromEntries((await as(OWNER, 'GET', 'reviewers')).body.reviewers.map(r => [r.email, r.id]));
    for (const e of [R1, R2]) assert.equal((await as(OWNER, 'POST', `reviewers/${ids[e]}/formal`, { enabled: true })).status, 200);
    const h = await hash(R1, A2);
    assert.equal((await as(R1, 'POST', 'reviews', review(A2, h, { mode: 'formal' }))).status, 201);
    assert.equal((await as(OWNER, 'POST', 'acceptances', { case_id: A2, target_release: 'synthetic-v2' })).status, 409, 'one formal review is not enough for A');
    assert.equal((await as(R2, 'POST', 'reviews', review(A2, h, { mode: 'formal' }))).status, 201);
    assert.equal((await as(R1, 'GET', 'cases/' + A2)).body.adjudication.status, 'agreed');
    assert.equal((await as(OWNER, 'POST', 'acceptances', { case_id: A2, target_release: 'synthetic-v1' })).status, 400, 'never into the current release');
    assert.equal((await as(R1, 'POST', 'acceptances', { case_id: A2, target_release: 'synthetic-v2' })).status, 403, 'only the owner accepts');
    const ok = await as(OWNER, 'POST', 'acceptances', { case_id: A2, target_release: 'synthetic-v2' }); assert.equal(ok.status, 201);
    const f = await as(R1, 'GET', 'releases/synthetic-v1/records.json'); assert.equal(f.text, REL.records_text, 'the current release is unchanged');
  });
  test('supplement import: owner only; refused with location fields, wrong release hashes or unknown cases', async () => {
    const S = syntheticSupplement(REL);
    assert.equal((await as(R1, 'POST', 'admin/supplements', { supplement_text: S.text })).status, 403);
    const loc = JSON.parse(S.text); loc.cases[A].inaturalist[0].location = '45.1,-89.2';
    const r1 = await as(OWNER, 'POST', 'admin/supplements', { supplement_text: JSON.stringify(loc) }); assert.equal(r1.status, 400); assert.match(r1.body.detail.join(' '), /location fields/);
    const geo = JSON.parse(S.text); geo.cases[A].inaturalist[0].geojson = { coordinates: [1, 2] };
    assert.equal((await as(OWNER, 'POST', 'admin/supplements', { supplement_text: JSON.stringify(geo) })).status, 400);
    const other = syntheticSupplement(REL, { release_files_sha256: { 'records.json': '0'.repeat(64), 'cases.json': '0'.repeat(64) } });
    const r2 = await as(OWNER, 'POST', 'admin/supplements', { supplement_text: other.text }); assert.equal(r2.status, 400); assert.match(r2.body.detail.join(' '), /different evidence/);
    const bad = JSON.parse(S.text); bad.cases['A-NOPE.1'] = bad.cases[A];
    assert.equal((await as(OWNER, 'POST', 'admin/supplements', { supplement_text: JSON.stringify(bad) })).status, 400);
    const ph = JSON.parse(S.text); ph.cases[A].inaturalist[0].photos[0].url = 'https://evil.example/x.jpg';
    assert.equal((await as(OWNER, 'POST', 'admin/supplements', { supplement_text: JSON.stringify(ph) })).status, 400, 'photos only from iNaturalist hosts');
  });
  test('supplement import: accepted once, pinned by hash, shown with the case, immutable', async () => {
    const S = syntheticSupplement(REL);
    const r = await as(OWNER, 'POST', 'admin/supplements', { supplement_text: S.text }); assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await as(OWNER, 'POST', 'admin/supplements', { supplement_text: S.text })).status, 409);
    const v = await as(R1, 'GET', 'cases/' + A); assert.equal(v.body.supplements.length, 1);
    assert.equal(v.body.supplements[0].sha256, r.body.sha256); assert.equal(v.body.supplements[0].entry.inaturalist.length, 2);
    assert.equal(v.body.supplements[0].header.cases, undefined);
    assert.equal((await as(R1, 'GET', 'cases/' + B)).body.supplements.length, 0);
  });
  test('reviews cite corroborators only from the case supplement; citations are stored', async () => {
    const v = await as(R2, 'GET', 'cases/' + A); const sh = v.body.supplements[0].sha256; const h = v.body.case.evidence_sha256;
    const bad = await as(R2, 'POST', 'reviews', review(A, h, { supplement_sha256: sh, cited: ['iNaturalist 123', 'GenBank TEST0002.1'] }));
    assert.equal(bad.status, 400); assert.match(bad.body.detail.join(' '), /not a corroborator/);
    assert.equal((await as(R2, 'POST', 'reviews', review(A, h, { supplement_sha256: 'f'.repeat(64), cited: [] }))).status, 400);
    const ok = await as(R2, 'POST', 'reviews', review(A, h, { supplement_sha256: sh, cited: ['iNaturalist 9000001', 'GenBank TEST0002.1'] })); assert.equal(ok.status, 201);
    const mine = (await as(R2, 'GET', 'cases/' + A)).body.my_reviews.at(-1);
    assert.deepEqual(mine.cited, ['GenBank TEST0002.1', 'iNaturalist 9000001']); assert.equal(mine.supplement_sha256, sh);
  });
  test('a formal review cannot be superseded by a test review', async () => {
    const v = await as(R1, 'GET', 'cases/' + A2); const mine = v.body.my_reviews.at(-1);
    assert.equal((await as(R1, 'POST', 'reviews', review(A2, mine.evidence_sha256, { supersedes: mine.id }))).status, 400);
  });
  test('deactivated reviewers lose access immediately', async () => {
    const ids = Object.fromEntries((await as(OWNER, 'GET', 'reviewers')).body.reviewers.map(r => [r.email, r.id]));
    assert.equal((await as(OWNER, 'POST', `reviewers/${ids[OBS]}/active`, { enabled: false })).status, 200);
    assert.equal((await as(OBS, 'GET', 'cases')).status, 403);
  });

  // ---------------------------------------------------------------- genus review questions and the decision ledger
  const QS = syntheticQuestions(); const SET = QS.body.set;
  const dec = (question_id, evidence_sha256, x = {}) => ({ set_id: SET, question_id, evidence_sha256, choice: 'misapplied name: label the pattern', rationale: 'compared with the type', ...x });
  const qh = async (email, qid) => (await as(email, 'GET', `question-sets/${SET}/questions/${qid}`)).body.evidence_sha256;
  test('question contract: D10 (synonym types disagree) needs two reviewers; two-digit type ids are accepted', async () => {
    const d10 = (need, id = 'TES-D10-004') => syntheticQuestions('testus-d10', { questions: [{ ...QS.body.questions[0], id, type: 'D10', reviewers_needed: need }] }).body;
    assert.deepEqual(validateQuestionSet(d10(2)), []);
    assert.match(validateQuestionSet(d10(1)).join(' '), /reviewers_needed must be 2/);
    assert.match(validateQuestionSet(d10(2, 'TES-D20-004')).join(' '), /id must look like/);
  });
  test('question sets: owner-only import, checked against the contract, then immutable', async () => {
    const bad = syntheticQuestions('testus-bad', { questions: [{ ...QS.body.questions[1], reviewers_needed: 1 }] });
    const r = await as(OWNER, 'POST', 'admin/question-sets', { questions_text: bad.text }); assert.equal(r.status, 400); assert.match(r.body.detail.join(' '), /reviewers_needed must be 2/);
    assert.equal((await as(R1, 'POST', 'admin/question-sets', { questions_text: QS.text })).status, 403);
    const ok = await as(OWNER, 'POST', 'admin/question-sets', { questions_text: QS.text }); assert.equal(ok.status, 201, JSON.stringify(ok.body)); assert.equal(ok.body.questions, 3);
    assert.equal((await as(OWNER, 'POST', 'admin/question-sets', { questions_text: QS.text })).status, 409);
    const l = await as(R1, 'GET', 'question-sets'); assert.equal(l.body.sets[0].status_counts.open, 3);
    const g = await as(R1, 'GET', 'question-sets/' + SET); assert.equal(g.body.questions.length, 3); assert.ok(g.body.questions.every(q => q.outcome === 'open'));
  });
  test('decisions: options only, detail when asked, reasoning required, pinned to the question hash', async () => {
    const h = await qh(R1, 'TES-D2-001');
    const r = await as(R1, 'POST', 'decisions', dec('TES-D2-001', 'stale', { choice: 'not an option', rationale: '' }));
    assert.equal(r.status, 400); assert.equal(r.body.detail.length, 3);
    const r2 = await as(R1, 'POST', 'decisions', dec('TES-D2-001', h, { choice: 'curator material (give accession and basis)' }));
    assert.equal(r2.status, 400); assert.match(r2.body.detail.join(' '), /needs the detail/);
    const ok = await as(R1, 'POST', 'decisions', dec('TES-D2-001', h, { choice: 'curator material (give accession and basis)', detail: 'XX000001.1, curator sequence', mode: 'formal' }));
    assert.equal(ok.status, 201); assert.equal(ok.body.mode, 'formal');
    assert.equal((await as(R1, 'POST', 'decisions', dec('TES-D2-001', h, { choice: 'none available yet' }))).status, 400, 'a second answer must be a correction');
    assert.equal((await as(R1, 'GET', `question-sets/${SET}/questions/TES-D2-001`)).body.outcome.status, 'decided', 'one reviewer decides D2');
  });
  test('two-reviewer questions: one formal answer waits, a different answer is disputed, matching answers decide', async () => {
    const h = await qh(R1, 'TES-D4-002');
    assert.equal((await as(R1, 'POST', 'decisions', dec('TES-D4-002', h, { mode: 'formal' }))).status, 201);
    assert.equal((await as(R1, 'GET', `question-sets/${SET}/questions/TES-D4-002`)).body.outcome.status, 'awaiting second reviewer');
    const v = await as(R2, 'GET', `question-sets/${SET}/questions/TES-D4-002`); assert.equal(v.body.others_hidden, true); assert.equal(v.body.others_count, 1);
    const d = await as(R2, 'POST', 'decisions', dec('TES-D4-002', h, { choice: 'synonym of the anchor name', mode: 'formal' })); assert.equal(d.status, 201);
    assert.equal((await as(R2, 'GET', `question-sets/${SET}/questions/TES-D4-002`)).body.outcome.status, 'disputed');
    assert.equal((await as(R2, 'GET', `question-sets/${SET}/questions/TES-D4-002`)).body.others.length, 1, 'answers shown once you have answered');
    assert.equal((await as(R2, 'POST', 'decisions', dec('TES-D4-002', h, { mode: 'formal', supersedes: d.body.decision_id }))).status, 201);
    assert.equal((await as(R1, 'GET', `question-sets/${SET}/questions/TES-D4-002`)).body.outcome.status, 'decided');
  });
  test("beyond my expertise: not an answer, never counts; observers refused; withdraw; owner sees who and why", async () => {
    const P = (email, qid, b) => as(email, 'POST', `question-sets/${SET}/questions/${qid}/pass`, b);
    assert.equal((await P(OBS, 'TES-D5-003', {})).status, 403, 'observers cannot pass');
    assert.equal((await P(R1, 'TES-D9-999', {})).status, 404);
    assert.equal((await P(R1, 'TES-D5-003', { note: 'x'.repeat(501) })).status, 400);
    assert.equal((await P(R1, 'TES-D5-003', { note: 'needs a Testus specialist' })).status, 201);
    assert.equal((await P(R1, 'TES-D5-003', {})).status, 409, 'cannot pass twice');
    const before = (await as(R1, 'GET', `question-sets/${SET}/questions/TES-D5-003`)).body;
    assert.equal(before.outcome.status, 'open', 'a pass is not an answer'); assert.equal(before.my_decisions.length, 0);
    assert.equal(before.my_pass.note, 'needs a Testus specialist'); assert.equal(before.passes, null, 'reviewers do not see who passed');
    const r2 = (await as(R2, 'GET', `question-sets/${SET}/questions/TES-D5-003`)).body;
    assert.equal(r2.passes_count, 1); assert.equal(r2.my_pass, null); assert.equal(r2.others_count, 0, 'a pass is not counted as another answer');
    const own = (await as(OWNER, 'GET', `question-sets/${SET}/questions/TES-D5-003`)).body;
    assert.equal(own.passes.length, 1); assert.equal(own.passes[0].note, 'needs a Testus specialist');
    const row = (await as(R1, 'GET', 'question-sets/' + SET)).body.questions.find(q => q.id === 'TES-D5-003');
    assert.equal(row.my_pass, true); assert.equal(row.passes, 1); assert.equal(row.my_choice, null);
    assert.equal((await P(R1, 'TES-D5-003', { action: 'withdraw' })).status, 201);
    assert.equal((await P(R1, 'TES-D5-003', { action: 'withdraw' })).status, 409, 'nothing left to withdraw');
    const after = (await as(R1, 'GET', `question-sets/${SET}/questions/TES-D5-003`)).body; assert.equal(after.my_pass, null); assert.equal(after.passes_count, 0);
    const led = await as(OWNER, 'GET', `question-sets/${SET}/ledger`); assert.ok(!JSON.stringify(led.body).includes('Testus specialist'), 'passes are not in the ledger');
  });
  test('two-reviewer answers that need a name must name the same thing; test decisions never count', async () => {
    const h = await qh(R1, 'TES-D5-003');
    await as(R1, 'POST', 'decisions', dec('TES-D5-003', h, { choice: 'an existing provisional name (give it)', detail: "Testus sp. 'XX01'", mode: 'formal' }));
    await as(R2, 'POST', 'decisions', dec('TES-D5-003', h, { choice: 'an existing provisional name (give it)', detail: "Testus sp. 'XX02'", mode: 'formal' }));
    assert.equal((await as(R1, 'GET', `question-sets/${SET}/questions/TES-D5-003`)).body.outcome.status, 'disputed');
    const t = await as(OWNER, 'POST', 'decisions', dec('TES-D5-003', h, { choice: 'needs more data' })); assert.equal(t.body.mode, 'test');
    assert.equal((await as(R1, 'GET', `question-sets/${SET}/questions/TES-D5-003`)).body.outcome.formal_reviewers, 2, 'the test decision is not counted');
  });
  test('genus scopes: a reviewer limited to another genus can read but not answer; observers cannot answer', async () => {
    const ids = Object.fromEntries((await as(OWNER, 'GET', 'reviewers')).body.reviewers.map(r => [r.email, r.id]));
    assert.equal((await as(OWNER, 'POST', `reviewers/${ids[R2]}/genera`, { genera: ['Otherus'] })).status, 200);
    assert.equal((await as(R1, 'POST', `reviewers/${ids[R2]}/genera`, { genera: [] })).status, 403);
    const v = await as(R2, 'GET', `question-sets/${SET}/questions/TES-D2-001`); assert.equal(v.status, 200); assert.equal(v.body.may_decide, false);
    assert.equal((await as(R2, 'POST', 'decisions', dec('TES-D2-001', v.body.evidence_sha256, { choice: 'none available yet' }))).status, 403);
    assert.deepEqual((await as(OWNER, 'GET', 'reviewers')).body.reviewers.find(r => r.email === R2).genera, ['Otherus']);
    assert.equal((await as(OWNER, 'POST', `reviewers/${ids[R2]}/genera`, { genera: [] })).status, 200);
    await as(OWNER, 'POST', 'reviewers', { email: 'obs2@example.org', display_name: 'Observer Two', role: 'observer' });
    assert.equal((await as('obs2@example.org', 'POST', 'decisions', dec('TES-D2-001', v.body.evidence_sha256, { choice: 'none available yet' }))).status, 403);
  });
  test('ledger: owner only; decided outcomes with the decisions behind them; export is audited', async () => {
    assert.equal((await as(R1, 'GET', `question-sets/${SET}/ledger`)).status, 403);
    const l = await as(OWNER, 'GET', `question-sets/${SET}/ledger`); assert.equal(l.status, 200); assert.equal(l.body.contract, 'bre-ledger/1');
    const by = Object.fromEntries(l.body.entries.map(e => [e.question, e]));
    assert.equal(by['TES-D2-001'].outcome, 'decided'); assert.equal(by['TES-D2-001'].detail, 'XX000001.1, curator sequence');
    assert.equal(by['TES-D4-002'].outcome, 'decided'); assert.equal(by['TES-D4-002'].decisions.length, 2);
    assert.equal(by['TES-D5-003'].outcome, 'disputed'); assert.equal(by['TES-D5-003'].choice, null);
    assert.ok((await as(OWNER, 'GET', 'audit')).body.events.some(e => e.action === 'export decision ledger'));
  });
  test('a later report of the same genus shows the earlier decided outcome and whether the evidence changed', async () => {
    const next = syntheticQuestions('testus-2026-02-01', { snapshot: '2026-02-01', questions: [{ ...QS.body.questions[1], evidence: { note: 'new records' } }] });
    assert.equal((await as(OWNER, 'POST', 'admin/question-sets', { questions_text: next.text })).status, 201);
    const v = await as(R1, 'GET', 'question-sets/testus-2026-02-01/questions/TES-D4-002');
    assert.equal(v.body.prior.set, SET); assert.equal(v.body.prior.choice, 'misapplied name: label the pattern'); assert.equal(v.body.prior.evidence_changed, true);
    assert.equal(v.body.outcome.status, 'open', 'an earlier decision does not answer the new question by itself');
    assert.equal(v.body.my_previous.set, SET); assert.equal(v.body.my_previous.choice, 'misapplied name: label the pattern'); assert.equal(v.body.my_previous.evidence_changed, true);
    assert.equal((await as(OBS, 'GET', 'question-sets/testus-2026-02-01/questions/TES-D4-002')).status, 403, 'deactivated accounts stay out');
  });

  test('a corrected set replaces an unanswered set of the same genus; answered sets stay as older versions', async () => {
    const v1 = syntheticQuestions('otherus-2026-03-01', { genus: 'Otherus', snapshot: '2026-03-01', questions: [{ ...QS.body.questions[0], id: 'OTH-D2-001' }] });
    assert.equal((await as(OWNER, 'POST', 'admin/question-sets', { questions_text: v1.text })).status, 201);
    const v2 = syntheticQuestions('otherus-2026-03-01-r2', { genus: 'Otherus', snapshot: '2026-03-01', questions: [{ ...QS.body.questions[0], id: 'OTH-D2-001', question: 'Reworded?' }] });
    const r = await as(OWNER, 'POST', 'admin/question-sets', { questions_text: v2.text });
    assert.equal(r.status, 201); assert.deepEqual(r.body.replaced, ['otherus-2026-03-01']); assert.deepEqual(r.body.kept_as_older_versions, []);
    const l = await as(R1, 'GET', 'question-sets'); assert.ok(!l.body.sets.some(x => x.id === 'otherus-2026-03-01'), 'the replaced set is hidden');
    assert.ok((await as(OWNER, 'GET', 'question-sets?withdrawn=1')).body.sets.some(x => x.id === 'otherus-2026-03-01'), 'the owner can still list it');
    const old = await as(R1, 'GET', 'question-sets/otherus-2026-03-01/questions/OTH-D2-001'); assert.equal(old.body.may_decide, false); assert.ok(old.body.set.withdrawn);
    assert.equal((await as(R1, 'POST', 'decisions', { set_id: 'otherus-2026-03-01', question_id: 'OTH-D2-001', evidence_sha256: old.body.evidence_sha256, choice: 'none available yet', rationale: 'x' })).status, 409);
    const t = await as(OWNER, 'POST', 'admin/question-sets', { questions_text: syntheticQuestions('testus-2026-03-01', { snapshot: '2026-03-01' }).text });
    assert.ok(t.body.kept_as_older_versions.includes(SET), 'a set with answers is kept');
    assert.equal((await as(OWNER, 'POST', `admin/question-sets/${SET}/withdraw`, { reason: 'test' })).status, 409, 'formal answers protect a set');
    assert.equal((await as(R1, 'POST', 'admin/question-sets/otherus-2026-03-01-r2/withdraw', {})).status, 403);
    assert.equal((await as(OWNER, 'POST', 'admin/question-sets/otherus-2026-03-01-r2/withdraw', { reason: 'test' })).status, 200);
  });
  // ---------------------------------------------------------------- genus working sets (bre-workingset/1)
  const WSF = syntheticWorkingSet(); const wsGet = async (who = R1) => (await as(who, 'GET', 'working-sets/Testus')).body;
  const recOf = (w, a) => w.records.find(r => r.accession === a);
  test('effects of decided questions on the working set (contract)', async () => {
    const q = { id: 'X-D6-001', type: 'D6', subject: 'XX000002.1', question: '?', options: ['keep', 'exclude: low quality'], evidence: {} };
    assert.deepEqual(effectsOf(q, { status: 'disputed' }), [], 'nothing unless decided');
    assert.deepEqual(effectsOf(q, { status: 'decided', choice: 'exclude: low quality' }).map(e => [e.accession, e.field, e.value]), [['XX000002.1', 'role', 'excluded']]);
    const d5 = { id: 'X-D5-002', type: 'D5', subject: 'g', question: '?', options: [], evidence: { records: [{ accession: 'XX000004.1', role: 'record' }] } };
    assert.deepEqual(effectsOf(d5, { status: 'decided', choice: 'an existing provisional name (give it)', detail: "Testus sp. 'OH01'" }).map(e => [e.field, e.value]),
      [['working_name', "Testus sp. 'OH01'"], ['name_kind', 'provisional']]);
  });
  test('working sets: owner-only import, checked, decided questions applied at once, then immutable', async () => {
    assert.deepEqual((await as(R1, 'GET', 'working-sets')).body.working_sets, []);
    const bad = syntheticWorkingSet('testus-bad', { records: [{ ...WSF.body.records[0], role: 'kept' }] });
    const r = await as(OWNER, 'POST', 'admin/working-sets', { workingset_text: bad.text }); assert.equal(r.status, 400); assert.match(r.body.detail.join(' '), /unknown role/);
    assert.equal((await as(R1, 'POST', 'admin/working-sets', { workingset_text: WSF.text })).status, 403);
    const ok = await as(OWNER, 'POST', 'admin/working-sets', { workingset_text: WSF.text }); assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.decisions_applied.questions, 7, 'every question of the genus is checked');
    // the D2 decided earlier (curator material XX000001.1) made its changes when it was decided, before any snapshot existed; they apply now
    assert.equal((await as(OWNER, 'POST', 'admin/working-sets', { workingset_text: WSF.text })).status, 409);
    const w = await wsGet(); const x = recOf(w, 'XX000001.1');
    assert.equal(x.role, 'working_reference'); assert.equal(x.working_name, 'Testus alpha'); assert.equal(x.changed.role.decision_ref, `${SET}/TES-D2-001`);
    assert.equal(x.sequence, undefined, 'the record list carries no sequences');
    assert.equal(recOf(w, 'XX000004.1').name_kind, 'provisional', 'a quoted epithet starts as a provisional name');
  });
  test('working sets: hand edits are owner-only, need a reason, and can be undone once', async () => {
    assert.equal((await as(R1, 'POST', 'working-sets/Testus/changes', { accessions: ['XX000002.1'], field: 'role', value: 'excluded', reason: 'x' })).status, 403);
    const n = await as(OWNER, 'POST', 'working-sets/Testus/changes', { accessions: ['XX000002.1'], field: 'role', value: 'excluded', reason: '' });
    assert.equal(n.status, 400); assert.match(n.body.detail.join(' '), /reason/);
    assert.equal((await as(OWNER, 'POST', 'working-sets/Testus/changes', { accessions: ['ZZ999999.1'], field: 'role', value: 'excluded', reason: 'x' })).status, 400);
    assert.equal((await as(OWNER, 'POST', 'working-sets/Testus/changes', { accessions: ['XX000002.1', 'XX000004.1'], field: 'role', value: 'held', reason: 'awaiting the D5 answer' })).status, 201);
    let w = await wsGet(); assert.equal(recOf(w, 'XX000002.1').role, 'held'); assert.equal(recOf(w, 'XX000004.1').role, 'held');
    const id = (await as(R1, 'GET', 'working-sets/Testus/changes')).body.changes.find(c => c.accession === 'XX000002.1' && c.field === 'role').id;
    assert.equal((await as(OWNER, 'POST', `working-sets/Testus/changes/${id}/undo`, { reason: '' })).status, 400);
    assert.equal((await as(OWNER, 'POST', `working-sets/Testus/changes/${id}/undo`, { reason: 'held by mistake' })).status, 200);
    assert.equal((await as(OWNER, 'POST', `working-sets/Testus/changes/${id}/undo`, { reason: 'again' })).status, 409);
    w = await wsGet(); assert.equal(recOf(w, 'XX000002.1').role, 'included', 'back to the snapshot value');
  });
  test('working sets: a corrected decision undoes the changes it made', async () => {
    const mine = (await as(R1, 'GET', `question-sets/${SET}/questions/TES-D2-001`)).body;
    const prev = mine.my_decisions[mine.my_decisions.length - 1].id;
    assert.equal((await as(R1, 'POST', 'decisions', dec('TES-D2-001', mine.evidence_sha256, { choice: 'none available yet', mode: 'formal', supersedes: prev }))).status, 201);
    const x = recOf(await wsGet(), 'XX000001.1'); assert.equal(x.role, 'included'); assert.deepEqual(x.changed, {});
    const ch = (await as(R1, 'GET', 'working-sets/Testus/changes')).body.changes;
    assert.ok(ch.some(c => c.undoes != null && c.source === 'decision' && /outcome changed/.test(c.reason)));
  });
  test('working sets: FASTA and CSV downloads of the current set; a newer snapshot keeps the changes', async () => {
    const f = await as(R1, 'GET', 'working-sets/Testus/fasta'); assert.equal(f.status, 200);
    assert.match(f.text, /^>XX000001\.1 Testus alpha \| USA\n/); assert.ok(!f.text.includes('XX000004.1'), 'held records are not in the default FASTA');
    assert.match(f.headers.get('content-disposition'), /attachment; filename="testus-testus-2026-01-01-\d+changes\.fasta"/);
    const t = await as(R1, 'GET', 'working-sets/Testus/fasta?roles=type_reference'); assert.equal((t.text.match(/^>/gm) || []).length, 1);
    const c = await as(R1, 'GET', 'working-sets/Testus/csv?roles=type_reference,working_reference,included,held,outgroup,excluded'); assert.equal(c.text.trim().split('\n').length, 5);
    const v2 = syntheticWorkingSet('testus-2026-02-01');
    assert.equal((await as(OWNER, 'POST', 'admin/working-sets', { workingset_text: v2.text })).status, 201);
    const w = await wsGet(); assert.equal(w.snapshot.id, 'testus-2026-02-01'); assert.equal(recOf(w, 'XX000004.1').role, 'held', 'a hand change carries over');
  });
  if (ctx.db) test('the database itself refuses edits and deletes of evidence, reviews and the audit log', async () => {
    for (const sql of ["UPDATE reviews SET decision = 'accept name'", 'DELETE FROM reviews', 'DELETE FROM audit_events', "UPDATE release_files SET content = 'x'",
      'DELETE FROM releases', "UPDATE review_cases SET priority = 'C'", 'DELETE FROM acceptances', 'DELETE FROM schema_migrations',
      "UPDATE supplement_cases SET content_json = '{}'", 'DELETE FROM supplements', "UPDATE decisions SET choice = 'x'", 'DELETE FROM decisions',
      "UPDATE questions SET subject = 'x'", 'DELETE FROM question_sets', 'DELETE FROM question_set_withdrawals',
      "UPDATE ws_records SET role = 'excluded'", 'DELETE FROM ws_snapshots', "UPDATE ws_changes SET value = 'x'", 'DELETE FROM ws_changes'])
      await assert.rejects(ctx.db(sql), undefined, sql);
  });
  test('comparator members: owner-only management; members get the comparator but none of the Explorer', async () => {
    const M1 = 'member@example.org';
    assert.equal((await as(R1, 'POST', 'members', { email: M1, display_name: 'Member One', kind: 'collaborator' })).status, 403, 'reviewers cannot add members');
    assert.equal((await as(OWNER, 'POST', 'members', { email: 'not-an-email', display_name: 'X', kind: 'collaborator' })).status, 400);
    assert.equal((await as(OWNER, 'POST', 'members', { email: 'z@example.org', display_name: 'Z', kind: 'owner' })).status, 400, 'unknown kind refused');
    assert.equal((await as(OWNER, 'POST', 'members', { email: M1, display_name: 'Member One', kind: 'collaborator' })).status, 201);
    assert.equal((await as(OWNER, 'POST', 'members', { email: M1.toUpperCase(), display_name: 'Again', kind: 'neo-myco' })).status, 409, 'one row per e-mail, case-insensitive');
    const list = await as(OWNER, 'GET', 'members'); assert.equal(list.status, 200);
    const m = list.body.members.find(x => x.email === M1); assert.equal(m.active, 1); assert.equal(m.kind, 'collaborator');
    for (const p of ['me', 'cases', 'releases/synthetic-v1/records.json', 'question-sets', 'members'])
      assert.equal((await as(M1, 'GET', p)).status, 403, `a member is refused ${p}`);
    if (ctx.page) {
      assert.equal((await ctx.page('/explorer/comparator/', null)).status, 401, 'no sign-in, no comparator');
      assert.equal((await ctx.page('/explorer/comparator/', keys.forge(M1))).status, 401, 'forged sign-in refused');
      assert.equal((await ctx.page('/explorer/comparator/', keys.sign('stranger@example.org'))).status, 403, 'unknown e-mail refused');
      for (const e of [OWNER, R2, M1]) {
        const r = await ctx.page('/explorer/comparator/', keys.sign(e)); assert.equal(r.status, 200, e);
        assert.match(r.headers.get('cache-control') || '', /no-store/); assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
      }
      assert.equal((await ctx.page('/explorer/comparator/tour.js', keys.sign('stranger@example.org'))).status, 403, 'its files are gated too');
      assert.equal((await as(OWNER, 'POST', `members/${m.id}/active`, { enabled: false })).status, 200);
      assert.equal((await ctx.page('/explorer/comparator/', keys.sign(M1))).status, 403, 'deactivation takes effect immediately');
      assert.equal((await ctx.page('/explorer/comparator/', keys.sign(OBS))).status, 403, 'deactivated reviewers lose the comparator too');
      assert.equal((await as(OWNER, 'POST', `members/${m.id}/active`, { enabled: true })).status, 200);
      assert.equal((await ctx.page('/explorer/comparator/', keys.sign(M1))).status, 200);
    }
    if (ctx.db) await assert.rejects(ctx.db('DELETE FROM members'), undefined, 'members are never deleted');
  });
  test('profiles: only allowed people get one; sign-in by header or the Access cookie; shortcuts stay on this site', async () => {
    if (!ctx.profile) return;
    const M1 = 'member@example.org';
    const P = (method, path, who, body, extra = {}) => ctx.profile(method, path, { ...(who ? { cookie: keys.sign(who) } : {}), body, ...extra });
    let r = await P('GET', '', null); assert.equal(r.status, 200); assert.equal(r.body.signed_in, false);
    assert.match(r.headers.get('set-cookie') || '', /mv_si=;/, 'signed-out visitors get the hint cookie cleared');
    assert.equal((await P('PUT', 'shortcuts', null, { items: [] })).status, 401);
    const st = (await P('GET', '', 'stranger@example.org')).body;
    assert.equal(st.signed_in, false, 'a valid sign-in alone is not enough'); assert.equal(st.not_invited, 'stranger@example.org'); assert.equal(st.profile, undefined);
    assert.equal((await ctx.profile('GET', '', { cookie: keys.forge(M1) })).body.signed_in, false, 'forged cookie refused');
    r = await P('GET', '', M1); assert.equal(r.body.signed_in, true); assert.equal(r.body.profile.display_name, 'Member One');
    assert.deepEqual(r.body.profile.shortcuts, []); assert.match(r.headers.get('set-cookie') || '', /mv_si=1/);
    assert.equal((await ctx.profile('GET', '', { token: keys.sign(M1) })).body.signed_in, true, 'the Access header works too');
    const good = [{ label: 'Comparator', href: '/explorer/comparator/' }, { label: 'Rain map', href: '/investigate/rain-pockets/#map' }];
    r = await P('PUT', 'shortcuts', M1, { items: good }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.profile.shortcuts, good);
    for (const href of ['https://evil.example/', '//evil.example/x', 'javascript:alert(1)', '/api/profile', 'relative/path', '/a\\b'])
      assert.equal((await P('PUT', 'shortcuts', M1, { items: [{ label: 'x', href }] })).status, 400, href);
    assert.equal((await P('PUT', 'shortcuts', M1, { items: [{ label: '', href: '/' }] })).status, 400, 'empty name');
    assert.equal((await P('PUT', 'shortcuts', M1, { items: Array.from({ length: 13 }, (_, i) => ({ label: 'n' + i, href: '/' })) })).status, 400, 'too many');
    assert.equal((await P('PUT', 'shortcuts', M1, { items: [] }, { origin: 'https://evil.example' })).status, 403, 'cross-origin refused');
    assert.deepEqual((await P('GET', '', M1)).body.profile.shortcuts, good, 'refused saves change nothing');
    assert.equal((await P('PUT', '', M1, { display_name: 'M. One', inat_login: '@mycogeeky' })).body.profile.inat_login, 'mycogeeky');
    assert.equal((await P('PUT', '', M1, { inat_login: 'not a username!' })).status, 400);
    assert.deepEqual((await P('GET', '', R2)).body.profile.shortcuts, [], 'each person has their own bar');
    const id = (await as(OWNER, 'GET', 'members')).body.members.find(x => x.email === M1).id;
    await as(OWNER, 'POST', `members/${id}/active`, { enabled: false });
    assert.equal((await P('GET', '', M1)).body.signed_in, false, 'deactivated: no profile');
    await as(OWNER, 'POST', `members/${id}/active`, { enabled: true });
    assert.deepEqual((await P('GET', '', M1)).body.profile.shortcuts, good, 'reactivated: shortcuts kept');
    assert.equal((await P('DELETE', '', M1)).status, 200);
    r = await P('GET', '', M1); assert.deepEqual(r.body.profile.shortcuts, [], 'after deleting, a fresh profile starts empty'); assert.equal(r.body.profile.inat_login, '');
  });
}
