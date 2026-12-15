// Reading aids for the reviewer tree viewer (/explorer/tree/): fold same-name groups into triangles, approximate ages,
// branch-support advice, colour zones behind clades, and fitting the whole tree in the window. Everything here changes
// only what is drawn on this screen; nothing is sent to the server. Colour zones are kept in this browser only.
// Drawing primitives (triangles, coloured bands) are the Dikarya tree viewer's own (Alan Rockefeller, MIT).
import { esc } from './common.js';

const SVGNS = 'http://www.w3.org/2000/svg';
export const idOf = d => (d.data && (d.data.__original_name || d.data.name)) || d.name;
const isLeaf = d => !(d.children && d.children.length);
export const fmtAge = v => v >= 10 ? Math.round(v).toString() : v >= 1 ? v.toFixed(1) : v.toFixed(2);

export function rootOf() {
  const sel = window.d3v7.select('#tree-container g.node');
  if (sel.empty()) return null;
  let r = sel.datum(); while (r.parent) r = r.parent;
  return r;
}
function leavesOf(d) { const out = []; const walk = n => { if (isLeaf(n)) out.push(n); else n.children.forEach(walk); }; walk(d); return out; }
const blen = d => { const v = parseFloat(d.data && d.data.attribute); return Number.isFinite(v) ? v : 0; };

// ------------------------------------------------------------------ ages
// Root distance of every node, then a node's depth = mean distance from it down to its tips (substitutions per site).
let rootDist = null;
function computeRootDist(root) { rootDist = new Map(); const walk = (n, acc) => { rootDist.set(n, acc); (n.children || []).forEach(k => walk(k, acc + blen(k))); }; walk(root, 0); }
export function nodeDepth(d) {
  if (!rootDist || !rootDist.has(d)) computeRootDist(rootOf());
  const tips = leavesOf(d); if (!tips.length) return 0;
  const base = rootDist.get(d) || 0;
  return tips.reduce((s, t) => s + (rootDist.get(t) - base), 0) / tips.length;
}
export function ageOf(d, clock) {
  if (!clock) return null;
  const depth = nodeDepth(d);
  return { depth, mid: depth / clock.rate_per_site_per_myr, young: depth / clock.rate_high, old: depth / clock.rate_low };
}
export const within = (d, top) => { for (let n = d; n; n = n.parent) if (n === top) return true; return false; };
export function ageHtml(d, clock, top = null) {
  const a = ageOf(d, clock); if (!a) return '';
  if (top && !within(d, top)) return `<h3>Approximate age</h3><p class="small muted">Not given here: this branching point is outside the genus, where ITS sequences cannot be lined up reliably, so an age from ITS would mean little.</p>`;
  return `<h3>Approximate age</h3>
    <p class="small">About <strong>${fmtAge(a.mid)} million years</strong> (range ${fmtAge(a.young)} to ${fmtAge(a.old)}). How: the tips are on average ${a.depth.toFixed(4)} substitutions per site below this branching point; divided by an ITS rate of ${clock.rate_per_site_per_myr * 1000} substitutions per site per billion years (range ${clock.rate_low * 1000} to ${clock.rate_high * 1000}).
    <a href="${esc(clock.url)}" target="_blank" rel="noopener noreferrer">Rates: ${esc(clock.source.split(')')[0])}) ↗</a></p>
    <p class="small muted">${esc(clock.caveat)}</p>`;
}
// Age labels on the larger clades (one label per clade of at least minTips tips, so the tree stays readable).
export function drawAges(on, clock, top = null) {
  document.querySelectorAll('#tree-container .tv-age').forEach(e => e.remove());
  if (!on || !clock) return;
  const g = document.querySelector('#tree-container .phylotree-container'); const root = rootOf(); if (!g || !root) return;
  computeRootDist(root);
  const total = leavesOf(root).length, minTips = Math.max(4, Math.round(total / 150));
  const font = tipFont();
  window.d3v7.selectAll('#tree-container g.internal-node, #tree-container g.node').each(d => {
    if (!d || isLeaf(d) || d.notshown || d.hidden || !d.parent || (top && !within(d, top))) return;
    if ((d.__leafCount || leavesOf(d).length) < minTips) return;
    const a = ageOf(d, clock); if (!a || !(a.mid > 0)) return;
    const t = document.createElementNS(SVGNS, 'text');
    t.setAttribute('class', 'tv-age'); t.setAttribute('x', d.screen_x - 3); t.setAttribute('y', d.screen_y + font * 0.95);
    t.setAttribute('text-anchor', 'end'); t.style.fontSize = (font * 0.8) + 'px';
    t.textContent = `~${fmtAge(a.mid)} Mya`;
    const tip = document.createElementNS(SVGNS, 'title'); tip.textContent = `About ${fmtAge(a.mid)} million years ago (range ${fmtAge(a.young)}–${fmtAge(a.old)}). Click the branching point for how this is worked out.`;
    t.appendChild(tip); t.__node = d; g.appendChild(t);
  });
}
function tipFont() {
  const t = document.querySelector('#tree-container text.phylotree-node-text');
  const px = t ? parseFloat(getComputedStyle(t).fontSize) : 12;
  return Number.isFinite(px) && px > 0 ? px : 12;
}

