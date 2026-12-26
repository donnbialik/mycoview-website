/* Mix-up search for the Sequencing Plate Tagger: given a sequence that doesn't fit its specimen, which other samples on
   the loaded plates could it have come from, and does that look like a swap or like DNA carried between wells?
   No network and no page here, so tests can load it. Tests: tests/plate-mixups.test.mjs */
(function (root) {
  'use strict';
  const K = 11, SAME = 98.5, MIN_OVERLAP = 150;
  const clean = v => String(v ?? '').replace(/^>.*$/gm, '').replace(/[\s\-.]+/g, '').toUpperCase().replace(/U/g, 'T');
  const isDna = v => /^[ACGTRYSWKMBDHVN]{100,}$/.test(clean(v));
  const COMP = { A:'T', C:'G', G:'C', T:'A', R:'Y', Y:'R', K:'M', M:'K', B:'V', V:'B', D:'H', H:'D' };
  const revcomp = s => [...s].reverse().map(c => COMP[c] || c).join('');
  const kmers = s => { const out = new Set(); for (let i = 0; i + K <= s.length; i++) out.add(s.slice(i, i + K)); return out; };
  const shared = (a, b) => { const [x, y] = a.size < b.size ? [a, b] : [b, a]; let n = 0; for (const k of x) if (y.has(k)) n++; return x.size ? n / x.size : 0; };

  const AMBIG = { R:'AG', Y:'CT', S:'GC', W:'AT', K:'GT', M:'AC', B:'CGT', D:'AGT', H:'ACT', V:'ACG', N:'ACGT' };
  const fits = (x, y) => x !== y && ((AMBIG[x] || '').includes(y) || (AMBIG[y] || '').includes(x));
  /* Number of the same base in a row that touches position i of s (i may sit just past the run). */
  const runAt = (s, i, base) => { let l = i, r = i; while (s[l - 1] === base) l--; while (s[r] === base) r++; return r - l; };

  /* Global alignment with free end gaps, so reads of different length are compared over the part they share. */
  function identity(a, b) {
    const n = a.length, m = b.length, W = m + 1, back = new Uint8Array((n + 1) * W); // 1 diagonal, 2 gap in b, 3 gap in a
    let prev = new Int32Array(W), cur = new Int32Array(W), best = -1, bi = 0, bj = 0;
    for (let i = 1; i <= n; i++) {
      cur[0] = 0;
      for (let j = 1; j <= m; j++) {
        const d = prev[j - 1] + (a[i - 1] === b[j - 1] ? 1 : -1), u = prev[j] - 2, l = cur[j - 1] - 2;
        if (d >= u && d >= l) { cur[j] = d; back[i * W + j] = 1; } else if (u >= l) { cur[j] = u; back[i * W + j] = 2; } else { cur[j] = l; back[i * W + j] = 3; }
        if ((i === n || j === m) && cur[j] > best) { best = cur[j]; bi = i; bj = j; }
      }
      [prev, cur] = [cur, prev];
    }
    let i = bi, j = bj, cols = 0, same = 0; const changes = [];
    while (i > 0 && j > 0) { const s = back[i * W + j]; cols++; if (s === 1) { if (a[i - 1] === b[j - 1]) same++; else changes.push({ kind: fits(a[i - 1], b[j - 1]) ? 'code' : 'base', at: j, a: a[i - 1], b: b[j - 1] }); i--; j--; }
      else if (s === 2) { const x = a[i - 1], ra = runAt(a, i - 1, x), rb = runAt(b, j, x); changes.push({ kind: Math.max(ra, rb) >= 3 ? 'run' : 'gap', at: j, a: x, b: '', ra, rb }); i--; }
      else { const x = b[j - 1], ra = runAt(a, i, x), rb = runAt(b, j - 1, x); changes.push({ kind: Math.max(ra, rb) >= 3 ? 'run' : 'gap', at: j, a: '', b: x, ra, rb }); j--; } }
    return { pct: cols ? 100 * same / cols : 0, diffs: cols - same, overlap: cols, changes: changes.reverse() };
  }
  /* Differences in words, a = this sample's sequence, b = the other's. Positions count along b. Extra bases in one run are one entry. */
  function describe(changes) {
    const out = []; let last = null;
    for (const c of changes) {
      if (c.kind === 'run') { const key = `${c.a || c.b}${c.ra}/${c.rb}`; if (last && last.key === key && c.at - last.at <= Math.max(c.ra, c.rb)) { last.at = c.at; continue; } last = { key, at: c.at }; out.push(`base ${c.at}: a run of ${c.ra} ${c.a || c.b}s here, ${c.rb} there`); continue; }
      last = null;
      out.push(c.kind === 'gap' ? (c.a ? `after base ${c.at}: an extra ${c.a} here` : `base ${c.at}: ${c.b} there, missing here`) : `base ${c.at}: ${c.a} here, ${c.b} there${c.kind === 'code' ? ' (ambiguous base)' : ''}`);
    }
    return out;
  }
  /* True when every difference is a run length or an ambiguity code: the usual sequencing noise. */
  const noiseOnly = changes => changes.length > 0 && changes.every(c => c.kind === 'run' || c.kind === 'code');
  /* pool: [{obs, seq}]. Samples whose sequence is the same species-level match (98.5% or more), closest first. */
  function matches(bases, pool) {
    const q = clean(bases), fwd = kmers(q), rev = kmers(revcomp(q)), out = [];
    const near = pool.map(p => { const s = clean(p.seq); p.k ||= kmers(s); const f = shared(fwd, p.k), r = shared(rev, p.k); return { p, s, flip: r > f, score: Math.max(f, r) }; })
      .filter(x => x.score >= 0.4).sort((x, y) => y.score - x.score).slice(0, 25);
    for (const x of near) { const r = identity(x.flip ? revcomp(q) : q, x.s); if (r.pct >= SAME && r.overlap >= MIN_OVERLAP) out.push({ obs: x.p.obs, ...r }); }
    return out.sort((x, y) => y.pct - x.pct || y.overlap - x.overlap);
  }

  /* ---- wells ---- */
  const LET = 'ABCDEFGH';
  const wellName = w => LET[w.r] + String(w.c + 1).padStart(2, '0');
  /* "F2", "F02" or a position 1–96. order: 'column' (A1, B1, C1 …; Mycota Lab's) or 'row' (A1, A2, A3 …). */
  function parseWell(raw, order = 'column') {
    const s = String(raw ?? '').trim(); let m = s.match(/^([A-H])\s*0?([1-9]|1[0-2])$/i);
    if (m) return { r: LET.indexOf(m[1].toUpperCase()), c: +m[2] - 1 };
    m = s.match(/^0*(\d{1,2})$/); const n = m ? +m[1] - 1 : -1;
    if (n < 0 || n > 95) return null;
    return order === 'row' ? { r: Math.floor(n / 12), c: n % 12 } : { r: n % 8, c: Math.floor(n / 8) };
  }
  /* The well in a MycoMap result link, e.g. …/blast-search/a09-inat391572625-… */
  const linkWell = url => { const m = String(url ?? '').match(/\/(?:blast-search|ont_sequences)\/([a-h](?:0[1-9]|1[0-2]))(?:merged)?-/i); return m ? m[1].toUpperCase() : ''; };
  /* pairs: [[position in the file, well in the MycoMap link]]. Which way the plate's numbers run, as its own results show. */
  function numberOrder(pairs) {
    let col = 0, row = 0;
    for (const [raw, link] of pairs) { if (!/^\s*\d+\s*$/.test(raw) || !link) continue;
      const c = parseWell(raw), r = parseWell(raw, 'row'); if (c && wellName(c) === link) col++; if (r && wellName(r) === link) row++; }
    return { order: row > col ? 'row' : 'column', known: col !== row };
  }
  /* Plates are often loaded as 8-well strips (one column, A–H), filled one at a time. So besides neighbours, two layouts
     deserve a mention: the same place on another strip (strips switched) and the mirrored place on one strip (turned round). */
  function apart(a, b) {
    if (!a || !b) return { rank: 500, text: 'well not known' };
    const dr = Math.abs(a.r - b.r), dc = Math.abs(a.c - b.c), steps = (b.c * 8 + b.r) - (a.c * 8 + a.r), far = Math.max(dr, dc);
    if (!far) return { rank: 0, text: 'same well' };
    if (Math.abs(steps) === 1) return { rank: 1, near: true, text: steps > 0 ? 'the very next sample' : 'the sample just before' };
    if (far === 1) return { rank: 1, near: true, text: 'touching wells' };
    if (!dc && a.r + b.r === 7) return { rank: 2, text: 'where it would be if the strip were turned end for end' };
    if (!dr) return { rank: 2, text: `the same place on another strip (strips ${a.c + 1} and ${b.c + 1})` };
    return { rank: far + 2, text: dc ? `not next to it: strip ${a.c + 1}, place ${a.r + 1} and strip ${b.c + 1}, place ${b.r + 1}` : `on the same strip, ${dr} places apart` };
  }

  /* ---- what it looks like ---- */
  const genus = name => { const m = String(name ?? '').match(/^([A-Z][a-z]{2,})(?:\s|$)/); return m && !/^(Fungi|Eukaryota)$/.test(m[1]) && !/(aceae|ales|mycetes|mycotina|mycota|ineae)$/.test(m[1]) ? m[1] : ''; };
  /* s = the sample with the odd sequence; o = the sample it resembles. Each: {genus, first, its, seqGenus[]}; first = genus of its first ID.
     agrees: same genus, nothing odd. carry: o has its own sequence and that fits o. swap: each one's sequence fits the other.
     maybe: o looks like this sequence but has none of its own. recheck: o's own first ID doesn't fit its sequence either. */
  function verdict(s, o) {
    if (s.genus && s.genus === o.genus) return 'agrees';
    if (s.genus && (o.seqGenus || []).includes(s.genus)) return 'swap';
    if (!o.its) return 'maybe';
    return o.first && o.first !== o.genus ? 'recheck' : 'carry';
  }
  root.MVMixups = { SAME, clean, isDna, revcomp, identity, describe, noiseOnly, matches, parseWell, wellName, linkWell, numberOrder, apart, genus, verdict };
})(typeof window !== 'undefined' ? window : globalThis);
