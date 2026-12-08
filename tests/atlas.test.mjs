// Atlas Phase 1 tests: label-provenance/1, atlas-assessment/1 (draft) and the Parmelina parity fixture.
// Run: npm run test:atlas
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gradeFromLoci, weakestGrade, mayClaimIndependentValidation, validateLabel, linkedTo } from '../explorer/contract/provenance.js';
import { validateAssessment } from '../explorer/contract/atlas-assessment.js';

const FX = new URL('./fixtures/atlas/empirical/parmelina/', import.meta.url);
const read = f => readFileSync(new URL(f, FX), 'utf8');
// Minimal RFC 4180 reader (quoted fields may hold commas and doubled quotes).
function splitRow(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}
const csv = text => { const [h, ...rows] = text.trim().split(/\r?\n/); const k = splitRow(h); return rows.map(r => Object.fromEntries(splitRow(r).map((v, i) => [k[i], v]))); };
const expected = JSON.parse(read('expected.json'));
const assessment = JSON.parse(read('assessment.json'));

// Cumulative-error search as in the authors' 09_barcodegap.R; returns every tied optimum, not only the first.
function optimise(pairs, sameKey, rule = '<=') {
  const ths = []; for (let i = 0; i <= 600; i++) ths.push(Math.round(i) / 10000);
  const inter = pairs.filter(p => !p[sameKey]).map(p => p.d), intra = pairs.filter(p => p[sameKey]).map(p => p.d);
  const E = ths.map(t => { const a = inter.filter(d => (rule === '<=' ? d <= t : d < t)).length, b = intra.filter(d => (rule === '<=' ? d > t : d >= t)).length; return [a + b, a, b]; });
  const best = Math.min(...E.map(e => e[0])), tied = E.map((e, k) => e[0] === best ? k : -1).filter(k => k >= 0);
  const intervals = []; let start = tied[0];
  for (let i = 0; i < tied.length; i++) if (i === tied.length - 1 || tied[i + 1] !== tied[i] + 1) { intervals.push([ths[start], ths[tied[i]]]); start = tied[i + 1]; }
  return { errors: best, between_at_or_below: E[tied[0]][1], within_above: E[tied[0]][2], low: ths[tied[0]], high: ths[tied.at(-1)], intervals };
}
const AGG = new Set(expected.method.aggregate);
function pairsFrom(rows, col) {
  return rows.map(r => ({ d: +r[col], sp: r.s1 === r.s2, sub: r.g1 === r.g2, agg: AGG.has(r.s1) && AGG.has(r.s2), s1: r.s1, s2: r.s2, g1: r.g1, g2: r.g2 }));
}

test('provenance: grades from loci, with ITS and LSU linked', () => {
  assert.deepEqual(linkedTo('its').includes('LSU'), true);
  assert.equal(gradeFromLoci('ITS', ['morphology', 'TEF1']), 'a');
  assert.equal(gradeFromLoci('ITS', ['ITS', 'RPB2', 'TEF1']), 'b');
  assert.equal(gradeFromLoci('ITS', ['ITS', 'LSU']), 'd', 'LSU is linked to ITS, so ITS+LSU is not independent');
  assert.equal(gradeFromLoci('ITS', ['RPB2', 'ITS'], { settledByMarker: true }), 'c');
  assert.equal(gradeFromLoci('ITS', null), 'unknown');
});

test('provenance: weakest grade governs claims', () => {
  assert.equal(weakestGrade(['a', 'b']), 'b');
  assert.equal(weakestGrade(['a', 'x']), 'unknown');
  assert.equal(weakestGrade([]), 'unknown');
  assert.equal(mayClaimIndependentValidation(['a', 'a']), true);
  assert.equal(mayClaimIndependentValidation(['a', 'c']), false);
});

