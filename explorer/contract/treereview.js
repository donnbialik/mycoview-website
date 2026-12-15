// Data contract between the MycoView placement engine and the website for reviewer trees: mv-tree-review/1.
// One JSON file per reference tree, made by scripts/export_tree_review.py in github.com/donnbialik/mycoview-placement.
// It holds the tree (Newick, tips named by tip label), one row per tip, and the tips that NEED REVIEW: GenBank records
// whose name rests on nothing independent (provenance "unknown"), so the engine cannot tell whether they are useful.
// Reviewers open the tree at /explorer/tree/?id=<id>, click a red tip, read why it was flagged, and answer.
// Used by the server (upload checks), the set-up page (checks before upload) and the tests.

export const TREE_CONTRACT = 'mv-tree-review/1';
export const MAX_TREE_BYTES = 20 * 1024 * 1024;
// The tree's alignment travels as a separate file beside the tree file (gzip-compressed aligned FASTA): the viewer only
// downloads it when someone opens the alignment view.
export const MAX_ALIGNMENT_BYTES = 25 * 1024 * 1024;
// A reviewer's answer about one tip. 'rename' needs the right name in detail.
export const TREE_CHOICES = {
  use: 'Use it: the name is right',
  rename: 'The name is wrong: it is…',
  exclude: "Don't use it (bad sequence, mix-up, wrong genus…)",
  unsure: 'Not sure',
};
export const needsName = c => c === 'rename';
export const MAX_BATCH = 500;
const ID = /^[a-z0-9][a-z0-9-]{2,63}$/;
const GENUS = /^[A-Z][a-z]+$/;
const TIP = /^[A-Za-z0-9_.'-]{1,80}$/;
export const ASSESSMENTS = {
  agrees: 'Name agrees with the documented sequences around it',
  mixed: 'Name is one of several around it',
  conflicts: 'Name disagrees with the documented sequences around it',
  no_neighbours: 'No documented sequence near it',
  provisional: 'Provisional name',
  genus_only: 'Genus only, no species name',
  other_genus: 'Sits with another genus',
};

export function validateTreeBundle(b) {
  const e = [];
  if (!b || typeof b !== 'object') return ['the tree file is not a JSON object'];
  if (b.contract !== TREE_CONTRACT) e.push(`contract must be "${TREE_CONTRACT}"`);
  if (!ID.test(b.id || '')) e.push('id must be a short lowercase id such as "pluteus-2026-12-08"');
  if (!GENUS.test(b.genus || '')) e.push('genus must be a genus name such as "Pluteus"');
  if (b.status !== 'computationally generated') e.push('status must be "computationally generated"');
  if (typeof b.title !== 'string' || !b.title) e.push('title is required');
  if (!/^[0-9a-f]{64}$/.test(b.tree_sha256 || '')) e.push('tree_sha256 must be the SHA-256 of the tree file');
  if (typeof b.newick !== 'string' || !b.newick.trim().startsWith('(')) e.push('newick must be a tree in Newick format');
  else {
    const open = (b.newick.match(/\(/g) || []).length, close = (b.newick.match(/\)/g) || []).length;
    if (open !== close) e.push('the brackets in the tree do not balance');
  }
  if (!Array.isArray(b.tip_fields) || b.tip_fields[0] !== 'id' || b.tip_fields[1] !== 'name' || b.tip_fields[2] !== 'provenance') e.push('tip_fields must start with id, name, provenance');
  if (!Array.isArray(b.tips) || !b.tips.length) { e.push('tips must be a non-empty list'); return e; }
  const ids = new Set();
  for (const t of b.tips) {
    if (!Array.isArray(t) || !TIP.test(String(t[0]))) { e.push(`tip ${String(Array.isArray(t) ? t[0] : t).slice(0, 30)}: bad tip id`); if (e.length > 30) return e; continue; }
    if (ids.has(t[0])) e.push(`tip ${t[0]}: listed twice`);
    ids.add(t[0]);
  }
  if (typeof b.newick === 'string') {
    // Every tip in the tree must be in the tip table and the other way round (a tip follows "(" or ",").
    const inTree = new Set((b.newick.match(/[(,]\s*([^(),:;\s]+)/g) || []).map(s => s.replace(/^[(,]\s*/, '')));
    const missing = [...ids].filter(i => !inTree.has(i)), extra = [...inTree].filter(i => !ids.has(i));
    if (missing.length) e.push(`${missing.length} tips in the table are not in the tree, e.g. ${missing.slice(0, 3).join(', ')}`);
    if (extra.length) e.push(`${extra.length} tips in the tree are not in the table, e.g. ${extra.slice(0, 3).join(', ')}`);
  }
  if (!b.review || typeof b.review !== 'object' || Array.isArray(b.review)) e.push('review must be an object keyed by tip id');
  else for (const [k, r] of Object.entries(b.review)) {
    if (!ids.has(k)) { e.push(`review ${k.slice(0, 30)}: not a tip of the tree`); continue; }
    if (!r || typeof r.why_flagged !== 'string' || typeof r.concern !== 'string') e.push(`review ${k}: why_flagged and concern are required`);
    if (r && r.assessment && !ASSESSMENTS[r.assessment]) e.push(`review ${k}: unknown assessment ${r.assessment}`);
    if (r && r.tree_agrees !== undefined && typeof r.tree_agrees !== 'boolean') e.push(`review ${k}: tree_agrees must be true or false`);
    if (r && r.links && (!Array.isArray(r.links) || r.links.some(l => !Array.isArray(l) || !/^https:\/\//.test(String(l[1]))))) e.push(`review ${k}: links must be [label, https URL] pairs`);
    if (e.length > 30) return e;
  }
  // Optional reading aids: paper links for blue tips, a section list for colour zones, an ITS clock for ages.
  if (b.papers !== undefined) {
    if (!b.papers || typeof b.papers !== 'object' || Array.isArray(b.papers)) e.push('papers must be an object keyed by tip id');
    else for (const [k, p] of Object.entries(b.papers)) {
      if (!ids.has(k)) { e.push(`papers ${k.slice(0, 30)}: not a tip of the tree`); if (e.length > 30) return e; continue; }
      if (p && p.url !== undefined && !/^https:\/\//.test(String(p.url))) e.push(`papers ${k}: url must start with https://`);
    }
  }
  // Optional: the alignment file made with the tree (exporter writes <id>.alignment.fasta.gz beside the tree file).
  if (b.alignment !== undefined) {
    const a = b.alignment || {};
    if (typeof a.file !== 'string' || !a.file || !/^[0-9a-f]{64}$/.test(a.sha256 || '') || !Number.isInteger(a.sequences) || !Number.isInteger(a.columns))
      e.push('alignment needs file, sha256 (of the file as uploaded), sequences and columns');
  }
  // Optional: how the tree was made (steps read from the build's own record), shown in "How this tree was made".
  if (b.methods !== undefined) {
    const m = b.methods || {};
    if (!Array.isArray(m.steps) || !m.steps.length || m.steps.some(s => !s || typeof s.title !== 'string' || typeof s.text !== 'string'
        || (s.cite !== undefined && (!Array.isArray(s.cite) || s.cite.some(c => !c || typeof c.ref !== 'string' || !/^10\.\d{4,9}\/\S+$/.test(String(c.doi))))))) e.push('methods needs steps, each with title and text, and citations as {ref, doi}');
    if (m.commands !== undefined && (!Array.isArray(m.commands) || m.commands.some(c => typeof c !== 'string'))) e.push('methods.commands must be a list of strings');
    for (const k of ['script', 'files']) if (m[k] != null && !/^https:\/\//.test(String(m[k]))) e.push(`methods.${k} must be an https URL`);
  }
  // Optional (multi-locus trees): the record each specimen used per locus, as [locus, label, https url].
  if (b.tip_records !== undefined) {
    if (!b.tip_records || typeof b.tip_records !== 'object' || Array.isArray(b.tip_records)) e.push('tip_records must be an object keyed by tip id');
    else for (const [k, v] of Object.entries(b.tip_records)) {
      if (!ids.has(k)) { e.push(`tip_records ${k.slice(0, 30)}: not a tip of the tree`); if (e.length > 30) return e; continue; }
      if (!Array.isArray(v) || v.some(x => !Array.isArray(x) || x.length !== 3 || !/^https:\/\//.test(String(x[2])))) e.push(`tip_records ${k}: each record must be [locus, label, https url]`);
    }
  }
  if (b.sections !== undefined && (!Array.isArray(b.sections) || b.sections.some(s => !s || typeof s.name !== 'string' || !Array.isArray(s.indicators)))) e.push('sections must be a list of {name, indicators}');
  if (b.clock !== undefined) {
    const c = b.clock || {};
    if (!(c.rate_low > 0 && c.rate_per_site_per_myr >= c.rate_low && c.rate_high >= c.rate_per_site_per_myr)) e.push('clock needs rate_low <= rate_per_site_per_myr <= rate_high, all above 0');
    if (!/^https:\/\//.test(String(c.url || '')) || typeof c.source !== 'string' || typeof c.caveat !== 'string') e.push('clock needs source, caveat and an https url');
  }
  return e;
}

// The tip ids a reviewer may answer about (every tip; the red ones are only where to start).
export const tipIdsOf = b => b.tips.map(t => t[0]);

// A tree's SERIES: its permanent name ("pluteus"), shared by all its revisions. /explorer/tree/?id=<series> opens the
// newest revision. The exporter writes it into the tree file and the upload; trees uploaded before series existed get
// it from their id: "<series>-<build date>" with an optional "-r<N>" (by hand) or "-<8 hex>" (scripts/publish_trees.py).
export const SERIES = /^[a-z0-9][a-z0-9-]{1,50}$/;
export function seriesOfId(id) {
  return String(id).replace(/-\d{4}-\d{2}-\d{2}(-r\d+|-[0-9a-f]{8})?$/, '');
}
