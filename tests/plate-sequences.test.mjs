// Plate Tagger sequence status and its MycoMap relay. Run: node --test tests/plate-sequences.test.mjs
// MycoMap answers here are made up, in the shape MycoMap's own public client reads (see src/lib/mycomap-relay.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIds, handle } from '../src/lib/mycomap-relay.js';
import '../public/investigate/plate-tagger/sequence-status.js';
const { readInat, classify, isSequence, best, STATES } = globalThis.MVPlateSeq;

const SEQ = 'GTCGTAACAAGGTTTCCGTAGGTGAACCTGCGGAAGGATCATTATCTAATCTGTGAGGTG';
const get = (q, headers = {}) => ({ request: new Request('https://mycoview.com/api/mycomap/sequences' + q, { headers }) });
const answers = (body, status = 200, headers) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });

test('only observation numbers are accepted', () => {
  assert.deepEqual(parseIds('5, 3,5'), ['3', '5']);
  for (const bad of ['', null, 'inat:5', '5&ids=2', '-1', '0', '5,', '1234567890123', Array.from({ length: 101 }, (_, i) => i + 1).join(',')]) assert.equal(parseIds(bad), null, String(bad));
});

test('relay asks for the right address and returns only what the page needs', async () => {
  let asked;
  const r = await handle(get('?inat=2,1,3'), async (u) => { asked = u; return new Response(JSON.stringify({ sequences: [
    { id: '11', inatObservationId: 1, scientificName: ' Russula mariae ', validationStatus: 'verified', flags: [], sequence: SEQ + SEQ, validatedByName: 'Somebody', latitude: 41.1 },
    { id: 12, inatObservationId: '2', validationStatus: 'not_assessed', validated: false, flags: ['low'], approvalStatus: 'trash' },
    { id: 13, inatObservationId: 999, validationStatus: 'verified' }] })); });
  assert.equal(asked, 'https://mycomap.org/api/mycomap/sequences/batch?observations=inat:1,inat:2,inat:3');
  const text = await r.text(), j = JSON.parse(text);
  assert.deepEqual(j.observations, { 1: [{ id: '11', name: 'Russula mariae', standing: 'validated', flags: [], bases: SEQ + SEQ, trashed: false }], 2: [{ id: '12', name: null, standing: 'not-assessed', flags: ['low'], bases: null, trashed: true }], 3: [] });
  assert.ok(!/Somebody|41\.1/.test(text));
});

test('a failed or unreadable answer is an error, never "no sequence"', async () => {
  for (const f of [answers('<html>', 200), answers({}, 200), answers({ sequences: null }), answers({ sequences: [] }, 500), answers('', 302), async () => { throw new Error('down'); }])
    assert.equal((await handle(get('?inat=1'), f)).status, 502);
  const r = await handle(get('?inat=1'), answers('', 429, { 'retry-after': '60' }));
  assert.equal(r.status, 429); assert.equal(r.headers.get('retry-after'), '60'); assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await handle(get('?inat=1', { 'Sec-Fetch-Site': 'cross-site' }), answers({ sequences: [] }))).status, 403);
  assert.equal((await handle(get('?inat=x'), answers({ sequences: [] }))).status, 400);
});

test('a sequence’s own standing decides, then its record’s', async () => {
  const of = async (own, validated) => (await (await handle(get('?inat=1'), answers({ sequences: [{ id: 1, inatObservationId: 1, validationStatus: own, validated }] }))).json()).observations[1][0].standing;
  assert.equal(await of('verified', false), 'validated'); assert.equal(await of('not_assessed', true), 'validated');
  assert.equal(await of('rejected', true), 'rejected'); assert.equal(await of(null, false), 'not-assessed');
});

test('what counts as an ITS sequence on iNaturalist', () => {
  const o = (...f) => readInat({ taxon: { name: 'Mycena' }, ofvs: f.map(([name, value]) => ({ name, value })) });
  assert.ok(o(['DNA Barcode ITS', SEQ]).its);
  assert.ok(o(['DNA Barcode ITS', '>MG 123\n' + SEQ.replace(/(.{10})/g, '$1 ')]).its);
  assert.ok(!o(['MycoMap BLAST Results', 'https://mycomap.com/genetics/blast-search/g03-inat409070832-']).its);
  const pending = o(['DNA Barcode ITS', 'pending']); assert.ok(!pending.its && pending.unreadable);
  const lsu = o(['DNA Barcode LSU', SEQ]); assert.ok(!lsu.its); assert.deepEqual(lsu.other, ['LSU']);
  assert.ok(!isSequence('') && !isSequence(null));
});

test('status for each combination', () => {
  const on = { found: true, its: true }, off = { found: true, its: false }, gone = { found: false, its: false };
  const r = (standing, trashed = false) => ({ standing, trashed });
  for (const [inat, mm, want] of [
    [on, null, 'inat'], [on, [r('rejected')], 'inat'], [off, null, 'unknown'], [off, [], 'none'],
    [off, [r('not-assessed')], 'waiting'], [off, [r('not-assessed'), r('validated')], 'validated'],
    [off, [r('rejected')], 'rejected'], [off, [r('validated', true)], 'rejected'], [off, [r('rejected'), r('not-assessed')], 'waiting'],
    [gone, [], 'missing'], [gone, null, 'missing'], [gone, [r('not-assessed')], 'waiting'],
  ]) assert.equal(classify(inat, mm), want, JSON.stringify([inat, mm]));
  assert.equal(best([r('rejected'), r('validated')]).standing, 'validated');
  assert.ok(Object.values(STATES).every(s => s.label && s.help));
});