test('provenance: label records are internally consistent', () => {
  assert.deepEqual(validateLabel({ name: 'X', source: 'type', grade: 'a', marker_contributed: 'no' }), []);
  assert.ok(validateLabel({ name: 'X', source: 'type', grade: 'a', marker_contributed: 'yes' }).length);
  assert.ok(validateLabel({ name: 'X', source: 'sequence_derived', grade: 'b', marker_contributed: 'yes' }).length);
  assert.ok(validateLabel({ name: 'X', source: 'guess', grade: 'b', marker_contributed: 'yes' }).length);
});

test('assessment: the Parmelina example validates', () => {
  assert.deepEqual(validateAssessment(assessment), []);
});

test('assessment: guardrails refuse overclaiming', () => {
  const clone = () => JSON.parse(JSON.stringify(assessment));
  let a = clone(); a.results.agreement_wording = 'independent validation';
  assert.ok(validateAssessment(a).some(m => /agreement_wording/.test(m)));
  a = clone(); a.summary += ' This is independent validation of ITS.';
  assert.ok(validateAssessment(a).some(m => /independent validation/.test(m)));
  a = clone(); a.summary += ' These are the same species.';
  assert.ok(validateAssessment(a).some(m => /same species/.test(m)));
  a = clone(); delete a.results.threshold.high;
  assert.ok(validateAssessment(a).some(m => /interval/.test(m)), 'a single-point threshold is refused');
  a = clone(); a.results.threshold.descriptive = false;
  assert.ok(validateAssessment(a).some(m => /descriptive/.test(m)));
  a = clone(); a.status = 'reviewed';
  assert.ok(validateAssessment(a).some(m => /two reviewers/.test(m)));
  a = clone(); a.scope.defined_by = 'marker-derived exploratory group';
  assert.ok(validateAssessment(a).some(m => /derived from the marker/.test(m)));
  a = clone(); delete a.scope.completeness;
  assert.ok(validateAssessment(a).some(m => /completeness/.test(m)));
  a = clone(); a.results.unestimable_labels = undefined;
  assert.ok(validateAssessment(a).some(m => /unestimable_labels/.test(m)));
});

test('assessment: an all-grade-a treatment may claim independent validation', () => {
  const a = JSON.parse(JSON.stringify(assessment));
  a.treatment.labels = a.treatment.labels.map(l => ({ ...l, grade: 'a', marker_contributed: 'no' }));
  a.results.agreement_wording = 'independent validation';
  assert.deepEqual(validateAssessment(a), []);
});

test('Parmelina fixture: files match the hashes in SOURCE.md', () => {
  const src = read('SOURCE.md');
  for (const f of ['ParmelinaDataMatrixHaplotype2025BP.fas', 'haplotype_assignment.csv', 'specimen_assignment.csv', 'pairwise_tn93_deposited.csv', 'gtrG6_params.json', 'pairwise_gtrG6_recomputed.csv']) {
    const h = createHash('sha256').update(readFileSync(new URL(f, FX))).digest('hex');
    assert.ok(src.includes(h), `${f} hash ${h} not recorded in SOURCE.md`);
  }
});

test('Parmelina fixture: counts and label structure', () => {
  const hap = csv(read('haplotype_assignment.csv')), spec = csv(read('specimen_assignment.csv'));
  const rows = csv(read('pairwise_gtrG6_recomputed.csv'));
  assert.equal(hap.length, expected.counts.haplotypes);
  assert.equal(spec.length, expected.counts.sequences);
  assert.equal(rows.length, expected.counts.pairs);
  assert.equal(rows.filter(r => !(AGG.has(r.s1) && AGG.has(r.s2))).length, expected.counts.pairs_aggregate_excluded);
  const sp = new Map(); for (const s of spec) { if (!sp.has(s.haplotype)) sp.set(s.haplotype, new Set()); sp.get(s.haplotype).add(s.species); }
  assert.equal([...sp.values()].filter(v => v.size > 1).length, expected.labels.haplotypes_with_more_than_one_species);
});

