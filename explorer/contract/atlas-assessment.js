// Data contract `atlas-assessment/1` (DRAFT): one versioned assessment of how a marker performs for one scope.
// The unit is scope x marker/region x frozen dataset x taxonomic treatment x method x intended use (brief section 4).
// An assessment describes performance; it never names, splits or merges taxa and never publishes a universal cutoff.
// Design: docs/atlas/DESIGN.md. Status: draft for review at Gate 1; not yet used by any page or import.

import { GRADES, validateLabel, weakestGrade, AGREEMENT_WORDING } from './provenance.js';

export const ASSESSMENT_CONTRACT = 'atlas-assessment/1';

// How the scope was defined (brief section 4). A marker-derived scope cannot be used to test that marker.
export const SCOPE_DEFINITIONS = ['published classification', 'external phylogeny', 'marker-derived exploratory group', 'curated hypothesis'];
export const SCOPE_RANKS = ['genus', 'section', 'subsection', 'clade', 'species complex', 'species pair', 'other'];
export const INTENDED_USES = ['describe marker variation', 'identification support', 'triage of provisional names', 'benchmark reproduction', 'research question'];
export const DISTANCE_MODELS = ['p', 'K2P', 'TN93+G', 'GTR+G', 'other'];
export const WEIGHTINGS = ['sequence', 'specimen', 'haplotype', 'species-balanced'];
export const STATUSES = ['exploratory', 'reviewed'];
// Outcomes a scope can have. "unresolved" and "insufficient data" are results, not failures (principle 8).
export const OUTCOMES = ['labels separate', 'labels overlap', 'shared barcode', 'unresolved', 'insufficient data', 'conflicting evidence', 'out of reference', 'not assessed'];
// How a type anchors its name, reported apart from how representative its sequence is (brief principle 3).
export const TYPE_ANCHORING = ['authenticated', 'claimed in the record only', 'uncertain', 'no type sequence'];

// Phrases that claim more than sequence data can show (brief section 9). Checked in every free-text field.
export const FORBIDDEN_PHRASES = [/\bconfirmed species\b/i, /\bnew species\b/i, /\bsame species\b/i, /\bhybrid confirmed\b/i, /\b100\s*%\s*reliable\b/i, /\bproves?\b/i];

const ID = /^[a-z0-9][a-z0-9-]{2,79}$/;
const SHA = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const nonNegInt = v => Number.isInteger(v) && v >= 0;

function texts(o, out = []) {
  if (typeof o === 'string') out.push(o);
  else if (Array.isArray(o)) o.forEach(x => texts(x, out));
  else if (o && typeof o === 'object') Object.values(o).forEach(x => texts(x, out));
  return out;
}