// ------------------------------------------------------------------ branch support
export function supportOf(viewer, d) {
  const dual = typeof viewer._extractDualSupport === 'function' ? viewer._extractDualSupport(d) : null;
  if (dual) return { alrt: dual.alrt, ufboot: dual.ufboot };
  const m = String((d.data && d.data.name) || '').match(/^([\d.]+)\/([\d.]+)$/);
  return m ? { alrt: Number(m[1]), ufboot: Number(m[2]) } : null;
}
export const weakSupport = s => s && (s.ufboot < 95 || s.alrt < 80);
// Mark weak support values so they read as clickable advice.
export function markSupport(viewer) {
  window.d3v7.selectAll('#tree-container text.node-support-value').each(function () {
    const g = this.parentNode, d = g && g.__data__; if (!d) return;
    const s = supportOf(viewer, d);
    this.classList.toggle('tv-weak', Boolean(weakSupport(s)));
    if (!this.querySelector('title')) { const t = document.createElementNS(SVGNS, 'title'); t.textContent = weakSupport(s) ? 'Weak support: click for ways to improve it' : 'Well supported: click for what this means'; this.appendChild(t); }
  });
}
// Advice for one branch, from what the file holds: support, the branch's length, and the sequences in the clade.
export function supportHtml(viewer, d, { tips, review, bundle, acc }) {
  const s = supportOf(viewer, d); if (!s) return '<p class="small">This branching point carries no support value.</p>';
  const sup = bundle.support || {};
  const leaves = leavesOf(d).map(idOf), n = leaves.length;
  const bpList = leaves.map(id => (tips[id] || {}).bp).filter(v => v > 0).sort((a, b) => a - b);
  const bpMed = bpList.length ? bpList[Math.floor(bpList.length / 2)] : 600;
  const L = blen(d), changes = L * bpMed;
  const short = leaves.filter(id => (tips[id] || {}).bp > 0 && tips[id].bp < 0.75 * bpMed);
  const amb = leaves.filter(id => (tips[id] || {}).ambiguous >= 5);
  // Tips whose own branch is far longer than the clade's typical tip branch: possible bad read, mix-up or contamination.
  // "Long" = longer than 95% of all tip branches in the tree.
  const cut = longTipCut();
  const longTips = leavesOf(d).filter(t => blen(t) > cut).map(idOf);
  const red = leaves.filter(id => review[id]);
  const list = ids => ids.slice(0, 8).map(id => `<a href="#" data-goto="${esc(id)}">${esc(acc(id))}</a>`).join(', ') + (ids.length > 8 ? ` and ${ids.length - 8} more` : '');
  const strong = !weakSupport(s);
  const multi = Array.isArray(bundle.loci) && bundle.loci.length > 1;
  const conc = concordanceOf(d, tips, bundle);
  const tips_ = [];
  if (!strong) {
    if (multi) tips_.push(`<li><strong>More loci for the specimens here.</strong> Many specimens on this tree have only ITS and LSU. ${esc(bundle.loci.slice(2).join(', '))} sequenced for a few collections on each side of this split would test it.</li>`);
    else if (changes < 1) tips_.push(`<li><strong>Add a second gene.</strong> This branch is ${L.toFixed(4)} substitutions per site long: less than one base change across a ${bpMed}-base ITS. No amount of ITS will support it. A protein-coding gene that the genus's papers already sequence (for example <em>TEF1</em> or <em>RPB2</em>) for a few collections on each side of this split would.</li>`);
    else if (changes < 3) tips_.push(`<li><strong>Few changes hold it up.</strong> The branch is about ${changes.toFixed(1)} base changes long in a ${bpMed}-base ITS, so one odd base in one sequence can flip it. A second gene would help (see above), and so would full-length sequences.</li>`);
    else tips_.push(`<li><strong>Conflicting signal.</strong> The branch is long enough (about ${changes.toFixed(1)} base changes) but the sequences disagree about it. That usually means one or more sequences pull it apart${short.length || amb.length || longTips.length ? ': look at the ones listed below first, and try the tree without them' : ', or the group sits between two others and the data cannot tell which it belongs with'}.</li>`);
    if (short.length) tips_.push(`<li><strong>Short sequences (${short.length}):</strong> ${list(short)}. Under three quarters of the clade's usual length (${bpMed} bases), so they carry less information and can sit anywhere. Re-sequence or leave them out of the tree build.</li>`);
    if (amb.length) tips_.push(`<li><strong>Sequences with 5 or more ambiguous bases (${amb.length}):</strong> ${list(amb)}. Often a mixed or poor read; check the chromatogram or leave out.</li>`);
    if (longTips.length) tips_.push(`<li><strong>Unusually long tip branches (${longTips.length}):</strong> ${list(longTips)}. Longer than 95% of the tip branches in this tree (over ${cut.toFixed(3)} substitutions per site): a bad read, a chimera or a mix-up can pull a clade apart, and so can a lone sequence of a species with no close relative sampled.</li>`);
    if (red.length) tips_.push(`<li><strong>${red.length} of the ${n} tips need review</strong> (names that rest on nothing independent). If some turn out to be bad sequences, leaving them out can firm up the branch.</li>`);
    tips_.push(`<li><strong>Add sequences that break the long branches</strong>: collections from the same group but other regions or hosts often split a long branch and steady the tree.</li>`);
  }
  return `<h2>Branch support ${fmtSup(s)}</h2>
    <p class="small"><strong>${strong ? 'Well supported.' : 'Weak support.'}</strong> SH-aLRT ${fmtSup1(s.alrt)} and UFBoot ${fmtSup1(s.ufboot)}, both from ${esc(sup.program || 'IQ-TREE')}. ${esc(sup.thresholds || 'A branch is well supported at SH-aLRT ≥ 80 and UFBoot ≥ 95.')} <a href="${esc(sup.url || 'https://iqtree.github.io/doc/Frequently-Asked-Questions')}" target="_blank" rel="noopener noreferrer">What these numbers mean ↗</a></p>
    ${conc ? concordanceHtml(conc, bundle) : ''}
    <p class="small">The branch leads to ${n.toLocaleString('en-US')} tip${n === 1 ? '' : 's'} and is ${L.toFixed(4)} substitutions per site long (about ${changes < 0.1 ? 'no' : changes.toFixed(1)} base change${changes >= 0.95 && changes < 1.05 ? '' : 's'} ${multi ? `across a specimen's ${bpMed.toLocaleString('en-US')} aligned bases of ${esc(bundle.loci.join(', '))}` : `in a ${bpMed}-base ITS`}).</p>
    ${strong ? '' : `<h3>Ways to improve it</h3><ul class="small tv-advice">${tips_.join('')}</ul>
    <p class="small muted">Worked out from this file only: support values, branch length, sequence lengths and ambiguous bases. A rebuild in the placement pipeline is needed to see whether a change helps.</p>`}`;
}
// Gene and site concordance (multi-locus trees): the bundle keys each branch by the tips on its smaller side.
export function concordanceOf(d, tips, bundle) {
  const br = bundle.concordance && bundle.concordance.branches; if (!br) return null;
  const side = new Set(leavesOf(d).map(idOf)), all = Object.keys(tips);
  const other = all.filter(id => !side.has(id));
  const a = [...side].sort().join('|'), b = other.sort().join('|');
  const key = side.size !== other.length ? (side.size < other.length ? a : b) : (a < b ? a : b);
  return br[key] || null;
}
function concordanceHtml(c, bundle) {
  const v = x => (x === undefined || x === null) ? 'not computed' : `${fmtSup1(x)}%`;
  const split = (c.gCF !== undefined && c.gCF < 34) || (c.sCF !== undefined && c.sCF < 34);
  const url = (bundle.concordance && bundle.concordance.url) || 'https://iqtree.github.io/doc/Concordance-Factor';
  return `<p class="small"><strong>Concordance:</strong> gCF ${v(c.gCF)} of the single-locus trees (${esc((bundle.loci || []).join(', '))}) contain this branch; sCF ${v(c.sCF)} of the informative sites agree with it. ${split ? '<strong>The loci or sites are split about this branch</strong>, so treat it with care even if SH-aLRT and UFBoot are high.' : 'Values well above 33% mean most loci or sites agree.'} <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">What gCF and sCF mean ↗</a></p>`;
}
let tipCut = null;
function longTipCut() {
  if (tipCut !== null) return tipCut;
  const root = rootOf(); const v = root ? leavesOf(root).map(blen).sort((a, b) => a - b) : [];
  tipCut = v.length ? v[Math.floor(v.length * 0.95)] : Infinity; return tipCut;
}
const fmtSup1 = v => Number.isInteger(v) ? String(v) : v.toFixed(1);
const fmtSup = s => `${fmtSup1(s.alrt)}/${fmtSup1(s.ufboot)}`;