for (const [model, col] of [['gtrG6', 'd_gtrG6_pairwise'], ['tn93_deposited', 'd_tn93_deposited']]) {
  test(`Parmelina fixture: published threshold analysis under ${model}`, () => {
    const E = expected[model], all = pairsFrom(csv(read('pairwise_gtrG6_recomputed.csv')), col), noagg = all.filter(p => !p.agg);
    const pick = o => ({ errors: o.errors, between_at_or_below: o.between_at_or_below, within_above: o.within_above, low: o.low, high: o.high });
    const opt = (P, k) => pick(optimise(P, k));
    const exp = k => pick(E[k]);
    assert.deepEqual(opt(all, 'sp'), exp('species'));
    assert.deepEqual(opt(all, 'sub'), exp('subclade'));
    assert.deepEqual(opt(noagg, 'sp'), exp('noagg_species'));
    assert.deepEqual(opt(noagg, 'sub'), exp('noagg_subclade'));
    assert.equal(optimise(noagg, 'sub').intervals.length, 1, 'the Parmelina plateau is one range');
    const f = E['fixed_0.015_species'];
    assert.equal(all.filter(p => !p.sp && p.d < 0.015).length, f.between_below);
    assert.equal(all.filter(p => p.sp && p.d > 0.015).length, f.within_above);
    if (E.species.published) assert.equal(E.species.errors, E.species.published.errors);
  });
}

test('Parmelina fixture: the 8 residual errors are all P. atricha E1 vs E2', () => {
  const noagg = pairsFrom(csv(read('pairwise_gtrG6_recomputed.csv')), 'd_gtrG6_pairwise').filter(p => !p.agg);
  const t = expected.gtrG6.noagg_species.low, bad = noagg.filter(p => p.sp && p.d > t);
  assert.equal(bad.length, 8);
  assert.ok(bad.every(p => p.s1 === 'P. atricha' && new Set([p.g1, p.g2]).size === 2));
});

test('Parmelina fixture: GTR zero-distance pairs, and how far TN93 differs', () => {
  const rows = csv(read('pairwise_gtrG6_recomputed.csv')), E = expected.gtrG6;
  const zero = rows.filter(r => +r.d_gtrG6_pairwise < E.zero_threshold);
  assert.equal(zero.length, E.zero_distance_pairs);
  assert.equal(zero.filter(r => r.s1 !== r.s2).length, E.zero_distance_pairs_between_species);
  const g = rows.map(r => +r.d_gtrG6_pairwise), t = rows.map(r => +r.d_tn93_deposited), n = g.length;
  const mg = g.reduce((a, b) => a + b) / n, mt = t.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0, syy = 0, mx = 0;
  for (let i = 0; i < n; i++) { sxy += (g[i] - mg) * (t[i] - mt); sxx += (g[i] - mg) ** 2; syy += (t[i] - mt) ** 2; mx = Math.max(mx, Math.abs(g[i] - t[i])); }
  assert.ok(sxy / Math.sqrt(sxx * syy) > expected.gtr_vs_tn93.min_correlation);
  assert.ok(mx >= expected.gtr_vs_tn93.max_abs_difference_at_least);
});

// ---- Hebeloma subsect. Denudata (Eberhardt et al. 2015) -------------------------------------------------------
const HX = new URL('./fixtures/atlas/empirical/hebeloma/', import.meta.url);
const hread = f => readFileSync(new URL(f, HX), 'utf8');
const hexp = JSON.parse(hread('expected.json'));
const hrec = csv(hread('records.csv'));
const hseq = (() => { const m = new Map(); let k = null; for (const l of hread('sequences.fasta').split(/\r?\n/)) { if (l.startsWith('>')) { k = l.slice(1).trim(); m.set(k, ''); } else if (k) m.set(k, m.get(k) + l.trim()); } return m; })();

test('Hebeloma fixture: files match the hashes in SOURCE.md', () => {
  const src = hread('SOURCE.md');
  for (const f of ['sequences.fasta', 'records.csv']) {
    const h = createHash('sha256').update(readFileSync(new URL(f, HX))).digest('hex');
    assert.ok(src.includes(h), `${f} hash ${h} not recorded in SOURCE.md`);
  }
});