export function validateAssessment(a) {
  const e = [];
  if (!a || typeof a !== 'object') return ['the assessment is not a JSON object'];
  if (a.contract !== ASSESSMENT_CONTRACT) e.push(`contract must be "${ASSESSMENT_CONTRACT}"`);
  if (!ID.test(a.id || '')) e.push('id must be a short lowercase id such as "parmelina-its-delprado2026-v1"');
  if (!Number.isInteger(a.version) || a.version < 1) e.push('version must be a whole number from 1; a change is a new version, never an overwrite');
  if (!DATE.test(a.date || '')) e.push('date must be YYYY-MM-DD');
  if (!STATUSES.includes(a.status)) e.push(`status must be ${STATUSES.join(' or ')}`);
  if (a.status === 'reviewed' && !(Array.isArray(a.reviewers) && a.reviewers.length >= 2)) e.push('a reviewed assessment needs at least two reviewers');
  if (!INTENDED_USES.includes(a.intended_use)) e.push(`intended_use must be one of: ${INTENDED_USES.join('; ')}`);

  const s = a.scope || {};
  if (typeof s.name !== 'string' || !s.name) e.push('scope.name is required');
  if (!SCOPE_RANKS.includes(s.rank)) e.push(`scope.rank must be one of ${SCOPE_RANKS.join(', ')}`);
  if (!SCOPE_DEFINITIONS.includes(s.defined_by)) e.push(`scope.defined_by must be one of: ${SCOPE_DEFINITIONS.join('; ')}`);
  if (typeof s.source !== 'string' || !s.source) e.push('scope.source (citation or link for the scope) is required');
  // Reference completeness (DESIGN 3.2): a gap depends on which close relatives were sampled.
  const c = s.completeness || {};
  if (!(nonNegInt(c.described_species) || c.described_species === 'unknown')) e.push('scope.completeness.described_species must be a whole number or "unknown"');
  if (!nonNegInt(c.sampled_species)) e.push('scope.completeness.sampled_species must be a whole number');
  if (!Array.isArray(c.missing_close_relatives)) e.push('scope.completeness.missing_close_relatives must be a list (empty if none known)');

  const m = a.marker || {};
  if (typeof m.locus !== 'string' || !m.locus) e.push('marker.locus is required');
  if (typeof m.region !== 'string' || !m.region) e.push('marker.region is required (e.g. "ITS1-5.8S-ITS2", "ITS2")');
  if (s.defined_by === 'marker-derived exploratory group' && a.intended_use !== 'describe marker variation') e.push('a scope derived from the marker can only describe variation, not test the marker');

  const d = a.dataset || {};
  if (!SHA.test(d.sha256 || '')) e.push('dataset.sha256 must be the SHA-256 of the frozen dataset');
  if (typeof d.source !== 'string' || !d.source) e.push('dataset.source is required');
  for (const k of ['sequences', 'specimens', 'haplotypes']) if (!(nonNegInt(d[k]) || d[k] === 'unknown')) e.push(`dataset.${k} must be a whole number or "unknown"`);

  const t = a.treatment || {};
  if (typeof t.id !== 'string' || !t.id) e.push('treatment.id is required');
  if (typeof t.citation !== 'string' || !t.citation) e.push('treatment.citation is required');
  if (!Array.isArray(t.labels) || !t.labels.length) e.push('treatment.labels must list each label with its provenance');
  else t.labels.forEach((l, i) => e.push(...validateLabel(l, `treatment.labels[${i}]`)));

  const me = a.method || {};
  if (!DISTANCE_MODELS.includes(me.distance_model)) e.push(`method.distance_model must be one of ${DISTANCE_MODELS.join(', ')}`);
  if (!WEIGHTINGS.includes(me.weighting)) e.push(`method.weighting must be one of ${WEIGHTINGS.join(', ')}`);
  if (typeof me.gap_treatment !== 'string' || !me.gap_treatment) e.push('method.gap_treatment is required (e.g. "pairwise deletion")');
  if (typeof me.software !== 'string' || !me.software) e.push('method.software (with versions) is required');

  const r = a.results || {};
  if (!OUTCOMES.includes(r.outcome)) e.push(`results.outcome must be one of: ${OUTCOMES.join('; ')}`);
  if (!nonNegInt(r.pairs_within) || !nonNegInt(r.pairs_between)) e.push('results.pairs_within and results.pairs_between (denominators) are required');
  if (!Array.isArray(r.unestimable_labels)) e.push('results.unestimable_labels must list single-specimen labels (empty if none)');
  // Thresholds are descriptive (brief 5.3): every tied optimum, as one or more separate ranges, with both error directions.
  if (r.threshold !== undefined) {
    const th = r.threshold || {};
    if (!Number.isFinite(th.low) || !Number.isFinite(th.high) || th.low > th.high) e.push('results.threshold needs low and high (the lowest and highest tied optimum)');
    const iv = th.intervals;
    if (!Array.isArray(iv) || !iv.length || !iv.every(x => Array.isArray(x) && x.length === 2 && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[0] <= x[1]))
      e.push('results.threshold.intervals must list every range of tied optima as [low, high] pairs; one pair when they are contiguous');
    else {
      for (let i = 1; i < iv.length; i++) if (!(iv[i][0] > iv[i - 1][1])) e.push('results.threshold.intervals must be in order and must not overlap or touch (touching ranges are one range)');
      if (iv[0][0] !== th.low || iv[iv.length - 1][1] !== th.high) e.push('results.threshold.low and high must be the first and last ends of results.threshold.intervals');
      if (iv.length > 1 && !(Number.isFinite(th.step) && th.step > 0)) e.push('results.threshold.step (the grid step) is required when the optima fall in separate ranges, to show they are not adjacent');
      if (Number.isFinite(th.step)) for (let i = 1; i < iv.length; i++) if (iv[i][0] - iv[i - 1][1] <= th.step * 1.0000001) e.push('results.threshold.intervals: ranges one grid step apart are one range');
    }
    if (!nonNegInt(th.between_at_or_below) || !nonNegInt(th.within_above)) e.push('results.threshold needs both error counts: between_at_or_below and within_above');
    if (!['<=', '<'].includes(th.equality_rule)) e.push('results.threshold.equality_rule must be "<=" or "<" (how a pair exactly at the threshold is counted)');
    if (th.descriptive !== true) e.push('results.threshold.descriptive must be true: a threshold here is never a recommendation');
  }
  // Types: anchoring and representativeness are separate findings; no combined score (brief principle 3).
  if (r.types !== undefined) {
    const ty = r.types || {};
    if (!TYPE_ANCHORING.includes(ty.anchoring)) e.push(`results.types.anchoring must be one of: ${TYPE_ANCHORING.join('; ')}`);
    const rep = ty.representativeness;
    if (!(rep === 'not assessed' || (rep && Array.isArray(rep.sample_frequency) && rep.sample_frequency.length === 2 && nonNegInt(rep.sample_frequency[0]) && nonNegInt(rep.sample_frequency[1]) && rep.sample_frequency[0] <= rep.sample_frequency[1] && rep.sample_frequency[1] > 0)))
      e.push('results.types.representativeness must be "not assessed" or { sample_frequency: [specimens with the type variant, specimens sampled] }');
    if (Object.keys(ty).some(k => /score|rating|quality_index/i.test(k))) e.push('results.types must not combine anchoring and representativeness into a score');
  }
  if (!Array.isArray(a.unknowns)) e.push('unknowns must be a list (what this assessment could not establish)');
  if (!Array.isArray(a.limitations) || !a.limitations.length) e.push('limitations must list at least one limitation');

  // Wording follows the weakest label grade (DESIGN 4): only grade a may claim independent validation.
  const grades = Array.isArray(t.labels) ? t.labels.map(l => l && l.grade).filter(g => GRADES[g]) : [];
  const allowed = AGREEMENT_WORDING[weakestGrade(grades)];
  if (r.agreement_wording !== undefined && r.agreement_wording !== allowed) e.push(`results.agreement_wording must be "${allowed}" for these label grades`);
  const all = texts({ summary: a.summary, results: r, limitations: a.limitations, unknowns: a.unknowns });
  if (weakestGrade(grades) !== 'a' && all.some(x => /independent(ly)? validat/i.test(x) && !/not (been )?(independently )?validated|validation (is )?not|unavailable|not established/i.test(x)))
    e.push('free text claims independent validation, which these label grades do not support');
  for (const x of all) for (const re of FORBIDDEN_PHRASES) if (re.test(x)) e.push(`free text uses a claim sequence data cannot support: "${x.match(re)[0]}"`);
  return e;
}