// ------------------------------------------------------------------ same-name groups (triangles)
// Maximal clades of 2+ tips that all carry the same name. Returns [{node, name, ids}].
// Tips named only to genus ("Pluteus", "Pluteus sp.") fit in any group: they do not disagree with a species name.
// Anything else (including "cf." and provisional names) must match exactly.
const ANY = '\u0000any';
const speciesKey = name => { const w = String(name || '').trim().split(/\s+/); return w.length < 2 || /^sp{1,2}\.?$/.test(w[1]) ? ANY : String(name).trim(); };
export function sameNameClades(tips) {
  const root = rootOf(); if (!root) return [];
  const out = [];
  // Returns the clade's one species name, ANY (only genus-level names), or null (two or more names).
  const walk = n => {
    if (isLeaf(n)) { const t = tips[idOf(n)]; return t ? speciesKey(t.name) : null; }
    const names = n.children.map(walk);
    const named = [...new Set(names.filter(x => x !== ANY))];
    const one = names.includes(null) || named.length > 1 ? null : (named[0] || ANY);
    if (one === null) n.children.forEach((k, i) => { if (names[i] && names[i] !== ANY && !isLeaf(k)) out.push({ node: k, name: names[i] }); });
    return one;
  };
  const top = walk(root);
  if (top && top !== ANY && !isLeaf(root)) out.push({ node: root, name: top });
  return out.filter(g => g.node.parent).map(g => {
    const ids = leavesOf(g.node).map(idOf);
    return { ...g, ids, named: ids.filter(id => tips[id] && speciesKey(tips[id].name) === g.name).length };
  }).filter(g => g.named >= 2);
}
let groups = [];
export function setGrouped(viewer, on, tips, review) {
  const display = viewer.tree && viewer.tree.display;
  if (!display || typeof viewer._setCladesCollapsed !== 'function') return 0;
  if (on) {
    groups = sameNameClades(tips);
    viewer._setCladesCollapsed(groups.map(g => g.node), true, 'group same names');
  } else {
    // Expand every collapsed clade (grouped ones and any the reader folded by hand).
    const all = []; const walk = n => { if (n.collapsed) all.push(n); (n.children || []).forEach(walk); }; walk(rootOf());
    viewer._setCladesCollapsed(all, false, 'ungroup same names'); groups = [];
  }
  drawGroupLabels(tips, review);
  return groups.length;
}
export function groupOf(node) { return groups.find(g => g.node === node) || null; }
export function drawGroupLabels(tips, review) {
  document.querySelectorAll('#tree-container .tv-group').forEach(e => e.remove());
  if (!groups.length) return;
  const font = tipFont();
  document.querySelectorAll('#tree-container path.clade').forEach(p => {
    const d = p.__data__; const gr = d && groupOf(d); if (!gr) return;
    let box; try { box = p.getBBox(); } catch { return; }
    const nRed = gr.ids.filter(id => review[id]).length;
    const t = document.createElementNS(SVGNS, 'text');
    t.setAttribute('class', 'tv-group' + (nRed ? ' has-red' : '')); t.setAttribute('x', box.x + box.width + 6); t.setAttribute('y', box.y + box.height / 2 + font * 0.35);
    t.style.fontSize = font + 'px';
    const other = gr.ids.length - gr.named;
    t.innerHTML = `<tspan font-style="italic">${esc(gr.name || '?')}</tspan> ×${gr.ids.length}${other ? ` (${other} named only to genus)` : ''}${nRed ? ` · ${nRed} red` : ''}`;
    t.__data__ = d;
    p.parentNode.appendChild(t);
    p.classList.toggle('tv-group-red', nRed > 0);
  });
}