test('Hebeloma fixture: counts, grades, types and singletons', () => {
  assert.equal(hrec.length, hexp.counts.records);
  assert.equal(hseq.size, hexp.counts.records);
  assert.equal(new Set(hrec.map(r => r.label)).size, hexp.counts.labels);
  assert.equal(hrec.filter(r => r.type_material).length, hexp.counts.type_records);
  assert.equal(hrec.filter(r => r.label_change).length, hexp.counts.label_changes);
  assert.ok(hrec.every(r => r.label_grade === hexp.label_grade));
  const n = new Map(); for (const r of hrec) n.set(r.label, (n.get(r.label) || 0) + 1);
  assert.deepEqual([...n].filter(([, c]) => c === 1).map(([l]) => l), hexp.singletons);
  for (const [acc, len] of Object.entries(hexp.partial_type_reads)) assert.equal(+hrec.find(r => r.accession === acc).length, len);
});

test('Hebeloma fixture: labels checked against the paper; none is listed under another species', () => {
  const E = hexp.paper_check, c = k => hrec.filter(r => r.paper_check === k).length;
  assert.equal(c('agrees'), E.agrees);
  assert.equal(c('no HJB number'), E['no HJB number']);
  assert.equal(c('not in the lists'), E['not in the lists']);
  assert.equal(hrec.filter(r => r.paper_check.startsWith('also cited under')).length, E['also cited under another species']);
  assert.equal(hrec.filter(r => r.paper_check.startsWith('listed under')).length, E['listed under another species']);
});

test('Hebeloma fixture: ITS genotype copies belong to one collection each', () => {
  const g = hrec.filter(r => r.its_genotype), E = hexp.genotype_copies;
  assert.equal(g.length, E.records);
  assert.equal(g.filter(r => r.its_genotype === 'a').length, E.a);
  const byVoucher = new Map(); for (const r of g) { if (!byVoucher.has(r.voucher)) byVoucher.set(r.voucher, []); byVoucher.get(r.voucher).push(r); }
  assert.equal([...byVoucher.values()].filter(v => v.length === 2 && new Set(v.map(r => r.its_genotype)).size === 2).length, E.collections_with_both);
  assert.ok([...byVoucher.values()].every(v => new Set(v.map(r => r.label)).size === 1), 'copies from one collection share one label');
  assert.deepEqual([...byVoucher].filter(([, v]) => v.length === 1).map(([k]) => k), [E.collection_with_a_only]);
});

test('Hebeloma fixture: shared barcodes between accepted species', () => {
  const lab = new Map(hrec.map(r => [r.accession, r.label]));
  const overlap = (x, y) => { let best = 0; for (const [a, b] of [[x, y], [y, x]]) { if (a.includes(b)) { best = Math.max(best, b.length); continue; } for (let p = a.indexOf(b.slice(0, 40)); p !== -1; p = a.indexOf(b.slice(0, 40), p + 1)) { const n = Math.min(a.length - p, b.length); if (a.slice(p, p + n) === b.slice(0, n)) best = Math.max(best, n); } } return best; };
  const acc = [...hseq.keys()], found = [];
  for (let i = 0; i < acc.length; i++) for (let j = i + 1; j < acc.length; j++)
    if (lab.get(acc[i]) !== lab.get(acc[j]) && overlap(hseq.get(acc[i]), hseq.get(acc[j])) >= 500) found.push([acc[i], acc[j]].sort());
  assert.deepEqual(found.sort(), hexp.shared_barcode.pairs.map(p => [...p].sort()).sort());
});

