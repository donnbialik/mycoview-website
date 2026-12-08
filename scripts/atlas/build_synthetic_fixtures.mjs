// Builds tests/fixtures/atlas/synthetic/cases.json: made-up cases for situations with no real example (Atlas Phase 1).
// Deterministic: every sequence is the comparator's 640-base test sequence (tests/fixtures/its-bin-comparator/
// core-expected.json, "base") with substitutions at seeded positions inside ITS1 (30-250) and ITS2 (420-595), away
// from the region anchors. Only transitions, never next to the base they create, so homopolymer rules and
// alignment choices cannot change a count. Positions are not reused within a case.
// Usage: node scripts/atlas/build_synthetic_fixtures.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const BASE = JSON.parse(readFileSync(new URL('tests/fixtures/its-bin-comparator/core-expected.json', root), 'utf8')).fixtures.base;
const TS = { A: 'G', G: 'A', C: 'T', T: 'C' };

let seed = 20261208;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
const used = new Set();
// n fresh positions, never reused within a case (cases call fresh() first), so every set of changes is independent
const fresh = () => used.clear();
function sites(n) {
  const out = [];
  while (out.length < n) {
    const p = rand() < 0.5 ? 30 + Math.floor(rand() * 221) : 420 + Math.floor(rand() * 176);
    if (used.has(p) || used.has(p - 1) || used.has(p + 1)) continue;
    const b = BASE[p], nb = TS[b];
    if (!nb || BASE[p - 1] === nb || BASE[p + 1] === nb) continue;
    used.add(p); out.push(p);
  }
  return out.sort((a, b) => a - b);
}
const apply = (seq, ps, code) => { const s = seq.split(''); for (const p of ps) s[p] = code ? code(s[p], p) : TS[s[p]]; return s.join(''); };
const diff = (a, b) => [...a].filter((c, i) => c !== b[i]).length;

const cases = [];

fresh();
// S1 Authentic, technically clean type whose variant is uncommon in the sample (brief fixture 6)
{
  const alpha = apply(BASE, sites(2)), typeExtra = sites(3), beta = apply(BASE, sites(26));
  const typeSeq = apply(alpha, typeExtra);
  const seqs = [];
  for (let i = 1; i <= 8; i++) seqs.push({ label: `alpha-${i}`, group: 'Synthia alpha', specimen: `SA${i}`, seq: alpha });
  seqs.push({ label: 'alpha-holotype', group: 'Synthia alpha', specimen: 'SA-HOLO', type: 'holotype', seq: typeSeq });
  for (let i = 1; i <= 5; i++) seqs.push({ label: `beta-${i}`, group: 'Synthia beta', specimen: `SB${i}`, seq: beta });
  cases.push({ id: 'type-uncommon-variant', brief_fixture: 6, purpose: 'Name anchoring and representativeness must be reported apart: the holotype is authentic and clean, but its variant is carried by 1 of 9 sampled specimens and sits 3 differences from all the others.',
    seqs, expected: { type_variant_sample_frequency: [1, 9], type_to_sample_differences: 3, alpha_beta_differences: diff(alpha, beta),
      comparator_verdict_alpha_vs_beta: 'separates',
      pending: ['Report the type variant as uncommon in the sample (1 of 9) separately from type authenticity', 'Never classify by nearest type: a query identical to the common alpha variant is 3 differences from the holotype'] } });
}

fresh();
// S2 Missing sister species: the gap widens when a close relative is not sampled (DESIGN 3.2)
{
  const A = apply(BASE, sites(1)), aVar = apply(A, sites(1)), B = apply(A, sites(4)), C = apply(BASE, sites(25));
  const seqs = [];
  for (let i = 1; i <= 5; i++) seqs.push({ label: `A-${i}`, group: 'Synthia prima', specimen: `P${i}`, seq: i <= 3 ? A : aVar });
  for (let i = 1; i <= 5; i++) seqs.push({ label: `B-${i}`, group: 'Synthia secunda', specimen: `S${i}`, seq: B });
  for (let i = 1; i <= 5; i++) seqs.push({ label: `C-${i}`, group: 'Synthia tertia', specimen: `T${i}`, seq: C });
  cases.push({ id: 'missing-sister', brief_fixture: null, purpose: 'With its sister species (S. secunda) sampled, S. prima has a narrow barcode gap; leave the sister out and the gap looks wide. The output must say which close relatives are missing.',
    seqs, expected: { prima_within_max_differences: 1, prima_to_secunda_min_differences: 4, prima_to_tertia_min_differences: diff(A, C),
      pending: ['Flag reference incompleteness when a known close relative is absent from the reference set'] } });
}

