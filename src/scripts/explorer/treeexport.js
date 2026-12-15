// "Download for publication": one zip per tree revision with what journals usually ask for in a phylogeny paper's
// supplement: a sequence table, the tree in Newick and NEXUS, the alignment (FASTA, NEXUS, PHYLIP; per locus and
// combined, with a partition file), a methods paragraph with every program, version, setting and citation, a figure,
// credits, and checksums. Built in the browser from the tree file the page already has; nothing runs on the server.
// Pure functions (no DOM) so the tests can run them; tree.js gathers the inputs and saves the zip.

const enc = new TextEncoder();
const esc1 = s => String(s).replace(/[\r\n]+/g, ' ');

// ---------------------------------------------------------------- zip (any unzip tool opens it)
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
// Each file is deflated when the browser can (CompressionStream), else stored; method 8 / 0 per file.
async function deflate(data) {
  if (typeof CompressionStream !== 'function') return null;
  const out = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  return out.length < data.length ? out : null;
}
export async function zip(files, when = new Date()) {
  const dosTime = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const dosDate = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], central = []; let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const packed = await deflate(data), body = packed || data, method = packed ? 8 : 0;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, method, true);
    head.setUint16(10, dosTime, true); head.setUint16(12, dosDate, true); head.setUint32(14, crc, true);
    head.setUint32(18, body.length, true); head.setUint32(22, data.length, true); head.setUint16(26, name.length, true);
    parts.push(new Uint8Array(head.buffer), name, body);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, body.length, true);
    c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const size = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0)); let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

// ---------------------------------------------------------------- tree formats
const nexName = s => /^[A-Za-z0-9_.]+$/.test(s) && !/^\d+$/.test(s) ? s : `'${String(s).replace(/'/g, "''")}'`;
// Newick -> NEXUS: tip names and node labels (support values such as 91.6/100) quoted where NEXUS needs it.
export function newickToNexus(newick, tipIds, title) {
  const quoted = newick.trim().replace(/;?\s*$/, '').replace(/([(,)])([^(),:;]+)/g, (m, p, label) => p + nexName(label.trim()));
  return `#NEXUS\n[${title}]\nbegin taxa;\n  dimensions ntax=${tipIds.length};\n  taxlabels\n    ${tipIds.map(nexName).join('\n    ')}\n  ;\nend;\n\n`
    + `begin trees;\n  [Node labels: SH-aLRT/UFBoot support, as IQ-TREE wrote them.]\n  tree mycoview = [&R] ${quoted};\nend;\n`;
}

// The tree with tips labelled <name>_<accession>, characters Newick cannot hold replaced by _.
export function namedNewick(bundle) {
  const F = bundle.tip_fields, iName = F.indexOf('name'), names = new Map(bundle.tips.map(t => [String(t[0]), t[iName]]));
  const clean = x => String(x).replace(/[\s(),:;[\]'"]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return bundle.newick.trim().replace(/;?$/, ';').replace(/([(,])([^(),:;]+)/g, (m, p, id) => {
    const k = id.trim(); return names.has(k) ? `${p}${clean(`${names.get(k) || ''}_${k.replace(/^inat_/, 'iNat')}`)}` : m;
  }) + '\n';
}

// ---------------------------------------------------------------- alignments
export function locusRanges(bundle) {
  const out = []; let at = 1;
  for (const l of bundle.loci || []) { const n = (bundle.alignment_lengths || {})[l] || 0; out.push([l, at, at + n - 1]); at += n; }
  return out;
}
const fasta = rows => rows.map(([id, s]) => `>${id}\n${s.match(/.{1,80}/g).join('\n')}\n`).join('');
const phylip = rows => `${rows.length} ${rows[0][1].length}\n` + rows.map(([id, s]) => `${id}  ${s}\n`).join('');
function nexusData(rows, partitions) {
  return `#NEXUS\nbegin data;\n  dimensions ntax=${rows.length} nchar=${rows[0][1].length};\n  format datatype=dna missing=? gap=-;\n  matrix\n`
    + rows.map(([id, s]) => `    ${nexName(id)}  ${s}`).join('\n') + '\n  ;\nend;\n'
    + (partitions.length ? `\nbegin sets;\n${partitions.map(([l, a, b]) => `  charset ${l} = ${a}-${b};`).join('\n')}\nend;\n` : '');
}

