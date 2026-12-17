// Contracts between the website and the placement engine (github.com/donnbialik/mycoview-placement), which runs on
// the analysis computer and collects jobs from the website (see explorer/server/placementjobs.js).
//
//   mv-placement-job/1     what the website hands the engine: the sequences and the options a person chose.
//   mv-placement-result/1  what the engine hands back. The website refuses a result that does not show, for every
//                          verdict, the evidence behind it and where each reference name comes from, or that does not
//                          credit the methods and programs it used (project rules).
//
// Paper files: a file taken from a published study (a tree, an alignment, a specimen table), stored with its citation.

import { validateTreePosition } from './treeposition.js';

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
  if (b.observations != null) e.push(...validateLabelRequest({ observations: b.observations }));
  const { errors } = parseQueries(b.sequences_text);
  e.push(...errors);
  // Sequences added from the reviewer tree viewer name the tree they should be drawn on (the server fills in its
  // fingerprint and genus from the uploaded tree).
  if (b.review_tree != null && (typeof b.review_tree !== 'object' || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(String(b.review_tree.id || ''))))
    e.push('review_tree must name a reviewer tree by its id');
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
    if (q.tree_excerpt != null && (typeof q.tree_excerpt !== 'object' || !str(q.tree_excerpt.text, 12000) || !str(q.tree_excerpt.caption, 2000)))
      e.push(`${at}.tree_excerpt needs its text and caption`);
    // Optional: where on the reference tree the sequence was placed, so the tree viewer can draw it (treeposition.js).
    if (q.tree_position != null) e.push(...validateTreePosition(q.tree_position, `${at}.tree_position`));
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

