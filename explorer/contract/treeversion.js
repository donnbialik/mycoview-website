// Personal versions of a reviewer tree ("My version"), shared by the website server, the viewer and the tests.
//
// A VERSION belongs to one person and one tree series (the permanent tree name). It never changes the master tree,
// anyone else's answers or anyone else's versions. Its STATE is what the person decided:
//
//   drop      tips left out of their version
//   rename    tip -> the label they want shown and exported (the master name stays in the table beside it)
//   outgroup  tips to root their version on (empty: keep the master tree's root)
//   note      free text
//
// Saves are append-only (the newest save is the version's state), so every earlier state can be shown again.
// A version can be:
//   PRUNED    the master tree with the dropped tips cut out (branch lengths and support are the master's; nothing
//             re-inferred). Drawn and exported at once, in the browser.
//   REBUILT   the analysis computer re-infers the tree from the kept tips only (mv-rebuild-job/1 -> mv-rebuild-result/1).
//
// Contracts
//   mv-tree-version/1   the state above
//   mv-rebuild-job/1    { contract, tree: {id, series, sha256, tree_sha256}, version: {id, name, save_id, state_sha256,
//                         topology_sha256}, drop: [tips], outgroup: [tips], requested_at }
//   mv-rebuild-result/1 what the analysis computer hands back: see validateRebuildResult.
import { parseNewick, writeNewick } from './treeposition.js';