// ---------------------------------------------------------------- text files
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = rows => rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n';
const EVIDENCE = { type: 'type specimen', published: 'published study', expert_vouchered: 'expert, with voucher', specialist_unvouchered: 'specialist, no voucher',
  expert_unvouchered: 'expert, no voucher', sequence_derived: 'named from the sequence', unknown: 'none found' };
const OUTCOME = { use: 'confirmed', rename: 'name corrected', exclude: "marked don't use", unsure: 'not sure' };

export function sequenceTable(bundle, tipOutcomes = {}) {
  const F = bundle.tip_fields, loci = bundle.loci || [];
  const V = bundle.version, master = (V && V.master_names) || {};
  const head = ['tip', 'name', ...(V ? ['name_in_master_tree'] : []), 'name_evidence', 'type', 'voucher', 'role', ...(loci.length ? loci.map(l => `${l}_record`) : ['record']),
    'paper', 'paper_url', 'flagged_for_review', 'review_status', 'reviewed_name'];
  const rows = [head];
  for (const row of bundle.tips) {
    const t = Object.fromEntries(F.map((f, i) => [f, row[i]])), r = (bundle.review || {})[t.id], p = (bundle.papers || {})[t.id] || {};
    const o = (tipOutcomes[t.id] || {}).outcome || {};
    const recs = new Map(((bundle.tip_records || {})[t.id] || []).map(([l, label]) => [l, label]));
    rows.push([t.id, t.name, ...(V ? [master[t.id] || t.name] : []), EVIDENCE[t.provenance] || t.provenance, t.provenance === 'type' ? 'yes' : '', t.specimen || '', t.role,
      ...(loci.length ? loci.map(l => recs.get(l) || '') : [t.id]), p.cite || '', p.url || '', r ? (r.assessment || 'yes') : '',
      o.status === 'answered' ? OUTCOME[o.choice] || o.choice : o.status === 'disputed' ? 'disputed' : r ? 'open' : '',
      o.status === 'answered' && o.choice === 'rename' ? o.detail || '' : '']);
  }
  return csv(rows);
}

export function methodsText(bundle) {
  const m = bundle.methods, refs = new Map();
  const cite = cs => (cs || []).map(c => { refs.set(c.doi, c.ref); return c.ref.split(',')[0]; }).join('; ');
  const lines = [`# ${{ final: '', draft: 'DRAFT ', pruned: 'PRUNED (not rebuilt) ', rebuilt: '' }[packageStatus(bundle)]}Methods: ${bundle.title}`, '',
    '_A starting point for your methods section, written from the build\'s own record. Edit it to your journal\'s style; check every value against your analysis._', ''];
  if (m && Array.isArray(m.steps)) {
    for (const s of m.steps) lines.push(`**${s.title}.** ${s.program ? `${s.program}${s.version ? ' ' + s.version : ''}. ` : ''}${s.text}${(s.cite || []).length ? ` (${cite(s.cite)})` : ''}`, '');
  } else lines.push(`Model: ${bundle.model || 'not recorded'}. Programs: ${Object.entries(bundle.programs || {}).map(([k, v]) => `${k} ${v}`).join('; ')}.`, '');
  if (bundle.support && bundle.support.thresholds) lines.push(`**Support.** ${bundle.support.thresholds}`, '');
  if (bundle.rule) lines.push(`**Names.** ${bundle.rule}`, '');
  if (m && (m.commands || []).length) lines.push('## Commands as run', '', '```', ...m.commands, '```', '');
  if (refs.size) lines.push('## References', '', ...[...refs].sort((a, b) => a[1].localeCompare(b[1])).map(([doi, ref]) => `- ${ref}. https://doi.org/${doi}`), '');
  return lines.join('\n');
}

