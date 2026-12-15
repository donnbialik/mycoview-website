// Where the placement engine put a sequence on a reference tree (the optional tree_position of a query in
// mv-placement-result/1), and how the reviewer tree viewer draws it.
//
// The engine (github.com/donnbialik/mycoview-placement, scripts/place_queries.py) places a sequence with EPA-ng on the
// genus's reference tree. Its best spot is a branch of that tree. A branch is named here by the tips on one side of it
// (side_tips, the smaller side), so the viewer can find the same branch in its own drawing however the tree is rooted:
//
//   side_tips       the reference tips on the smaller side of the branch (tip labels, as in the tree file)
//   edge_length     the branch's length in the engine's tree (substitutions per site)
//   side_distance   how far along the branch the sequence joins it, measured from the side_tips end
//   pendant_length  the length of the new branch leading to the sequence (how far it is from the tree)
//   lwr             EPA-ng's likelihood weight ratio for this spot (0 to 1; the share of the placement weight)
//   absent_tips     tips of the tree file that were not in the engine's tree for this sequence (a reference left out
//                   because it is the same record as the query); the viewer ignores them when it matches the branch
//   tree_sha256     SHA-256 of the engine's tree.treefile (the review tree file carries the same fingerprint)
//   alignment_sha256, aligned_sequence
//                   the sequence aligned onto the columns of the tree's alignment.fasta (MAFFT --addfragments
//                   --keeplength), so the alignment view can show it among the reference sequences
//
// Nothing here changes a verdict; it only says where to draw the sequence.

const TIP = /^[A-Za-z0-9_.'-]{1,80}$/;
const num = x => typeof x === 'number' && Number.isFinite(x) && x >= 0;

export function validateTreePosition(p, at = 'tree_position') {
  const e = [];
  if (!p || typeof p !== 'object') return [`${at} must be an object`];
  if (!Array.isArray(p.side_tips) || !p.side_tips.length || p.side_tips.length > 20000 || p.side_tips.some(t => !TIP.test(String(t))))
    e.push(`${at}.side_tips must list the tips on one side of the branch`);
  for (const k of ['edge_length', 'side_distance', 'pendant_length']) if (!num(p[k])) e.push(`${at}.${k} must be a number, 0 or more`);
  if (num(p.edge_length) && num(p.side_distance) && p.side_distance > p.edge_length * 1.0001 + 1e-9) e.push(`${at}.side_distance cannot be longer than the branch`);
  if (!(num(p.lwr) && p.lwr <= 1)) e.push(`${at}.lwr must be between 0 and 1`);
  if (p.absent_tips !== undefined && (!Array.isArray(p.absent_tips) || p.absent_tips.some(t => !TIP.test(String(t))))) e.push(`${at}.absent_tips must be a list of tips`);
  if (!/^[0-9a-f]{64}$/.test(String(p.tree_sha256 || ''))) e.push(`${at}.tree_sha256 must be the SHA-256 of the tree file`);
  if (p.aligned_sequence !== undefined) {
    if (typeof p.aligned_sequence !== 'string' || p.aligned_sequence.length > 200000 || !/^[A-Za-z.-]*$/.test(p.aligned_sequence)) e.push(`${at}.aligned_sequence must be an aligned DNA sequence`);
    if (!/^[0-9a-f]{64}$/.test(String(p.alignment_sha256 || ''))) e.push(`${at}.alignment_sha256 must be the SHA-256 of the alignment it is aligned to`);
  }
  return e;
}

// ---------------------------------------------------------------- Newick (enough for our tree files)
// Tips and internal labels are unquoted words (tip ids match TIP; internal labels are support values like 99/100).
export function parseNewick(text) {
  const s = String(text).trim();
  let i = 0;
  const word = () => { const st = i; while (i < s.length && !'(),:;'.includes(s[i])) i++; return s.slice(st, i).trim(); };
  const node = () => {
    const n = { name: '', len: null, children: null };
    if (s[i] === '(') {
      n.children = []; i++;
      for (;;) { n.children.push(node()); if (s[i] === ',') { i++; continue; } if (s[i] === ')') { i++; break; } throw new Error(`Newick: expected , or ) at ${i}`); }
    }
    n.name = word();
    if (s[i] === ':') { i++; const v = word(); n.len = v === '' ? null : Number(v); }
    return n;
  };
  const root = node();
  if (s[i] !== ';') throw new Error('Newick: the tree does not end with ;');
  return root;
}
export function toNewick(n) {
  const inner = n.children ? `(${n.children.map(toNewick).join(',')})` : '';
  return inner + (n.name || '') + (n.len == null ? '' : ':' + fmtLen(n.len));
}
const fmtLen = x => { const v = Number(x); return v === 0 ? '0' : Math.abs(v) < 1e-6 ? v.toExponential(6) : String(Number(v.toPrecision(10))); };
export const writeNewick = root => toNewick(root) + ';';

// ---------------------------------------------------------------- grafting
// Adds each placed sequence to the tree as a new tip on the branch the engine chose. placements: [{ id, position }]
// with position as above. Returns { root, drawn: [ids], missed: [{ id, why }] }. Pure: the input tree is not changed.
export function graftPlacements(newick, placements) {
  const root = parseNewick(newick);
  const added = new Set();
  const drawn = [], missed = [];
  for (const { id, position: p } of placements) {
    if (!TIP.test(String(id))) { missed.push({ id, why: 'the label cannot be drawn' }); continue; }
    const absent = new Set(p.absent_tips || []);
    const side = new Set(p.side_tips);
    // Leaves counted: every original tip except those the engine's tree did not have and the tips added before.
    const below = new Map(); let total = 0, sideSeen = 0;
    const walk = n => {
      let t = 0, m = 0;
      if (n.children) for (const c of n.children) { const r = walk(c); t += r[0]; m += r[1]; }
      else if (!absent.has(n.name) && !added.has(n.name)) { t = 1; m = side.has(n.name) ? 1 : 0; total++; sideSeen += m; }
      below.set(n, [t, m]); return [t, m];
    };
    walk(root);
    if (sideSeen !== side.size) { missed.push({ id, why: `${side.size - sideSeen} of the tips beside it are not in this tree (a different build?)` }); continue; }
    let hit = null;
    const find = (n, parent) => {
      if (hit) return;
      if (parent) {
        const [t, m] = below.get(n);
        if (m === side.size && t === side.size) hit = { n, parent, childIsSide: true };
        else if (m === 0 && t === total - side.size) hit = { n, parent, childIsSide: false };
      }
      if (n.children) for (const c of n.children) find(c, n);
    };
    find(root, null);
    if (!hit) { missed.push({ id, why: 'the branch it joins is not in this tree (the two trees differ there)' }); continue; }
    const { n, parent, childIsSide } = hit;
    const L = Number(n.len) || 0;
    const f = p.edge_length > 0 ? Math.min(1, Math.max(0, p.side_distance / p.edge_length)) : 0;
    const fromChild = childIsSide ? f * L : (1 - f) * L;
    const u = { name: '', len: L - fromChild, children: [n, { name: id, len: p.pendant_length, children: null }] };
    n.len = fromChild;
    parent.children[parent.children.indexOf(n)] = u;
    added.add(id); drawn.push(id);
  }
  return { root, newick: writeNewick(root), drawn, missed };
}

// ---------------------------------------------------------------- FASTA
// Aligned FASTA -> Map(name -> sequence). The name is the header's first word.
export function parseFasta(text) {
  const out = new Map(); let name = null, buf = [];
  const flush = () => { if (name !== null) out.set(name, buf.join('')); };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim();
    if (l.startsWith('>')) { flush(); name = l.slice(1).trim().split(/\s+/)[0]; buf = []; } else if (l) buf.push(l.replace(/\s+/g, ''));
  }
  flush(); return out;
}