fresh();
// S3 A consensus that merged two ITS copies of one specimen (brief fixture 9; DESIGN 3, item 8)
{
  const v1 = apply(BASE, sites(1)), split = sites(4), v2 = apply(v1, split);
  const IUPAC2 = { AG: 'R', GA: 'R', CT: 'Y', TC: 'Y' };
  const consensus = apply(v1, split, (c, p) => IUPAC2[v1[p] + v2[p]]);
  const seqs = [
    { label: 'X1-copy-a', group: 'Synthia quarta', specimen: 'X1', variant: 'a', seq: v1 },
    { label: 'X1-copy-b', group: 'Synthia quarta', specimen: 'X1', variant: 'b', seq: v2 },
    { label: 'X1-consensus', group: 'Synthia quarta', specimen: 'X1', variant: 'consensus', seq: consensus },
  ];
  cases.push({ id: 'merged-consensus', brief_fixture: 9, purpose: 'One specimen, two ITS copies 4 differences apart, and a consensus that carries ambiguity codes where they differ. The three records are one specimen.',
    seqs, expected: { copy_a_vs_copy_b_differences: 4, consensus_ambiguity_codes: 4, consensus_vs_each_copy_differences_compatible: 0,
      pending: ['Keep the three records linked as one specimen in every count (not three collections)', 'Say that a consensus can hide variation between copies'] } });
}

// S4 Tied threshold optima in separate ranges (assessment format, results.threshold.intervals)
cases.push({ id: 'disjoint-optima', brief_fixture: null, purpose: 'The best thresholds fall in two separate ranges with worse thresholds between; reporting one range from the lowest to the highest would claim thresholds that are not optimal.',
  pairs: [[0.001, true], [0.004, true], [0.012, true], [0.010, false], [0.020, false], [0.030, false]],
  expected: { errors: 1, between_at_or_below: 0, within_above: 1, intervals: [[0.004, 0.0099], [0.012, 0.0199]], rule: '<=', step: 0.0001 } });

fresh();
// S5 Same data, different label grades (DESIGN 4)
{
  const g1 = apply(BASE, sites(1)), g2 = apply(BASE, sites(20));
  const seqs = [];
  for (let i = 1; i <= 5; i++) seqs.push({ label: `K-${i}`, group: 'Synthia kappa', specimen: `K${i}`, seq: g1 });
  for (let i = 1; i <= 5; i++) seqs.push({ label: `L-${i}`, group: 'Synthia lambda', specimen: `L${i}`, seq: g2 });
  cases.push({ id: 'label-grade-change', brief_fixture: 4, purpose: 'The same clear separation reads as independent validation only when the labels were set without ITS (grade a); with ITS-derived labels (grade d) it is retrospective concordance.',
    seqs, expected: { wording: { a: 'independent validation', b: 'partly independent corroboration', c: 'retrospective concordance', d: 'retrospective concordance' } } });
}

fresh();
// S6 Two groups said to be reproductively compatible, sharing one ITS haplotype (brief fixture 13)
{
  const h = apply(BASE, sites(2));
  const seqs = [];
  for (let i = 1; i <= 4; i++) seqs.push({ label: `M-${i}`, group: 'Synthia mu', specimen: `M${i}`, seq: h });
  for (let i = 1; i <= 4; i++) seqs.push({ label: `N-${i}`, group: 'Synthia nu', specimen: `N${i}`, seq: h });
  cases.push({ id: 'reproductive-claim', brief_fixture: 13, purpose: 'Identical ITS plus a reported mating-compatibility claim is still not evidence of one species, of hybrids or of ancestry; no automated conclusion.',
    seqs, claim: 'A crossing study reports that M and N isolates mate.',
    expected: { shared_barcode: true, forbidden_phrases: ['same species', 'hybrid confirmed'],
      comparator_verdict: 'conspecific',
      comparator_must_not_say: ['merging is worth considering', 'they are the same species', 'confirmed species', 'hybrid confirmed', 'hybrid'] } });
}

fresh();
// S7 A query from a species absent from the references (brief fixture 14)
{
  const refs = [apply(BASE, sites(3)), apply(BASE, sites(3)), apply(BASE, sites(3))];
  const query = apply(BASE, sites(30));
  const seqs = refs.flatMap((r, k) => [1, 2, 3].map(i => ({ label: `R${k}-${i}`, group: ['Synthia rho', 'Synthia sigma', 'Synthia tau'][k], specimen: `R${k}${i}`, seq: r })));
  seqs.push({ label: 'query', group: 'query', specimen: 'Q1', seq: query });
  cases.push({ id: 'out-of-reference', brief_fixture: 14, purpose: 'The query is far from every reference; the honest answer is "out of reference", not its nearest name.',
    seqs, expected: { query_min_differences_to_any_reference: Math.min(...refs.map(r => diff(r, query))), contract_outcome: 'out of reference',
      pending: ['Offer an out-of-reference outcome in the comparator and placement tools instead of the nearest name'] } });
}

const out = { generator: 'scripts/atlas/build_synthetic_fixtures.mjs', seed: 20261208, base: 'tests/fixtures/its-bin-comparator/core-expected.json fixtures.base (640 bases)', cases };
mkdirSync(new URL('tests/fixtures/atlas/synthetic/', root), { recursive: true });
writeFileSync(new URL('tests/fixtures/atlas/synthetic/cases.json', root), JSON.stringify(out, null, 1) + '\n');
console.log(cases.map(c => c.id).join(', '));