// The viewer places colour zones (and other clade annotations) from the tips it has drawn. Tips folded into a triangle
// are not drawn, so a zone around a clade that holds a triangle used to stop short of it, or not match at all. Add
// every folded tip back at its own spot inside its triangle (the layout still gives it one), so a zone covers its
// triangles exactly as it covers ordinary tips.
export function includeFoldedTips(viewer) {
  const build = viewer && viewer._buildAnnotationGeometry;
  if (typeof build !== 'function' || build.foldedTips) return;
  const patched = function (svg) {
    const geo = build.call(this, svg);
    if (!geo) return geo;
    const rows = geo.tipOrder.map((id, i) => ({ id, y: geo.positions.get(id).y, right: geo.tipRights[i] }));
    let added = 0;
    svg.selectAll('path.clade').each(d => {
      if (!d || !d.collapsed || d.hidden) return;
      leavesOf(d).forEach(n => {
        const id = this._getNodeId(n);
        if (!id || geo.positions.has(id) || typeof n.x !== 'number') return;
        rows.push({ id, y: n.x, right: null }); geo.positions.set(id, { y: n.x }); added += 1;
      });
    });
    if (!added) return geo;
    // Rebuild the row order with the folded tips in it (duplicate ids keep their first row, as the viewer does).
    rows.sort((a, b) => a.y - b.y); // stable: drawn rows keep their order
    geo.positions.clear(); geo.tipOrder.length = 0; geo.tipRights.length = 0;
    rows.forEach(r => {
      if (!geo.positions.has(r.id)) geo.positions.set(r.id, { y: r.y, index: geo.tipOrder.length });
      geo.tipOrder.push(r.id); geo.tipRights.push(r.right);
    });
    this._lastAnnotationPositions = geo.positions;
    return geo;
  };
  patched.foldedTips = true;
  viewer._buildAnnotationGeometry = patched;
}

