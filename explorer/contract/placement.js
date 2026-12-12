// Contracts between the website and the placement engine (github.com/donnbialik/mycoview-placement), which runs on
// the analysis computer and collects jobs from the website (see explorer/server/placementjobs.js).
//
//   mv-placement-job/1     what the website hands the engine: the sequences and the options a person chose.
//   mv-placement-result/1  what the engine hands back. The website refuses a result that does not show, for every
//                          verdict, the evidence behind it and where each reference name comes from, or that does not
//                          credit the methods and programs it used (project rules).
//
// Paper files: a file taken from a published study (a tree, an alignment, a specimen table), stored with its citation.

export const JOB_CONTRACT = 'mv-placement-job/1';
export const RESULT_CONTRACT = 'mv-placement-result/1';

export const SOURCE_KINDS = {
  tree: 'Tree (Newick or NEXUS)',
  alignment: 'Alignment (FASTA, PHYLIP or NEXUS)',
  specimen_table: 'Specimen table (CSV, TSV or Excel)',
  sequences: 'Sequences, not aligned (FASTA)',
  other: 'Other (supplementary text, PDF)',
};
export const MAX_SOURCE_BYTES = 50 * 1024 * 1024;

// Verdicts the spec allows, in plain words for the page. They are exploratory readings, not species delimitation
// (Atlas decision of 7 Dec 2026, docs/atlas/DESIGN.md): ASAP and mPTP propose groupings that can split populations as
// readily as species, and species that share ITS are lumped. The codes are unchanged; only the words shown change.
export const VERDICTS = {
  matches_known: 'Groups with a known species (exploratory)',
  merge_with_provisional: 'Groups with another provisional (exploratory)',
  new_candidate: 'Stands apart from documented species (exploratory)',
  unresolved: 'Cannot tell yet',
};

// Where a reference name comes from (the provenance levels used by the reference sets).
export const PROVENANCE = ['type_material', 'published', 'expert_vouchered', 'expert_unvouchered', 'sequence_derived', 'unknown'];

const str = (x, max = 2000) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
const GENUS = /^[A-Z][a-z]+$/;
// A job with no genus is automatic: the engine finds each sequence's family and genus with NCBI's curated fungal
// ITS set and places it on the tree that fits, or says where it belongs when no tree does. Stored as 'Auto'.
export const AUTO_GENUS = 'Auto';
export const jobGenus = g => (String(g ?? '').trim() === '' || /^auto(matic)?$/i.test(String(g).trim())) ? AUTO_GENUS : String(g).trim();

// ---------------------------------------------------------------- queries (what a person pastes)
// FASTA or a single plain sequence. Returns { queries: [{label, sequence}], errors: [] }.
export function parseQueries(text, { maxQueries = 50, maxLength = 5000 } = {}) {
  const errors = []; const queries = [];
  const t = String(text || '').replace(/\r/g, '').trim();
  if (!t) return { queries, errors: ['paste at least one sequence'] };
  const blocks = t.startsWith('>') ? t.split(/\n(?=>)/) : ['>query_1\n' + t];
  const seen = new Set();
  for (const b of blocks) {
    const [head, ...rest] = b.split('\n');
    const label = head.replace(/^>/, '').trim().split(/\s+/)[0] || `query_${queries.length + 1}`;
    const sequence = rest.join('').replace(/\s+/g, '').toUpperCase().replace(/U/g, 'T');
    if (!sequence) { errors.push(`${label}: no sequence`); continue; }
    if (!/^[ACGTRYSWKMBDHVN-]+$/.test(sequence)) { errors.push(`${label}: contains letters that are not DNA`); continue; }
    if (sequence.replace(/-/g, '').length < 100) { errors.push(`${label}: shorter than 100 bases`); continue; }
    if (sequence.length > maxLength) { errors.push(`${label}: longer than ${maxLength} bases`); continue; }
    if (seen.has(label)) { errors.push(`${label}: the same label is used twice`); continue; }
    seen.add(label); queries.push({ label, sequence: sequence.replace(/-/g, '') });
  }
  if (queries.length > maxQueries) errors.push(`at most ${maxQueries} sequences per job`);
  return { queries, errors };
}