// ---------------------------------------------------------------- did a tip move between two revisions of a tree?
// A reviewer's answer about a tip carries forward to the next revision of the same tree (same series). The viewer marks
// it "moved" when the tip's nearest neighbours changed: compare both trees on the tips they share only (so tips that
// were added or removed don't count), and for each tip take its smallest group of neighbours, the smallest side of any
// branch that holds the tip and at least one other shared tip. That is the same whatever the root, so a tree drawn from
// another root doesn't make every tip look moved.
function neighbourSets(root, shared, wanted) {
  const parent = new Map(), count = new Map(), leafOf = new Map();
  const up = (n, p) => {
    parent.set(n, p);
    if (!n.children) { const c = shared.has(n.name) ? 1 : 0; count.set(n, c); if (c) leafOf.set(n.name, n); return c; }
    let c = 0; for (const k of n.children) c += up(k, n); count.set(n, c); return c;
  };
  const total = up(root, null);
  const leaves = n => { const out = []; const w = x => { if (!x.children) { if (shared.has(x.name)) out.push(x.name); } else x.children.forEach(w); }; w(n); return out; };
  const res = new Map();
  for (const id of wanted) {
    const leaf = leafOf.get(id); if (!leaf) continue;
    // Every smallest side counts (two can tie where the tip joins a node with three or more branches): use them all.
    let size = Infinity, best = [];
    const offer = (s, node, complement) => { if (s < 2 || s > size) return; if (s < size) { size = s; best = []; } best.push({ node, complement }); };
    for (let c = leaf, a = parent.get(leaf); a; c = a, a = parent.get(a)) {
      offer(count.get(a), a, false);
      for (let d of a.children) if (d !== c) {
        // A side branch holding every other shared tip leaves only the tip itself on the far side: look inside it.
        while (total - count.get(d) < 2 && d.children) d = d.children.reduce((m, k) => count.get(k) > count.get(m) ? k : m);
        offer(total - count.get(d), d, true);
      }
    }
    if (!best.length) continue;
    const set = new Set();
    for (const b of best) {
      const l = leaves(b.node);
      if (b.complement) { const out = new Set(l); for (const x of shared) if (!out.has(x)) set.add(x); } else l.forEach(x => set.add(x));
    }
    set.delete(id); res.set(id, set);
  }
  return res;
}
// The tips (of `wanted`) whose nearest neighbours differ between the two trees. Tips missing from either tree are left
// out (they cannot be compared).
export function movedTips(oldNewick, newNewick, wanted) {
  const a = parseNewick(oldNewick), b = parseNewick(newNewick);
  const names = r => { const s = new Set(); const w = n => { if (!n.children) s.add(n.name); else n.children.forEach(w); }; w(r); return s; };
  const na = names(a), shared = new Set([...names(b)].filter(x => na.has(x)));
  const want = [...wanted].filter(x => shared.has(x));
  const A = neighbourSets(a, shared, want), B = neighbourSets(b, shared, want);
  const moved = new Set();
  for (const id of want) {
    const x = A.get(id), y = B.get(id);
    if (!x || !y || x.size !== y.size || [...x].some(t => !y.has(t))) moved.add(id);
  }
  return moved;
}
