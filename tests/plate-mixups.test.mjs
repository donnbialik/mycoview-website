// Plate Tagger mix-up search. Run: node --test tests/plate-mixups.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/investigate/plate-tagger/mixups.js';
const M = globalThis.MVMixups;
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const dna = n => Array.from({ length: n }, () => 'ACGT'[Math.floor(rnd() * 4)]).join('');
const A = dna(650), B = dna(650);
const swapBase = (s, ...at) => at.reduce((t, i) => t.slice(0, i) + (t[i] === 'A' ? 'C' : 'A') + t.slice(i + 1), s);

test('identity over the shared part', () => {
  assert.equal(M.identity(A, A).pct, 100);
  const r = M.identity(A.slice(60, 600), swapBase(A, 100, 300)); assert.equal(r.diffs, 2); assert.equal(r.overlap, 540);
  assert.equal(M.identity(A.slice(0, 300) + A.slice(301), A).diffs, 1, 'a single-base gap is one difference');
});
test('differences are listed in words, and run lengths and ambiguity codes are recognised', () => {
  const pre = dna(200) + 'T', post = 'A' + dna(200), d = (x, y) => { const r = M.identity(x, y); return [M.describe(r.changes), M.noiseOnly(r.changes), r.diffs]; };
  assert.deepEqual(d(pre + 'GGGG' + post, pre + 'GGGGG' + post).slice(1), [true, 1]); assert.match(d(pre + 'GGGG' + post, pre + 'GGGGG' + post)[0][0], /a run of 4 Gs here, 5 there/);
  const two = d(pre + 'GGGG' + post, pre + 'GGGGGG' + post); assert.equal(two[0].length, 1); assert.match(two[0][0], /4 Gs here, 6 there/);
  assert.deepEqual(d(pre + 'R' + post, pre + 'A' + post).slice(0, 2), [['base 202: R here, A there (ambiguous base)'], true]);
  assert.deepEqual(d(pre + 'C' + post, pre + 'G' + post).slice(0, 2), [['base 202: C here, G there'], false]);
  assert.equal(M.noiseOnly([]), false);
});
test('matches find the source, either strand, and nothing unrelated', () => {
  const pool = [{ obs: 'a', seq: A }, { obs: 'b', seq: B }, { obs: 'c', seq: swapBase(A, 50, 200, 400) }];
  assert.deepEqual(M.matches(A, pool).map(h => h.obs), ['a', 'c']);
  assert.deepEqual(M.matches(M.revcomp(A.slice(40)), pool).map(h => h.obs), ['a', 'c']);
  assert.deepEqual(M.matches(dna(650), pool), []);
  assert.deepEqual(M.matches(A, [{ obs: 'far', seq: swapBase(A, ...Array.from({ length: 20 }, (_, i) => 20 + i * 30)) }]), [], '3% apart is not a match');
});
test('wells: names, numbers and MycoMap links', () => {
  const n = (w, o) => { const p = M.parseWell(w, o); return p && M.wellName(p); };
  assert.equal(n('14'), 'F02'); assert.equal(n('47'), 'G06'); assert.equal(n('65'), 'A09'); assert.equal(n('14', 'row'), 'B02');
  assert.equal(n('f2'), 'F02'); assert.equal(n('H12'), 'H12'); assert.equal(n('96'), 'H12'); for (const bad of ['0', '97', 'I1', 'A13', '', null]) assert.equal(n(bad), null);
  assert.equal(M.linkWell('https://mycomap.com/genetics/blast-search/a09-inat391572625-1v1-ric100-r665226/'), 'A09');
  assert.equal(M.linkWell('https://mycomap.com/genetics/blast-search/f06merged-inat406887502-1v1/'), 'F06');
  assert.equal(M.linkWell('https://mycomap.com/genetics/blast-search/nama_02_05_28_e4-nama/'), '');
  assert.deepEqual(M.numberOrder([['2', 'B01'], ['9', 'A02'], ['1', 'A01']]), { order: 'column', known: true });
  assert.deepEqual(M.numberOrder([['2', 'A02'], ['13', 'B01']]), { order: 'row', known: true });
  assert.deepEqual(M.numberOrder([['14', '']]), { order: 'column', known: false });
});
test('distance between wells', () => {
  const d = (a, b) => M.apart(M.parseWell(a), M.parseWell(b));
  assert.equal(d('F02', 'G02').text, 'the very next sample'); assert.equal(d('A02', 'H01').text, 'the sample just before'); assert.equal(d('F02', 'F03').text, 'touching wells');
  assert.equal(d('F02', 'A09').text, 'not next to it: strip 2, place 6 and strip 9, place 1'); assert.ok(!d('F02', 'A09').near);
  assert.equal(d('A1', 'A3').text, 'the same place on another strip (strips 1 and 3)'); assert.equal(d('B02', 'G02').text, 'where it would be if the strip were turned end for end'); assert.equal(d('A02', 'C02').text, 'on the same strip, 2 places apart');
});
test('verdicts', () => {
  const s = { genus: 'Agaricus', its: false };
  assert.equal(M.verdict(s, { genus: 'Pholiota', first: 'Pholiota', its: true }), 'carry');
  assert.equal(M.verdict(s, { genus: 'Pholiota', first: 'Agaricus', its: true }), 'recheck');
  assert.equal(M.verdict(s, { genus: 'Pholiota', its: false }), 'maybe');
  assert.equal(M.verdict(s, { genus: 'Pholiota', its: false, seqGenus: ['Agaricus'] }), 'swap');
  assert.equal(M.verdict(s, { genus: 'Agaricus', its: true }), 'agrees');
  assert.equal(M.genus("Entoloma sp. 'LA02'"), 'Entoloma'); assert.equal(M.genus('Fungi'), ''); assert.equal(M.genus('Agaricales'), ''); assert.equal(M.genus('Psathyrellaceae'), '');
});