// ---- Synthetic cases (made up for situations with no real example) -----------------------------------------------
import vm from 'node:vm';
const SYN = JSON.parse(readFileSync(new URL('./fixtures/atlas/synthetic/cases.json', import.meta.url), 'utf8'));
const syn = id => SYN.cases.find(c => c.id === id);
const comparatorCore = (() => {
  const html = readFileSync(new URL('../public/investigate/its-bin-comparator/index.html', import.meta.url), 'utf8');
  const ctx = vm.createContext({});
  vm.runInContext(html.slice(html.indexOf('/*CORE-START*/'), html.indexOf('/*CORE-END*/')) + ';globalThis.C={align,compareAln};', ctx);
  return ctx.C;
})();
const differences = (x, y, ambMode = 'compatible') => { const C = comparatorCore, A = { work: x, wreg: null }, B = { work: y, wreg: null }, al = C.align(x, y); return C.compareAln(al.a, al.b, A, B, { ambMode, indelMode: 'events', ignoreHP: true }).d; };

test('synthetic fixtures: regenerating them gives the committed file', async () => {
  const { execFileSync } = await import('node:child_process');
  const before = readFileSync(new URL('./fixtures/atlas/synthetic/cases.json', import.meta.url), 'utf8');
  execFileSync(process.execPath, [new URL('../scripts/atlas/build_synthetic_fixtures.mjs', import.meta.url).pathname]);
  assert.equal(readFileSync(new URL('./fixtures/atlas/synthetic/cases.json', import.meta.url), 'utf8'), before);
});

test('synthetic: stated differences hold under the comparator\'s own counting', () => {
  const S1 = syn('type-uncommon-variant'), by = (c, f) => c.seqs.filter(f).map(x => x.seq);
  const typ = S1.seqs.find(x => x.type).seq, alpha = by(S1, x => x.group === 'Synthia alpha' && !x.type), beta = by(S1, x => x.group === 'Synthia beta');
  assert.equal(differences(typ, alpha[0]), S1.expected.type_to_sample_differences);
  assert.equal(differences(alpha[0], beta[0]), S1.expected.alpha_beta_differences);
  assert.deepEqual([S1.seqs.filter(x => x.group === 'Synthia alpha' && x.seq === typ).length, S1.seqs.filter(x => x.group === 'Synthia alpha').length], S1.expected.type_variant_sample_frequency);
  const S2 = syn('missing-sister'), g = n => by(S2, x => x.group === n), min = (A, B) => Math.min(...A.flatMap(a => B.map(b => differences(a, b))));
  assert.equal(Math.max(...g('Synthia prima').flatMap(a => g('Synthia prima').map(b => differences(a, b)))), S2.expected.prima_within_max_differences);
  assert.equal(min(g('Synthia prima'), g('Synthia secunda')), S2.expected.prima_to_secunda_min_differences);
  assert.equal(min(g('Synthia prima'), g('Synthia tertia')), S2.expected.prima_to_tertia_min_differences);
  const S7 = syn('out-of-reference'), q = S7.seqs.find(x => x.group === 'query').seq;
  assert.equal(Math.min(...S7.seqs.filter(x => x.group !== 'query').map(x => differences(q, x.seq))), S7.expected.query_min_differences_to_any_reference);
});

test('synthetic merged consensus: the copies differ, and the consensus matches each copy only because of its ambiguity codes', () => {
  const S = syn('merged-consensus'), v = k => S.seqs.find(x => x.variant === k).seq;
  assert.equal(differences(v('a'), v('b')), S.expected.copy_a_vs_copy_b_differences);
  assert.equal([...v('consensus')].filter(c => !'ACGT'.includes(c)).length, S.expected.consensus_ambiguity_codes);
  for (const k of ['a', 'b']) assert.equal(differences(v('consensus'), v(k)), S.expected.consensus_vs_each_copy_differences_compatible);
  assert.ok(differences(v('consensus'), v('a'), 'mismatch') > 0, 'counting ambiguity codes as differences exposes the merge');
  assert.equal(new Set(S.seqs.map(x => x.specimen)).size, 1, 'the three records are one specimen');
});