// A package is FINAL only when the tree file says the reviewers' answers were applied and the tree rebuilt from them
// (review_applied, written by that rebuild); until then every package is a draft, whatever has been answered.
export const isFinal = bundle => !!(bundle.review_applied && bundle.review_applied.rebuilt);
// What a package is: the master tree (final or draft), or a person's own version (pruned from the master, or rebuilt
// from its kept tips by the analysis computer; myversion.js versionBundle).
export const packageStatus = bundle => bundle.version ? (bundle.version.kind === 'rebuilt' ? 'rebuilt' : 'pruned') : isFinal(bundle) ? 'final' : 'draft';
const SUFFIX = { final: '', draft: '-DRAFT', pruned: '-PRUNED', rebuilt: '-REBUILT' };
export function reviewCounts(bundle, tipOutcomes = {}) {
  const ids = bundle.tips.map(t => t[0]), flagged = Object.keys(bundle.review || {});
  const o = id => ((tipOutcomes[id] || {}).outcome || {});
  const answered = id => ['answered', 'answered by others', 'disputed'].includes(o(id).status);
  return { tips: ids.length, flagged: flagged.length, answered: flagged.filter(answered).length, open: flagged.filter(id => !answered(id)).length,
    disputed: flagged.filter(id => o(id).status === 'disputed').length,
    excluded: ids.filter(id => o(id).status === 'answered' && o(id).choice === 'exclude').length };
}
function versionHead(bundle, counts) {
  const V = bundle.version, rb = V.rebuild || {};
  const what = `${V.dropped} of the master tree's ${V.master_tips} tips left out, ${V.renamed} renamed${V.outgroup.length ? `, rooted on ${V.outgroup.length} outgroup tip${V.outgroup.length > 1 ? 's' : ''} you chose` : ''}`;
  const review = counts.flagged ? ` Of the ${counts.flagged} tips flagged for review that you kept, ${counts.open} still have no answer.` : '';
  return V.kind === 'rebuilt'
    ? [`**Your version "${esc1(V.name)}", REBUILT** on ${String(rb.created_at || '').slice(0, 10)} by the analysis computer from the ${counts.tips} tips you kept (${what}). `
      + `The tree, its branch lengths and its support values were inferred again from these tips alone (model ${esc1(rb.model || bundle.model || '')}); see \`methods.md\`.${review}`, '',
      ...(rb.warnings && rb.warnings.length ? ['Warnings from the rebuild:', ...rb.warnings.map(w => `- ${esc1(w)}`), ''] : [])]
    : [`> **Your version "${esc1(V.name)}", PRUNED, NOT REBUILT.** ${what}. The tips were cut out of the finished master tree: branch lengths and support values `
      + 'are the master tree\'s, measured with every tip present, and can differ once the tree is inferred from these tips alone. '
      + `For a paper, press "Rebuild my version" on the tree page (or re-run the analysis on these tips with the commands in \`methods.md\`).${review}`, '',
      ...(V.reroot && !V.reroot.exact ? [`> Your outgroup is not one group on this tree, so the root was put above the smallest group that holds all of it, which also holds ${V.reroot.extra.length} other tip(s): ${V.reroot.extra.slice(0, 10).join(', ')}${V.reroot.extra.length > 10 ? ', …' : ''}.`, ''] : [])];
}
function readme(bundle, meta, files, counts, site) {
  const loci = bundle.loci || [], final = isFinal(bundle), V = bundle.version;
  return [`# ${({ final: '', draft: 'DRAFT: ', pruned: 'PRUNED (not rebuilt): ', rebuilt: '' })[packageStatus(bundle)]}${bundle.title}`, '',
    ...(V ? versionHead(bundle, counts) : final ? [`**Final**: built after the reviewers' answers were applied (${esc1(bundle.review_applied.note || '')}).`, '']
      : ['> **DRAFT. Not for publication as it stands.** The tree has not yet been rebuilt with the reviewers\' answers. '
        + `${counts.open ? `${counts.open} of the ${counts.flagged} flagged tips still have no answer${counts.disputed ? `, and ${counts.disputed} have answers that disagree` : ''}. ` : `All ${counts.flagged} flagged tips have an answer${counts.disputed ? ` (${counts.disputed} disputed)` : ''}. `}`
        + 'When every flagged tip is answered, the owner applies the answers and the tree is rebuilt; packages downloaded from that revision are final.', '']),
    V ? `A personal version of revision \`${V.master_id}\` of the MycoView reviewer tree \`${meta.series || V.master_id}\`, downloaded ${new Date().toISOString().slice(0, 10)} from ${site}. The master tree and other people's work are unchanged.${V.note ? ` Your note: ${esc1(V.note)}` : ''}`
      : `Revision \`${bundle.id}\` of the MycoView reviewer tree \`${meta.series || bundle.id}\`, downloaded ${new Date().toISOString().slice(0, 10)} from ${site}.`, '',
    '## Status: read this first', '',
    `This tree is **computationally generated**. ${counts.flagged} of ${counts.tips} tips are flagged for expert review; reviewers have answered ${counts.answered} of those so far`
      + `${counts.excluded ? `, and marked ${counts.excluded} "don't use"` : ''}. The review status of every tip is in \`table_sequences.csv\`.`,
    V && V.kind === 'rebuilt' ? 'Before publishing, check the flagged tips you kept and the warnings above, and cite the programs in `credits.md`.'
      : 'Before publishing, resolve the flagged tips, drop the ones you would not use, and **re-run the analysis** without them (the commands are in `methods.md`): removing tips from a finished tree is not the same as building it without them.', '',
    '## Files', '', ...files.map(([f, what]) => `- \`${f}\`: ${what}`), '',
    '## Depositing', '',
    'Most journals want the alignment and tree in a permanent public archive (for example Zenodo, Dryad or TreeBASE), cited in the paper, and the GenBank accession of every sequence in a table. '
      + 'Check your journal\'s instructions for authors; requirements differ.', '',
    '## Notes', '',
    ...(V && V.kind === 'rebuilt' ? [`- The alignment is exactly what the rebuild analysed: ${esc1((bundle.alignment && bundle.alignment.about) || '')}`]
      : loci.length ? [`- The combined alignment is the trimmed concatenation the tree was inferred from, loci in this order: ${locusRanges(bundle).map(([l, a, b]) => `${l} ${a}-${b}`).join(', ')}. A specimen without a locus has gaps there.`]
      : ['- The alignment is the MAFFT output **before** trimAl; the tree was inferred after trimAl -gappyout (see `methods.md`). Run that command on it to get the exact columns used.']),
    ...(V && Object.keys(V.master_names || {}).length ? ['- Renamed tips: `name` is your name for the tip, `name_in_master_tree` the name the master tree gives it.'] : []),
    '- Tip names are GenBank accessions (iNaturalist observations as inat_<number>). The sequence table gives each tip\'s name and evidence.',
    '- Node labels in the tree files are support values: SH-aLRT/UFBoot.',
    '- `checksums.sha256` lists a SHA-256 for every file.', ''].join('\n');
}

