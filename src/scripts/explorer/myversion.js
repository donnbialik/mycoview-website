// "My version" of a reviewer tree: pure helpers shared by the tree page and the tests (no page code here).
// The rules and the pruning/rooting live in explorer/contract/treeversion.js.
import { keptTips, versionNewick } from '../../../explorer/contract/treeversion.js';

const bare = o => String(o).replace(/^genbank:/, '');

// The tree file as the person's version: their tips, their names, their root, and either the pruned master tree or
// the rebuilt tree. The result has the shape of a tree file, so treeexport.buildPackage turns it into a package.
// version: { id, name, state }; rebuild: the full rebuild result (mv-rebuild-result/1, with id and created_at) or null.
export function versionBundle(bundle, version, rebuild = null) {
  const F = bundle.tip_fields, iName = F.indexOf('name');
  const allIds = bundle.tips.map(t => t[0]);
  const state = version.state;
  const kept = new Set(keptTips(allIds, state));
  const master_names = {};
  const tips = bundle.tips.filter(t => kept.has(t[0])).map(t => {
    const r = state.rename[t[0]];
    if (!r || r === t[iName]) return t;
    master_names[t[0]] = t[iName];
    const c = [...t]; c[iName] = r; return c;
  });
  const keep = o => Object.fromEntries(Object.entries(o || {}).filter(([k]) => kept.has(k)));
  const ownOutgroup = state.outgroup.filter(t => kept.has(t));
  let newick, reroot = null;
  if (rebuild) newick = rebuild.newick;
  else { const v = versionNewick(bundle.newick, allIds, state); newick = v.newick; reroot = { exact: v.exact, extra: v.extra }; }
  const out = {
    ...bundle,
    id: `${bundle.id}-v${version.id}`,
    title: `${bundle.title}: version "${version.name}"`,
    tips, newick,
    review: keep(bundle.review),
    papers: keep(bundle.papers),
    tip_records: bundle.tip_records ? keep(bundle.tip_records) : undefined,
    outgroups: ownOutgroup.length ? ownOutgroup : (bundle.outgroups || []).filter(o => kept.has(bare(o))),
    counts: { ...(bundle.counts || {}), tips: tips.length, needs_review: Object.keys(keep(bundle.review)).length },
    version: {
      id: version.id, name: version.name, kind: rebuild ? 'rebuilt' : 'pruned', master_id: bundle.id, master_tips: allIds.length,
      dropped: allIds.length - tips.length, renamed: Object.keys(master_names).length, outgroup: ownOutgroup, note: state.note || '',
      master_names, reroot,
      rebuild: rebuild ? { id: rebuild.id, created_at: rebuild.created_at, model: rebuild.model, engine: rebuild.engine, log_likelihood: rebuild.log_likelihood ?? null,
        warnings: rebuild.warnings || [], support: rebuild.support } : null,
    },
  };
  // Branch-by-branch numbers of the master tree describe the master tree's branches: not carried into a version.
  delete out.concordance; delete out.clock; delete out.review_applied;
  if (rebuild) {
    out.model = rebuild.model;
    out.methods = rebuild.methods;
    const { data_gz_base64, ...aln } = rebuild.alignment;
    out.alignment = aln;
    if (Array.isArray(rebuild.partitions) && rebuild.partitions.length) {
      out.loci = rebuild.partitions.map(p => p[0]);
      out.alignment_lengths = Object.fromEntries(rebuild.partitions.map(([l, a, b]) => [l, b - a + 1]));
    }
    out.credits = [...new Set([...(bundle.credits || []), ...(rebuild.credits || [])])];
  } else if (bundle.methods && Array.isArray(bundle.methods.steps)) {
    const n = allIds.length - tips.length;
    out.methods = { ...bundle.methods, steps: [...bundle.methods.steps, { title: 'Your version (pruned, not rebuilt)',
      text: `${n} of the ${allIds.length} tips were cut out of the finished tree above; a branching point left with one branch was removed and its two branch lengths added. `
        + (ownOutgroup.length ? `The tree was then rooted on ${ownOutgroup.length} tip(s) chosen by the person who made this version. ` : '')
        + 'Branch lengths and support values are the master tree\'s; the tree was not inferred again from these tips.' }] };
  }
  return out;
}

// A gzip-compressed, base64 FASTA (rebuild results carry the alignment they analysed this way) -> Map(tip -> sequence).
export async function rowsFromGzBase64(b64) {
  const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const text = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const rows = new Map(); let id = null, seq = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('>')) { if (id) rows.set(id, seq.join('')); id = line.slice(1).trim().split(/\s+/)[0]; seq = []; }
    else if (id) seq.push(line.trim());
  }
  if (id) rows.set(id, seq.join(''));
  return rows;
}

// Counts for the version bar.
export function versionCounts(state) {
  return { drop: state.drop.length, rename: Object.keys(state.rename).length, outgroup: state.outgroup.length };
}