// ---- Where sequences can come from (added 2026-12-12)
// Besides FASTA or one plain sequence, the sequences box takes iNaturalist observation numbers or links and GenBank
// accession numbers or links, in any mix, one per line or separated by commas or spaces. The page looks them up in the
// person's browser (iNaturalist's public API and NCBI E-utilities, as the ITS Bin Comparator does), shows what it found,
// and submits plain FASTA, so the job, the server and the engine are unchanged. Each fetched sequence is labelled with its
// number (iNat_401480266_Hydropus_praedecurrens, OR238881.1_Clitocybula_fuscostriata), which is how the engine recognises
// a record that is already a reference of its tree and leaves that reference out instead of comparing it with itself.
export const INAT_API = 'https://api.inaturalist.org/v1';
export const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const DNA = /^[ACGTURYSWKMBDHVN-]+$/i;
const RE_INAT = [/inaturalist\.org\/observations\/(\d{1,10})/i, /^inat[a-z]*[:_#\s-]*(\d{1,10})$/i, /^(\d{5,10})$/];
const RE_GB = [/ncbi\.nlm\.nih\.gov\/(?:nuccore|nucleotide)\/([A-Z]{1,2}_?\d{5,8}(?:\.\d+)?)/i, /^(?:genbank[:_#\s-]*)?([A-Z]{1,2}_?\d{5,8}(?:\.\d+)?)$/i];
const safe = s => String(s || '').replace(/[^A-Za-z0-9.]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80);

export function classifyToken(tok) {
  const t = String(tok || '').trim().replace(/[),.;]+$/, (m) => (/^\.\d/.test(m) ? m : ''));
  for (const r of RE_INAT) { const m = t.match(r); if (m) return { kind: 'inat', id: m[1] }; }
  for (const r of RE_GB) { const m = t.match(r); if (m) return { kind: 'genbank', acc: m[1].toUpperCase() }; }
  return null;
}

// ---- A job's title and iNaturalist observations, set at submission or edited afterwards (added 2026-12-16)
// The job itself stays immutable (its fingerprint covers what was run); the name a person gives it and the observations
// it belongs to are bookkeeping, kept as an append-only list where the newest entry wins (placement_job_labels).
export const MAX_OBSERVATIONS = 20;
export function parseObservations(text) {
  const ids = [], errors = [];
  for (const tok of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const c = classifyToken(tok);
    // a bare number of any length is taken as an observation number here (the sequences box needs 5+ digits)
    const id = c?.kind === 'inat' ? c.id : (/^\d{1,10}$/.test(tok) ? tok : null);
    if (!id) { errors.push(`"${tok.slice(0, 40)}" is not an iNaturalist observation number or link`); continue; }
    if (!ids.includes(Number(id))) ids.push(Number(id));
  }
  if (ids.length > MAX_OBSERVATIONS) errors.push(`at most ${MAX_OBSERVATIONS} observations per job`);
  return { ids, errors };
}
export function validateLabelRequest(b) {
  if (!b || typeof b !== 'object') return ['the request is empty'];
  const e = [];
  if (b.title != null && (typeof b.title !== 'string' || b.title.length > 200)) e.push('the title is too long (200 characters at most)');
  if (b.observations != null && typeof b.observations !== 'string') e.push('give observations as text: numbers or links');
  else e.push(...parseObservations(b.observations).errors);
  return e;
}

// Splits the box into FASTA blocks and look-up items, in the order given. Text with no '>' and nothing but DNA
// letters stays one plain sequence (as before).
export function parseSources(text) {
  const t = String(text || '').replace(/\r/g, '').trim();
  const items = [], errors = [];
  if (!t) return { items, errors };
  if (!t.includes('>') && DNA.test(t.replace(/\s+/g, ''))) return { items: [{ kind: 'fasta', text: t }], errors };
  let block = null;
  const flush = () => { if (block) { items.push({ kind: 'fasta', text: block.join('\n') }); block = null; } };
  for (const raw of t.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('>')) { flush(); block = [line]; continue; }
    if (block && DNA.test(line.replace(/\s+/g, ''))) { block.push(line); continue; }
    flush();
    for (const tok of line.split(/[\s,;]+/).filter(Boolean)) {
      const c = classifyToken(tok);
      if (c) items.push(c); else errors.push(`"${tok.slice(0, 40)}" is not a sequence, an iNaturalist observation or a GenBank accession`);
    }
  }
  flush();
  return { items, errors };
}

export const needsLookup = text => parseSources(text).items.some(i => i.kind !== 'fasta');

const ofvName = f => f.name || (f.field && f.field.name) || '';
export function inatRecord(o) {
  const ofvs = o.ofvs || [];
  const its = ofvs.find(f => /^DNA Barcode ITS$/i.test(ofvName(f))) || ofvs.find(f => /barcode.*\bITS\b/i.test(ofvName(f)));
  const prov = ofvs.find(f => /^Provisional Species Name$/i.test(ofvName(f)));
  const tech = ofvs.find(f => /^sequencing technology$/i.test(ofvName(f)));
  const name = (prov && String(prov.value).trim()) || (o.taxon && o.taxon.name) || 'unnamed';
  const sequence = its ? String(its.value || '').replace(/[^A-Za-z]/g, '').toUpperCase() : '';
  return { id: String(o.id), name, sequence, label: safe(`iNat_${o.id}_${name}`), tech: tech ? String(tech.value) : '',
    field: its ? ofvName(its) : '', observer: o.user ? o.user.login : '' };
}

export function genbankRecords(fastaText) {
  const out = [];
  for (const b of String(fastaText || '').replace(/\r/g, '').split(/\n(?=>)/)) {
    const [head, ...rest] = b.trim().split('\n');
    if (!head || !head.startsWith('>')) continue;
    const acc = head.slice(1).split(/\s+/)[0];
    const title = head.slice(1 + acc.length).trim();
    const organism = title.split(/\s+/).slice(0, 2).join(' ');
    out.push({ acc, title, sequence: rest.join('').replace(/\s+/g, '').toUpperCase(), label: safe(`${acc}_${organism}`),
      looksIts: /internal transcribed spacer|\bITS\b|5\.8S/i.test(title) });
  }
  return out;
}

// Looks every number up and returns the FASTA to submit, a note per record and the problems found. getJson and
// getText are fetch wrappers (injected, so tests need no network).
export async function resolveSources(text, { getJson, getText }) {
  const { items, errors } = parseSources(text);
  const notes = [], problems = [...errors];
  const inatIds = [...new Set(items.filter(i => i.kind === 'inat').map(i => i.id))];
  const accs = [...new Set(items.filter(i => i.kind === 'genbank').map(i => i.acc))];
  const inat = new Map(), gb = new Map();
  for (let i = 0; i < inatIds.length; i += 100) {
    const j = await getJson(`${INAT_API}/observations/${inatIds.slice(i, i + 100).join(',')}?per_page=100`);
    for (const o of j.results || []) inat.set(String(o.id), inatRecord(o));
  }
  if (accs.length) {
    const fa = await getText(`${EUTILS}/efetch.fcgi?db=nuccore&rettype=fasta&retmode=text&tool=mycoview_placement&id=${accs.map(encodeURIComponent).join(',')}`);
    for (const r of genbankRecords(fa)) { gb.set(r.acc.toUpperCase(), r); gb.set(r.acc.toUpperCase().split('.')[0], r); }
  }
  const parts = [];
  for (const it of items) {
    if (it.kind === 'fasta') { parts.push(it.text); continue; }
    if (it.kind === 'inat') {
      const r = inat.get(it.id);
      if (!r) { problems.push(`iNaturalist ${it.id}: no such observation, or it is not public`); continue; }
      if (!r.sequence) { problems.push(`iNaturalist ${it.id} (${r.name}): no DNA Barcode ITS field with a sequence`); continue; }
      parts.push(`>${r.label}\n${r.sequence}`);
      notes.push(`iNaturalist ${it.id}: ${r.name}, ${r.sequence.length} bases from "${r.field}"${r.tech ? `, ${r.tech}` : ''}`);
    } else {
      const r = gb.get(it.acc) || gb.get(it.acc.split('.')[0]);
      if (!r || !r.sequence) { problems.push(`GenBank ${it.acc}: not found`); continue; }
      parts.push(`>${r.label}\n${r.sequence}`);
      notes.push(`GenBank ${r.acc}: ${r.title.slice(0, 90)}, ${r.sequence.length} bases${r.looksIts ? '' : ' (the title does not mention ITS: check it is an ITS sequence)'}`);
    }
  }
  return { fasta: parts.join('\n'), notes, problems, looked_up: inatIds.length + accs.length };
}

// ---------------------------------------------------------------- iNaturalist comment
// Why a reference's name doesn't count as support, in the comment's words. Two different reasons: the name has
// no independent evidence, or the record is documented (a type, say) but sits outside the group being judged
// (a neighbouring genus or the outgroup on this tree), so it is left out of the count for this verdict only.
function supportNote(n) {
  if (n.counts_as_support) return '';
  if (n.provenance === 'sequence_derived' || n.provenance === 'unknown') return ' (name not independently documented)';
  if (n.role === 'outgroup') return ' (outgroup; not counted for this verdict)';
  if (/^neighbour/.test(n.role || '')) return ' (neighbouring genus on this tree; not counted for this verdict)';
  return ' (not counted for this verdict)';
}
// The reading of one sequence as a Markdown comment for its iNaturalist observation: the verdict, the closest
// references, the tree excerpt and its caption, and a link to how it was made (same layout idea as Synnemata's).
export function inatComment(q, r, methodsUrl = 'https://mycoview.com/investigate/placement-check/') {
  const pct = x => typeof x === 'number' ? (100 * x).toFixed(1) + '%' : '';
  const link = n => {
    const m = /^inat[:_ ]?(\d+)$/i.exec(String(n.accession).replace(/^iNat\s+/i, 'inat_'));
    return m ? `[iNat ${m[1]}](https://www.inaturalist.org/observations/${m[1]})`
      : (n.source_url && /^https:\/\//.test(n.source_url) ? `[${n.accession}](${n.source_url})` : n.accession);
  };
  // iNaturalist renders Markdown in comments once posted (its Preview tab shows it too): **bold** and [text](url)
  // links. The comment box itself is plain text, so pasted rich text (blue links, bold) can't survive; Markdown does.
  const lines = [`**[MycoView Placement Check](${methodsUrl}): ${VERDICTS[q.verdict] || q.verdict}**${q.tree ? ` (tree: *${q.tree}*)` : ''}`, '',
    q.verdict_reason, ''];
  // Engine rules 0.16.0 (Donn Bialik, 17 Dec 2026): the closest documented species are listed apart, so a list of
  // identical provisional or undocumented records can't push them out of the comment (Pluteus 'plautus-PNW09').
  const isDoc = n => n.why_listed === 'closest documented species';
  const item = n => `* ${link(n)} · *${n.name}*${n.provenance === 'type_material' ? ' [type]' : ''} · ${pct(n.identity)}${typeof n.query_covered === 'number' ? ' · ' + pct(n.query_covered).replace('.0%', '%') + ' cov.' : ''}${supportNote(n)}`;
  const near = (q.nearest || []).filter(n => !isDoc(n)).slice(0, 5);
  const shownAcc = new Set(near.map(n => n.accession));
  const docs = (q.nearest || []).filter(n => isDoc(n) && !shownAcc.has(n.accession)).slice(0, 3);
  if (near.length) {
    lines.push('**Closest references**', '');
    for (const n of near) lines.push(item(n));
    lines.push('');
  }
  if (docs.length) {
    lines.push('**Closest documented species** (a type, publication or expert identification backs the name)', '');
    for (const n of docs) lines.push(item(n));
    lines.push('');
  }
  if (q.tree_excerpt?.text) lines.push('**Where it sits on the tree**', '', '```', q.tree_excerpt.text, '```', '', q.tree_excerpt.caption, '');
  lines.push(`Engine ${r.engine?.name || ''} ${r.engine?.version || ''}; [how this reading was made](${methodsUrl}).`,
    '*An exploratory reading, not a species delimitation or an identification.*');
  return lines.join('\n');
}