// Everything in the package, as [{ name, data }]. alignmentRows: Map(tip -> aligned sequence) or null. svg: the drawn
// tree as SVG text, or null. tipOutcomes: answers.tips from the page (what this reader may see).
export async function buildPackage({ bundle, meta = {}, tipOutcomes = {}, alignmentRows = null, svg = null, site = 'https://mycoview.com' }) {
  const dir = `${bundle.id}-publication${SUFFIX[packageStatus(bundle)]}`, ids = bundle.tips.map(t => t[0]);
  const files = [], list = [], V = bundle.version;
  const add = (name, data, what) => { files.push({ name: `${dir}/${name}`, data }); list.push([name, what]); };
  add('table_sequences.csv', sequenceTable(bundle, tipOutcomes), 'one row per tip: name, the evidence for the name, type status, voucher, GenBank record(s) per locus, source paper, and its review status');
  add('tree.nwk', bundle.newick.trim().replace(/;?$/, ';') + '\n', 'the tree in Newick, with SH-aLRT/UFBoot support as node labels');
  add('tree.nex', newickToNexus(bundle.newick, ids, bundle.title), 'the same tree in NEXUS');
  add('tree_with_names.nwk', namedNewick(bundle), 'the same tree with each tip labelled name_accession (for drawing a figure; the other files use the accession alone)');
  if (bundle.outgroups && bundle.outgroups.length) add('outgroup.txt', bundle.outgroups.map(o => o.replace(/^genbank:/, '')).join('\n') + '\n', 'the tips the tree is rooted on');
  if (alignmentRows && alignmentRows.size) {
    const rows = ids.filter(id => alignmentRows.has(id)).map(id => [id, alignmentRows.get(id)]);
    const parts = locusRanges(bundle).filter(([, a, b]) => b >= a);
    const stem = parts.length ? 'alignment_combined' : 'alignment', exact = V && V.kind === 'rebuilt';
    add(`${stem}.fasta`, fasta(rows), exact ? 'the alignment the rebuilt tree was inferred from (FASTA)' : parts.length ? 'the combined alignment the tree was inferred from (FASTA)' : 'the alignment (FASTA; before trimming, see the notes below)');
    add(`${stem}.nex`, nexusData(rows, parts), 'the same alignment in NEXUS' + (parts.length ? ', with a charset per locus' : ''));
    add(`${stem}.phy`, phylip(rows), 'the same alignment in relaxed PHYLIP');
    if (parts.length) {
      add('partitions.nex', `#NEXUS\nbegin sets;\n${parts.map(([l, a, b]) => `  charset ${l} = ${a}-${b};`).join('\n')}\nend;\n`, 'the partition file (one partition per locus, NEXUS sets block, as IQ-TREE reads it)');
      add('partitions.txt', parts.map(([l, a, b]) => `DNA, ${l} = ${a}-${b}`).join('\n') + '\n', 'the same partitions in RAxML style');
      for (const [l, a, b] of parts) {
        const sub = rows.map(([id, s]) => [id, s.slice(a - 1, b)]).filter(([, s]) => /[ACGTRYKMSWBDHVN]/i.test(s));
        if (sub.length) add(`loci/${l}.fasta`, fasta(sub), `${l} alone (${sub.length} specimens with it)`);
      }
    }
  }
  if (bundle.concordance && bundle.concordance.branches) {
    add('concordance.csv', csv([['branch (tips on its smaller side)', 'gCF', 'sCF'], ...Object.entries(bundle.concordance.branches).map(([k, v]) => [k, v.gCF ?? '', v.sCF ?? ''])]),
      'gene and site concordance factors for each branch');
  }
  add('methods.md', methodsText(bundle), 'a methods paragraph to edit: each step with program, version, settings and citation, the exact commands, and a reference list');
  if (svg) add('figure.svg', svg, 'the tree as drawn on the page when downloaded (vector; opens in Illustrator, Inkscape or a browser, and prints to PDF)');
  add('credits.md', [`# Credits`, '', ...(bundle.credits || []).map(c => `- ${c}`), `- Package: MycoView (${site}); placement and tree pipeline: https://github.com/donnbialik/mycoview-placement`, ''].join('\n'),
    'every program, method and data source used, to cite or acknowledge');
  const counts = reviewCounts(bundle, tipOutcomes);
  files.unshift({ name: `${dir}/README.md`, data: readme(bundle, meta, [['README.md', 'this file'], ...list, ['checksums.sha256', 'a SHA-256 for every file']], counts, site) });
  const sums = [];
  for (const f of files) {
    const d = await crypto.subtle.digest('SHA-256', typeof f.data === 'string' ? enc.encode(f.data) : f.data);
    sums.push(`${[...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')}  ${f.name.slice(dir.length + 1)}`);
  }
  files.push({ name: `${dir}/checksums.sha256`, data: sums.join('\n') + '\n' });
  return { name: `${dir}.zip`, files };
}
