// Shared vocabulary: what a taxonomic label rests on, and how independent it is of the marker being tested.
// Contract `label-provenance/1`. Used by atlas-assessment/1 and intended for every MycoView tool (ITS Bin
// Comparator, Barcode Reliability Explorer, placement tool) so that a name can never silently support itself.
// Design: docs/atlas/DESIGN.md, sections 3 and 4. Approved 7 Dec 2026 (Phase 1, roadmap item 4).

export const PROVENANCE_CONTRACT = 'label-provenance/1';

// WHERE a label came from. Merges the placement tool's classes (src/mycoview_placement/provenance.py)
// with the Explorer's "name from sequence?" flag. A class says who assigned the name and on what material;
// it does not say whether the marker was involved (that is the grade below).
export const SOURCES = {
  type: 'DNA from the type that fixes the name (holotype, lectotype, neotype, epitype, their duplicates or ex-type cultures)',
  expert_vouchered: 'A specialist identified a kept specimen',
  published: 'Identified in a published study',
  expert_unvouchered: 'A specialist identified it, but no specimen was kept',
  sequence_derived: 'Named because its sequence matched another record',
  pipeline: 'Written by an automated tool (ours or anyone else\'s)',
  unknown: 'Not known yet',
};

// HOW INDEPENDENT the label is of the marker under test (decision of 7 Dec 2026: graded, not yes/no).
//   a  set without the marker: morphology, chemistry, ecology, or loci unlinked to it
//   b  set with multilocus evidence that includes the marker (or a locus linked to it, such as LSU for ITS)
//   c  the marker's own tree or distances settled some assignments (e.g. ambiguous specimens placed by ITS clade)
//   d  set from the marker alone
//   unknown  not yet established; treated like d for any claim of validation
export const GRADES = {
  a: 'Set without the marker',
  b: 'Multilocus evidence that includes the marker',
  c: 'Some assignments settled by the marker itself',
  d: 'Set from the marker alone',
  unknown: 'Independence not established',
};

// Loci in the nuclear ribosomal cistron are linked: evidence from one is not independent of another.
export const LINKED_LOCI = { ITS: ['ITS', 'ITS1', 'ITS2', '5.8S', 'LSU', 'SSU', 'IGS'] };
export function linkedTo(marker) {
  const m = String(marker || '').toUpperCase();
  for (const group of Object.values(LINKED_LOCI)) if (group.includes(m)) return group;
  return [m];
}

// A grade implied by the loci a label was based on, relative to the marker under test. `settledByMarker` marks
// labels where the marker decided some assignments (grade c), which the loci list alone cannot show.
export function gradeFromLoci(marker, loci, { settledByMarker = false } = {}) {
  if (!Array.isArray(loci)) return 'unknown';
  const linked = linkedTo(marker).map(s => s.toUpperCase());
  const L = loci.map(s => String(s).toUpperCase());
  const uses = L.some(l => linked.includes(l));
  if (settledByMarker) return 'c';
  if (!uses) return L.length ? 'a' : 'unknown';
  return L.every(l => linked.includes(l)) ? 'd' : 'b';
}

// Wording permitted for agreement between the marker and the labels, by the weakest grade among the labels used.
// Only grade a supports "independent validation"; b may speak of corroboration; c, d and unknown are concordance only.
export const AGREEMENT_WORDING = {
  a: 'independent validation',
  b: 'partly independent corroboration',
  c: 'retrospective concordance',
  d: 'retrospective concordance',
  unknown: 'retrospective concordance',
};
const ORDER = ['a', 'b', 'c', 'd', 'unknown'];
export function weakestGrade(grades) {
  let worst = 'a';
  for (const g of grades) { if (!ORDER.includes(g)) return 'unknown'; if (ORDER.indexOf(g) > ORDER.indexOf(worst)) worst = g; }
  return grades.length ? worst : 'unknown';
}
export const mayClaimIndependentValidation = grades => weakestGrade(grades) === 'a';

// One label record. `marker_contributed` is the plain yes/no/unknown behind the grade, kept for filtering.
export function validateLabel(l, w = 'label') {
  const e = [];
  if (!l || typeof l !== 'object') return [`${w}: must be an object`];
  if (typeof l.name !== 'string' || !l.name) e.push(`${w}: name is required`);
  if (!SOURCES[l.source]) e.push(`${w}: source must be one of ${Object.keys(SOURCES).join(', ')}`);
  if (!GRADES[l.grade]) e.push(`${w}: grade must be one of ${Object.keys(GRADES).join(', ')}`);
  if (!['yes', 'no', 'unknown'].includes(l.marker_contributed)) e.push(`${w}: marker_contributed must be yes, no or unknown`);
  if (l.grade === 'a' && l.marker_contributed !== 'no') e.push(`${w}: grade a requires marker_contributed "no"`);
  if (['b', 'c', 'd'].includes(l.grade) && l.marker_contributed !== 'yes') e.push(`${w}: grade ${l.grade} requires marker_contributed "yes"`);
  if (l.source === 'sequence_derived' && l.grade !== 'd' && l.grade !== 'unknown') e.push(`${w}: a sequence-derived name is grade d (or unknown)`);
  if (l.basis !== undefined && (typeof l.basis !== 'string' || l.basis.length > 1000)) e.push(`${w}: basis must be a short text`);
  return e;
}