// ------------------------------------------------------------------ colour zones
export const ZONE_COLORS = ['#3b6fb6', '#2f8f83', '#c08a2e', '#b8536b', '#7a5aa6', '#4a8b4a', '#a8503c', '#2b7f9e'];
const LAYER = { id: 'tv-zones', name: 'Colour zones', visible: true, order: 1 };
const zoneKey = treeId => `tv-zones:${treeId}`;
export function loadZones(treeId) { try { return JSON.parse(localStorage.getItem(zoneKey(treeId)) || '[]'); } catch { return []; } }
export function saveZones(treeId, zones) { try { localStorage.setItem(zoneKey(treeId), JSON.stringify(zones)); } catch { /* private mode */ } }
export function applyZones(viewer, zones) {
  if (typeof viewer.setCladeAnnotations !== 'function') return;
  viewer.setCladeAnnotations(zones.length ? [LAYER] : [], zones.map(z => ({
    id: z.id, layer_id: LAYER.id, annotation_type: 'clade_highlight', label: z.label || '', member_tip_ids: z.ids, highlight_color: z.color,
  })));
}
// Auto zones. With a section list (indicator species from a published classification): for each section, the clade
// holding the most documented tips of its indicator species and none of another section's. Without one: the
// well-supported major clades of the genus (SH-aLRT >= 80 and UFBoot >= 95), largest first.
export function autoZones(viewer, bundle, tips, ingroup) {
  const root = ingroup || rootOf(); if (!root) return { zones: [], notes: [] };
  const DOC = new Set(['type', 'published', 'expert_vouchered', 'expert_unvouchered']);
  const notes = [], zones = [];
  const sections = bundle.sections || [];
  const nodes = []; const walk = n => { if (!isLeaf(n)) { nodes.push(n); n.children.forEach(walk); } }; walk(root);
  if (sections.length) {
    const sectionOf = new Map(); sections.forEach((s, i) => s.indicators.forEach(nm => sectionOf.set(nm.toLowerCase(), i)));
    const indicator = id => { const t = tips[id]; return t && DOC.has(t.provenance) ? sectionOf.get(String(t.name).toLowerCase()) : undefined; };
    const counts = new Map();
    const count = n => { const c = new Array(sections.length).fill(0); if (isLeaf(n)) { const i = indicator(idOf(n)); if (i !== undefined) c[i] = 1; } else n.children.forEach(k => count(k).forEach((v, i) => { c[i] += v; })); counts.set(n, c); return c; };
    const totals = count(root);
    sections.forEach((s, i) => {
      if (!totals[i]) { notes.push(`${s.name}: none of its indicator species (${s.indicators.join(', ')}) has a documented sequence in this tree.`); return; }
      let best = null;
      for (const n of nodes) {
        const c = counts.get(n), mine = c[i], other = c.reduce((a, v, j) => a + (j === i ? 0 : v), 0);
        if (!mine || other > Math.floor(0.02 * mine)) continue;
        if (!best || mine > best.mine || (mine === best.mine && leavesOf(n).length < leavesOf(best.n).length)) best = { n, mine };
      }
      if (!best) { notes.push(`${s.name}: no clade holds its indicator species without another section's.`); return; }
      const share = best.mine / totals[i];
      zones.push({ id: `auto-${i}`, label: s.name, color: ZONE_COLORS[i % ZONE_COLORS.length], ids: leavesOf(best.n).map(idOf), auto: true });
      notes.push(`${s.name}: ${best.mine} of ${totals[i]} documented indicator sequences fall in one clade of ${leavesOf(best.n).length} tips${share < 0.9 ? ' (the rest sit elsewhere: worth a look)' : ''}.`);
    });
    if (sections[0] && sections[0].source) notes.push(`Sections and indicator species: ${sections[0].source}.`);
  } else {
    const total = leavesOf(root).length, min = Math.max(5, Math.round(total * 0.04));
    const strong = n => { const s = supportOf(viewer, n); return s && s.ufboot >= 95 && s.alrt >= 80; };
    const pick = []; const take = n => { const size = leavesOf(n).length; if (size < min) return; const kids = (n.children || []).filter(k => !isLeaf(k) && leavesOf(k).length >= min && strong(k)); if (n !== root && strong(n) && (size <= total * 0.35 || !kids.length)) { pick.push(n); return; } kids.forEach(take); (n.children || []).filter(k => !kids.includes(k)).forEach(take); };
    take(root);
    pick.slice(0, ZONE_COLORS.length).forEach((n, i) => {
      const names = {}; leavesOf(n).forEach(t => { const x = tips[idOf(t)]; if (x && DOC.has(x.provenance)) names[x.name] = (names[x.name] || 0) + 1; });
      const top = Object.entries(names).sort((a, b) => b[1] - a[1])[0];
      zones.push({ id: `auto-${i}`, label: top ? `${top[0]} clade` : `Clade ${i + 1}`, color: ZONE_COLORS[i], ids: leavesOf(n).map(idOf), auto: true });
    });
    notes.push(`No published section list for this genus here, so the zones are the well-supported major clades (SH-aLRT ≥ 80 and UFBoot ≥ 95, at least ${min} tips each), named after their most common documented species.`);
  }
  return { zones, notes };
}