export function validateJobRequest(b) {
  const e = [];
  if (!b || typeof b !== 'object') return ['the request is empty'];
  if (jobGenus(b.genus) !== AUTO_GENUS && !GENUS.test(jobGenus(b.genus))) e.push('give a genus as one word (for example Clitocybula), or leave it empty to let the tool decide');
  if (b.title != null && !str(b.title, 200)) e.push('the title is too long');
  const { errors } = parseQueries(b.sequences_text);
  e.push(...errors);
  const o = b.options || {};
  for (const k of ['count_boundary_substitutions', 'learn_mode']) if (o[k] != null && typeof o[k] !== 'boolean') e.push(`option ${k} must be true or false`);
  const extra = Object.keys(o).filter(k => !['count_boundary_substitutions', 'learn_mode'].includes(k));
  if (extra.length) e.push('unknown options: ' + extra.join(', '));
  return e;
}

// ---------------------------------------------------------------- results (what the engine returns)
export function validateResult(r, job) {
  const e = [];
  if (!r || typeof r !== 'object') return ['the result is empty'];
  if (r.contract !== RESULT_CONTRACT) e.push(`contract must be ${RESULT_CONTRACT}`);
  if (!r.engine || !str(r.engine.name, 200) || !str(r.engine.version, 100)) e.push('engine.name and engine.version are required');
  if (!r.reference_set || !str(r.reference_set.genus, 100) || !str(r.reference_set.version, 200)) e.push('reference_set.genus and reference_set.version are required');
  if (!Array.isArray(r.methods) || !r.methods.length) e.push('methods must credit every method and program used');
  else r.methods.forEach((m, i) => { if (!str(m.name, 200) || !str(m.version, 100) || !str(m.citation, 2000)) e.push(`methods[${i}] needs a name, version and citation`); });
  if (!Array.isArray(r.queries)) { e.push('queries must be a list'); return e; }
  const labels = new Set((job?.queries || []).map(q => q.label));
  if (job && r.queries.length !== labels.size) e.push(`expected a result for each of the ${labels.size} sequences`);
  r.queries.forEach((q, i) => {
    const at = `queries[${i}]`;
    if (job && !labels.has(q.label)) e.push(`${at}: label ${q.label} is not in the job`);
    if (!Object.hasOwn(VERDICTS, q.verdict)) e.push(`${at}: verdict must be one of ${Object.keys(VERDICTS).join(', ')}`);
    if (!str(q.verdict_reason, 4000)) e.push(`${at}: say in plain words why (verdict_reason)`);
    if (!Array.isArray(q.evidence) || !q.evidence.length) e.push(`${at}: every verdict must show its evidence`);
    else q.evidence.forEach((x, j) => {
      if (!str(x.method, 200) || !str(x.result, 4000)) e.push(`${at}.evidence[${j}] needs a method and a result`);
      if (x.explanation_url != null && !/^(https:\/\/|\/)/.test(String(x.explanation_url))) e.push(`${at}.evidence[${j}].explanation_url must be a link`);
    });
    if (!Array.isArray(q.nearest)) e.push(`${at}: nearest must be a list (it may be empty)`);
    else q.nearest.forEach((n, j) => {
      if (!str(n.name, 300) || !str(n.accession, 100)) e.push(`${at}.nearest[${j}] needs a name and an accession`);
      if (!PROVENANCE.includes(n.provenance)) e.push(`${at}.nearest[${j}]: provenance must be one of ${PROVENANCE.join(', ')}`);
      if (typeof n.counts_as_support !== 'boolean') e.push(`${at}.nearest[${j}]: say whether the name counts as support (counts_as_support)`);
      if (n.counts_as_support && ['sequence_derived', 'unknown'].includes(n.provenance))
        e.push(`${at}.nearest[${j}]: a name with no independent evidence (${n.provenance}) cannot count as support`);
    });
  });
  return e;
}

// ---------------------------------------------------------------- paper files
export function validateSourceMeta(m) {
  const e = [];
  if (!m || typeof m !== 'object') return ['the file details are missing'];
  if (!Object.hasOwn(SOURCE_KINDS, m.kind)) e.push('choose what kind of file it is');
  if (!GENUS.test(String(m.genus || ''))) e.push('give the genus the file is about (for example Clitocybula)');
  if (!str(m.citation, 2000)) e.push('give the citation of the paper the file comes from');
  if (m.doi != null && m.doi !== '' && !/^10\.\d{4,9}\/\S+$/.test(String(m.doi).trim())) e.push('the DOI should look like 10.3897/mycokeys.105.118826');
  if (m.source_url != null && m.source_url !== '' && !/^https:\/\/\S+$/.test(String(m.source_url))) e.push('the link to where you found it should start with https://');
  if (!str(m.filename, 300) || /[\/\\]/.test(m.filename)) e.push('the file name is missing or not allowed');
  if (m.notes != null && String(m.notes).length > 8000) e.push('the notes are too long');
  if (!/^[0-9a-f]{64}$/.test(String(m.sha256 || ''))) e.push('the file fingerprint (SHA-256) is missing');
  return e;
}