export const VERSION_CONTRACT = 'mv-tree-version/1';
export const REBUILD_JOB = 'mv-rebuild-job/1';
export const REBUILD_RESULT = 'mv-rebuild-result/1';
export const MAX_NAME = 80, MAX_LABEL = 120, MAX_NOTE = 4000, MAX_TIPS = 20000;
export const MIN_REBUILD_TIPS = 4;           // IQ-TREE needs at least 4 sequences
export const MAX_RESULT_BYTES = 8 * 1048576;
const TIPID = /^[A-Za-z0-9_.'-]{1,80}$/;     // as tree files allow (contract/treereview.js)
// A label must survive Newick, NEXUS, PHYLIP and CSV once exported: no brackets, quotes, separators or line breaks.
const LABEL = /^[^(),:;[\]'"\r\n\t]{1,120}$/;

export const emptyState = () => ({ drop: [], rename: {}, outgroup: [], note: '' });

// The state in one canonical form: lists sorted and without repeats, empty renames removed.
export function normaliseState(s = {}) {
  const list = x => [...new Set((Array.isArray(x) ? x : []).map(String))].sort();
  const rename = {};
  for (const k of Object.keys(s.rename || {}).sort()) { const v = String(s.rename[k] ?? '').trim().replace(/\s+/g, ' '); if (v) rename[k] = v; }
  return { drop: list(s.drop), rename, outgroup: list(s.outgroup), note: String(s.note ?? '').trim() };
}

// Errors in a state; with tipIds (every tip of the tree), also tips the tree does not have.
export function validateState(s, tipIds = null) {
  const e = [];
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['the version must be an object'];
  for (const k of ['drop', 'outgroup']) {
    if (!Array.isArray(s[k])) { e.push(`${k} must be a list of tips`); continue; }
    if (s[k].length > MAX_TIPS) e.push(`${k} lists too many tips`);
    const bad = s[k].filter(t => !TIPID.test(String(t)));
    if (bad.length) e.push(`${k}: ${bad.slice(0, 3).join(', ')} ${bad.length > 1 ? 'are not tip ids' : 'is not a tip id'}`);
  }
  if (!s.rename || typeof s.rename !== 'object' || Array.isArray(s.rename)) e.push('rename must map tips to labels');
  else {
    const ks = Object.keys(s.rename);
    if (ks.length > MAX_TIPS) e.push('rename lists too many tips');
    for (const k of ks.slice(0, MAX_TIPS)) {
      if (!TIPID.test(k)) { e.push(`rename: ${k.slice(0, 30)} is not a tip id`); continue; }
      if (!LABEL.test(String(s.rename[k]))) e.push(`rename ${k}: a label is 1-${MAX_LABEL} characters without ( ) , : ; [ ] quotes or line breaks`);
      if (e.length > 20) break;
    }
  }
  if (typeof (s.note ?? '') !== 'string' || String(s.note ?? '').length > MAX_NOTE) e.push(`note must be text of at most ${MAX_NOTE} characters`);
  if (Array.isArray(s.drop) && Array.isArray(s.outgroup)) {
    const d = new Set(s.drop), both = s.outgroup.filter(t => d.has(t));
    if (both.length) e.push(`${both.slice(0, 3).join(', ')}: a dropped tip cannot be in the outgroup`);
  }
  if (tipIds && Array.isArray(s.drop) && Array.isArray(s.outgroup) && s.rename && typeof s.rename === 'object') {
    const ids = tipIds instanceof Set ? tipIds : new Set(tipIds);
    const unknown = [...s.drop, ...s.outgroup, ...Object.keys(s.rename)].filter(t => !ids.has(t));
    if (unknown.length) e.push(`${unknown.length} tip${unknown.length > 1 ? 's are' : ' is'} not on this tree (e.g. ${unknown.slice(0, 3).join(', ')})`);
    const kept = [...ids].filter(t => !s.drop.includes(t)).length;
    if (kept < 3) e.push('keep at least 3 tips');
  }
  return e.slice(0, 30);
}

// What a rebuild depends on: the tips kept and the root. Renames and notes do not need a new tree.
export const topologyPart = s => { const n = normaliseState(s); return { drop: n.drop, outgroup: n.outgroup }; };
export const keptTips = (tipIds, s) => { const d = new Set((s && s.drop) || []); return [...tipIds].filter(t => !d.has(t)); };

// ---------------------------------------------------------------- pruning and rooting
// The tree with only the kept tips. A branching point left with one branch is removed and its two branch lengths
// added together; the support label kept is the lower node's (it describes the same split once the other side is gone).
export function pruneNewick(newick, keep) {
  const k = keep instanceof Set ? keep : new Set(keep);
  const prune = n => {
    if (!n.children) return k.has(n.name) ? n : null;
    const kids = n.children.map(prune).filter(Boolean);
    if (!kids.length) return null;
    if (kids.length === 1) {
      const c = kids[0];
      return { ...c, len: (n.len == null && c.len == null) ? null : (Number(n.len) || 0) + (Number(c.len) || 0) };
    }
    return { ...n, children: kids };
  };
  let root = prune(parseNewick(newick));
  if (!root) throw new Error('no tips left');
  if (root.children) root = { ...root, len: null };
  return writeNewick(root);
}

const leaves = n => n.children ? n.children.flatMap(leaves) : [n.name];

// Roots the tree on the branch above the outgroup. Returns { newick, exact, extra } where exact is false when the
// outgroup is not one group on the tree; the root then goes above the smallest group that holds all of it, and
// extra lists the other tips that had to come along. Branch lengths and support labels move with their branches.
export function rerootNewick(newick, outgroup) {
  const og = new Set(outgroup);
  const root = parseNewick(newick);
  const all = leaves(root);
  if (!og.size || all.every(t => og.has(t))) return { newick: writeNewick(root), exact: true, extra: [] };
  if ([...og].some(t => !all.includes(t))) throw new Error('an outgroup tip is not on the tree');
  // Unrooted graph: nodes with edges {to, len, label}. The label of an edge is the support of the split it makes.
  let nid = 0; const nodes = [];
  const mk = name => { const v = { id: nid++, name, edges: [] }; nodes.push(v); return v; };
  const link = (a, b, len, label) => { a.edges.push({ to: b, len, label }); b.edges.push({ to: a, len, label }); };
  const build = n => {
    const v = mk(n.children ? '' : n.name);
    if (n.children) for (const c of n.children) { const w = build(c); link(v, w, c.len, c.children ? c.name : ''); }
    return v;
  };
  const top = build(root);
  if (top.edges.length === 2) {    // a rooted tree's root is not a real branching point: join its two branches
    const [e1, e2] = top.edges, a = e1.to, b = e2.to;
    a.edges = a.edges.filter(x => x.to !== top); b.edges = b.edges.filter(x => x.to !== top);
    const len = (e1.len == null && e2.len == null) ? null : (Number(e1.len) || 0) + (Number(e2.len) || 0);
    link(a, b, len, e1.label || e2.label);
  }
  // Hang the tree from an ingroup tip, then find the branch whose lower side is exactly the outgroup (or the
  // smallest side that holds all of it).
  const start = nodes.find(v => v.name && !og.has(v.name));
  const below = new Map();
  const count = (v, from) => {
    let tot = v.name ? 1 : 0, hit = v.name && og.has(v.name) ? 1 : 0;
    for (const e of v.edges) if (e.to !== from) { const r = count(e.to, v); tot += r[0]; hit += r[1]; }
    below.set(v, [tot, hit]); return [tot, hit];
  };
  count(start, null);
  let best = null;
  const find = (v, from) => {
    for (const e of v.edges) if (e.to !== from) {
      const [tot, hit] = below.get(e.to);
      if (hit === og.size && (!best || tot < best.tot)) best = { a: v, b: e.to, e, tot };
      find(e.to, v);
    }
  };
  find(start, null);
  const { a, b, e } = best;
  const half = e.len == null ? null : Number(e.len) / 2;
  const out = (v, from, len, label) => {
    const kids = v.edges.filter(x => x.to !== from).map(x => out(x.to, v, x.len, x.label));
    return kids.length ? { name: label || '', len, children: kids } : { name: v.name, len, children: null };
  };
  const sideB = out(b, a, half, e.label), sideA = out(a, b, half, e.label);
  const newRoot = { name: '', len: null, children: [sideB, sideA] };
  const extra = leaves(sideB).filter(t => !og.has(t));
  return { newick: writeNewick(newRoot), exact: extra.length === 0, extra };
}

// The version's tree as drawn without rebuilding: pruned, then rooted on the version's outgroup if it has one.
export function versionNewick(masterNewick, tipIds, s) {
  const keep = new Set(keptTips(tipIds, s));
  const pruned = pruneNewick(masterNewick, keep);
  const og = ((s && s.outgroup) || []).filter(t => keep.has(t));
  if (!og.length) return { newick: pruned, exact: true, extra: [] };
  return rerootNewick(pruned, og);
}

// ---------------------------------------------------------------- rebuild results
const str = (x, max = 4000) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;
const DOI = /^10\.\d{4,9}\/\S+$/;
export function validateRebuildResult(r, job) {
  const e = [];
  if (!r || typeof r !== 'object') return ['the result must be a JSON object'];
  if (r.contract !== REBUILD_RESULT) e.push(`contract must be ${REBUILD_RESULT}`);
  if (!r.engine || !str(r.engine.name, 200) || !str(r.engine.version, 200)) e.push('engine needs name and version');
  if (!r.tree || r.tree.id !== job.tree.id || r.tree.sha256 !== job.tree.sha256) e.push('the result must name the tree file it was built from (tree.id and tree.sha256 of the job)');
  if (!r.version || r.version.state_sha256 !== job.version.state_sha256) e.push('the result must name the version state it was built from (version.state_sha256 of the job)');
  let tipsOnTree = [];
  if (!str(r.newick, MAX_RESULT_BYTES)) e.push('newick is missing');
  else {
    try { tipsOnTree = leaves(parseNewick(r.newick)); } catch (x) { e.push(`newick: ${x.message}`); }
    const d = new Set(job.drop);
    const dropped = tipsOnTree.filter(t => d.has(t));
    if (dropped.length) e.push(`the rebuilt tree still has ${dropped.length} dropped tip(s), e.g. ${dropped.slice(0, 3).join(', ')}`);
    if (new Set(tipsOnTree).size !== tipsOnTree.length) e.push('a tip appears twice in the rebuilt tree');
    if (tipsOnTree.length < MIN_REBUILD_TIPS) e.push(`the rebuilt tree has fewer than ${MIN_REBUILD_TIPS} tips`);
    if (Number.isInteger(r.tips) && r.tips !== tipsOnTree.length) e.push('tips does not match the tree');
  }
  if (!str(r.model, 2000)) e.push('model (the substitution model used) is missing');
  if (!r.support || typeof r.support !== 'object' || !str(r.support.what, 500)) e.push('support must say what the node labels are (support.what)');
  const a = r.alignment || {};
  if (!Number.isInteger(a.sequences) || !Number.isInteger(a.columns) || !/^[0-9a-f]{64}$/.test(a.sha256 || '') || !str(a.about, 2000))
    e.push('alignment needs sequences, columns, sha256 and about (what was analysed)');
  if (a.data_gz_base64 != null && typeof a.data_gz_base64 !== 'string') e.push('alignment.data_gz_base64 must be text');
  const m = r.methods || {};
  if (!Array.isArray(m.steps) || !m.steps.length || m.steps.some(s => !s || !str(s.title, 300) || !str(s.text, 4000)
      || (s.cite !== undefined && (!Array.isArray(s.cite) || s.cite.some(c => !c || !str(c.ref, 500) || !DOI.test(String(c.doi)))))))
    e.push('methods needs steps, each with title and text, and citations as {ref, doi}');
  if (m.commands !== undefined && (!Array.isArray(m.commands) || m.commands.some(c => typeof c !== 'string'))) e.push('methods.commands must be a list of strings');
  if (!Array.isArray(r.credits) || !r.credits.length || r.credits.some(c => !str(c, 500))) e.push('credits must list every program and method used (project rule)');
  if (r.warnings !== undefined && (!Array.isArray(r.warnings) || r.warnings.some(w => !str(w, 2000)))) e.push('warnings must be a list of text');
  return e.slice(0, 30);
}