// The smallest clade holding every id.
export function mrca(root, ids) {
  const set = new Set(ids); let first = null;
  const find = n => { if (first) return; if (isLeaf(n)) { if (set.has(idOf(n))) first = n; } else n.children.forEach(find); };
  find(root); let n = first;
  while (n && n.parent && leavesOf(n).filter(t => set.has(idOf(t))).length < set.size) n = n.parent;
  return n;
}

// ------------------------------------------------------------------ fit the whole tree in the window
// A compact drawing of the whole tree on one screen (a canvas, so thousands of tips fit): branches to scale, colour
// zones, same-name triangles when grouping is on, and a coloured tick per tip. Click a place to go there in the tree.
export function drawOverview(canvas, { tips, colorOf, zones, grouped, onPick, from }) {
  const top0 = rootOf(); if (!top0) return;
  computeRootDist(top0);
  const root = from || top0, base = rootDist.get(root) || 0;
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const c = canvas.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
  // Rows: one per tip, or one per collapsed group.
  const rows = []; const rowOf = new Map();
  const walk = n => {
    if (isLeaf(n) || (grouped && n.collapsed)) { const ids = leavesOf(n).map(idOf); const r = { n, ids, i: rows.length }; rows.push(r); rowOf.set(n, r); return; }
    n.children.forEach(walk);
  };
  walk(root);
  const labelW = Math.min(260, W * 0.28), pad = 8;
  const maxD = Math.max(...rows.map(r => rootDist.get(r.n) - base + (r.n.collapsed ? nodeDepth(r.n) : 0))) || 1;
  const sx = (W - labelW - 2 * pad) / maxD, rowH = (H - 2 * pad) / rows.length;
  const X = n => pad + (rootDist.get(n) - base) * sx;
  const yMap = new Map();
  const Y = n => { if (yMap.has(n)) return yMap.get(n); let y; if (rowOf.has(n)) y = pad + (rowOf.get(n).i + 0.5) * rowH; else { const ys = n.children.map(Y); y = (ys[0] + ys[ys.length - 1]) / 2; } yMap.set(n, y); return y; };
  Y(root);
  // Zones behind everything.
  for (const z of zones || []) {
    const set = new Set(z.ids); const idx = rows.filter(r => r.ids.some(id => set.has(id))).map(r => r.i); if (!idx.length) continue;
    const top = pad + Math.min(...idx) * rowH, bot = pad + (Math.max(...idx) + 1) * rowH;
    const node = mrca(root, z.ids);
    const x0 = node ? X(node) - 4 : pad;
    c.fillStyle = z.color + '33'; c.fillRect(x0, top, W - x0, bot - top);
    c.fillStyle = z.color; c.font = '600 13px system-ui, sans-serif'; c.textBaseline = 'middle';
    c.fillText(z.label || '', W - labelW + 70, (top + bot) / 2);
  }
  // Branches.
  c.strokeStyle = '#555'; c.lineWidth = rowH < 1.5 ? 0.6 : 1;
  c.beginPath();
  const draw = n => {
    if (rowOf.has(n)) return;
    const ys = n.children.map(Y); c.moveTo(X(n), ys[0]); c.lineTo(X(n), ys[ys.length - 1]);
    for (const k of n.children) { c.moveTo(X(n), Y(k)); c.lineTo(X(k), Y(k)); draw(k); }
  };
  draw(root); c.stroke();
  // Tips: a tick in the tip's colour; groups: a small triangle.
  for (const r of rows) {
    const x = X(r.n), y = Y(r.n);
    if (r.ids.length > 1) {
      const w = Math.max(6, nodeDepth(r.n) * sx), h = Math.max(2, rowH * 0.9);
      c.fillStyle = r.ids.some(id => colorOf(id) === 'review') ? '#d62728aa' : '#8888';
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + w, y - h / 2); c.lineTo(x + w, y + h / 2); c.closePath(); c.fill();
    } else {
      const col = colorOf(r.ids[0]); if (!col) continue;
      c.fillStyle = { review: '#d62728', agrees: '#6fa53a', use: '#2e7d32', rename: '#e67e22', exclude: '#8c8c8c', unsure: '#9c6ade', documented: '#1f5fa8' }[col] || '#333';
      c.fillRect(x + 1, y - Math.max(0.5, rowH * 0.4), 6, Math.max(1, rowH * 0.8));
    }
  }
  // Names when there is room for them, else only for big groups.
  c.fillStyle = '#222'; c.textBaseline = 'middle';
  const fs = Math.min(12, rowH * 0.85);
  for (const r of rows) {
    const big = r.ids.length >= Math.max(8, rows.length / 40);
    if (fs < 7 && !big) continue;
    const t = tips[r.ids[0]]; if (!t) continue;
    c.font = `italic ${Math.max(fs, big ? 10 : fs)}px system-ui, sans-serif`;
    const x = X(r.n) + (r.ids.length > 1 ? Math.max(6, nodeDepth(r.n) * sx) : 8) + 3;
    c.fillText(`${t.name}${r.ids.length > 1 ? ` ×${r.ids.length}` : ''}`, x, Y(r.n));
  }
  canvas.onclick = ev => {
    const b = canvas.getBoundingClientRect(); const i = Math.floor((ev.clientY - b.top - pad) / rowH);
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))]; if (r) onPick(r.ids[0]);
  };
  return rows.length;
}