test('synthetic disjoint optima: the search reports two ranges and the assessment format records them', () => {
  const S = syn('disjoint-optima'), r = optimise(S.pairs.map(([d, same]) => ({ d, same })), 'same');
  assert.deepEqual(r.intervals, S.expected.intervals);
  assert.equal(r.errors, S.expected.errors);
  const a = JSON.parse(JSON.stringify(assessment));
  a.results.threshold = { low: r.low, high: r.high, intervals: r.intervals, step: S.expected.step, between_at_or_below: r.between_at_or_below, within_above: r.within_above, equality_rule: '<=', descriptive: true };
  assert.deepEqual(validateAssessment(a), []);
  const one = JSON.parse(JSON.stringify(a)); one.results.threshold.intervals = [[r.low, r.high]];
  assert.deepEqual(validateAssessment(one), [], 'the format cannot know the ranges are wrong; the search must report them');
  const bad = JSON.parse(JSON.stringify(a)); bad.results.threshold.intervals = [[0.004, 0.0099], [0.0100, 0.0199]];
  assert.ok(validateAssessment(bad).some(m => /one range/.test(m)), 'ranges one grid step apart are refused');
  const unordered = JSON.parse(JSON.stringify(a)); unordered.results.threshold.intervals = [[0.012, 0.0199], [0.004, 0.0099]];
  assert.ok(validateAssessment(unordered).length);
  const nostep = JSON.parse(JSON.stringify(a)); delete nostep.results.threshold.step;
  assert.ok(validateAssessment(nostep).some(m => /step/.test(m)));
});

test('synthetic label-grade change: the same separation earns different words', () => {
  const S = syn('label-grade-change');
  for (const [g, words] of Object.entries(S.expected.wording)) {
    const a = JSON.parse(JSON.stringify(assessment));
    a.treatment.labels = ['Synthia kappa', 'Synthia lambda'].map(name => ({ name, source: 'published', grade: g, marker_contributed: g === 'a' ? 'no' : 'yes' }));
    a.results.agreement_wording = words;
    assert.deepEqual(validateAssessment(a), [], `grade ${g}`);
    if (g !== 'a') { a.results.agreement_wording = 'independent validation'; assert.ok(validateAssessment(a).length, `grade ${g} cannot claim independent validation`); }
  }
});

test('synthetic reproductive claim: shared barcode, and no overclaiming wording passes the format', () => {
  const S = syn('reproductive-claim');
  assert.equal(new Set(S.seqs.map(x => x.seq)).size, 1, 'both groups carry one haplotype');
  for (const phrase of S.expected.forbidden_phrases) {
    const a = JSON.parse(JSON.stringify(assessment)); a.summary = `${S.claim} Therefore ${phrase}.`;
    assert.ok(validateAssessment(a).some(m => m.includes(phrase)), phrase);
  }
  const ok = JSON.parse(JSON.stringify(assessment)); ok.results.outcome = 'shared barcode';
  ok.summary = `${S.claim} ITS is identical between the groups; this does not establish conspecificity, hybridisation or ancestry.`;
  assert.deepEqual(validateAssessment(ok), []);
});

test('synthetic out of reference and type representativeness: the format has room for both', () => {
  const a = JSON.parse(JSON.stringify(assessment)); a.results.outcome = syn('out-of-reference').expected.contract_outcome;
  assert.deepEqual(validateAssessment(a), []);
  const S1 = syn('type-uncommon-variant'), t = JSON.parse(JSON.stringify(assessment));
  t.results.types = { anchoring: 'authenticated', representativeness: { sample_frequency: S1.expected.type_variant_sample_frequency } };
  assert.deepEqual(validateAssessment(t), []);
  t.results.types.type_score = 0.7; assert.ok(validateAssessment(t).some(m => /score/.test(m)));
  delete t.results.types.type_score; t.results.types.representativeness = { sample_frequency: [3, 2] }; assert.ok(validateAssessment(t).length);
});

// Behaviour no tool has yet. Each becomes a requirement for Phase 2; listed here so it cannot be forgotten.
for (const c of SYN.cases) for (const todo of (c.expected.pending || [])) test(`synthetic ${c.id}: ${todo}`, { todo: 'not implemented in any tool yet (Phase 2)' }, () => {});