// A quick look at what is inside a file, so the library can say "tree, 84 tips" and catch a wrong upload early.
// Returns { summary, warnings }; never throws. Binary files (Excel, PDF) are only described by size.
export function inspectSource(kind, bytes, filename = '') {
  const warnings = []; const summary = { bytes: bytes.byteLength };
  const lowerName = filename.toLowerCase();
  if (/\.(xlsx|xls|pdf|docx|zip|gz)$/.test(lowerName)) { summary.format = lowerName.split('.').pop(); return { summary, warnings }; }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { summary.format = 'binary'; if (kind !== 'other') warnings.push('this does not look like a text file'); return { summary, warnings }; }
  const t = text.replace(/^﻿/, '').trim();
  const nexus = /^#nexus/i.test(t);
  if (kind === 'tree') {
    let newick = null;
    if (nexus) { const m = t.match(/begin\s+trees;[\s\S]*?tree\s+[^=]+=\s*(?:\[[^\]]*\]\s*)?([^;]+;)/i); newick = m && m[1]; summary.format = 'nexus'; }
    else if (t.startsWith('(')) { newick = t.split(';')[0] + ';'; summary.format = 'newick'; }
    if (!newick) warnings.push('no tree found: a tree file starts with "(" (Newick) or "#NEXUS" with a TREES block');
    else {
      const open = (newick.match(/\(/g) || []).length, close = (newick.match(/\)/g) || []).length;
      if (open !== close) warnings.push('the brackets in the tree do not balance; the file may be cut off');
      // A tip is whatever directly follows "(" or ","; text after ")" is an internal label (often support values).
      const tips = (newick.replace(/\[[^\]]*\]/g, '').match(/[(,]\s*('[^']*'|[^(),:;\s]+)/g) || []);
      summary.tips = tips.length; summary.has_branch_lengths = /:\s*[\d.]/.test(newick);
    }
  } else if (kind === 'alignment' || kind === 'sequences') {
    if (t.startsWith('>')) {
      const recs = t.split(/\n(?=>)/).map(b => b.split('\n').slice(1).join('').replace(/\s/g, ''));
      summary.format = 'fasta'; summary.sequences = recs.length;
      const lens = new Set(recs.map(r => r.length));
      summary.aligned = lens.size === 1 && recs.some(r => r.includes('-'));
      if (lens.size === 1) summary.length = [...lens][0];
      if (kind === 'alignment' && lens.size > 1) warnings.push('the sequences have different lengths, so this is not an alignment; choose "Sequences, not aligned" if that is right');
    } else if (nexus) { summary.format = 'nexus'; const m = t.match(/ntax\s*=\s*(\d+)/i); if (m) summary.sequences = Number(m[1]); const n = t.match(/nchar\s*=\s*(\d+)/i); if (n) summary.length = Number(n[1]); }
    else if (/^\s*\d+\s+\d+/.test(t)) { const [, a, b] = t.match(/^\s*(\d+)\s+(\d+)/); summary.format = 'phylip'; summary.sequences = Number(a); summary.length = Number(b); }
    else warnings.push('not recognised as FASTA, PHYLIP or NEXUS');
  } else if (kind === 'specimen_table') {
    const lines = t.split('\n').filter(l => l.trim());
    const sep = (lines[0] || '').includes('\t') ? '\t' : ',';
    summary.format = sep === '\t' ? 'tsv' : 'csv'; summary.rows = Math.max(0, lines.length - 1);
    summary.columns = (lines[0] || '').split(sep).map(x => x.trim().replace(/^"|"$/g, '')).slice(0, 40);
    if (!summary.columns.some(c => /accession|genbank|voucher|specimen|herbarium/i.test(c))) warnings.push('no column looks like an accession or voucher number; check this is the specimen table');
  }
  return { summary, warnings };
}
