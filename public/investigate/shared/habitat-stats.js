/* Habitat Profiler statistics (MycoView shared engine).
   Moved verbatim out of /investigate/habitat-profiler/ (Dec 2026) so the page and the public API
   (/api/v1/preview/habitat-compare) run the same code. Do not change a calculation here without a methods note
   (docs/api/RESPONSE-STANDARD.md, "Method changes"); tests/preview-engines.test.mjs pins the outputs. */
(function (root) {
'use strict';
const median = a => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const quantile = (a, q) => { const b = a.filter(Number.isFinite).sort((x, y) => x - y); if (!b.length) return null; const i = (b.length - 1) * q, lo = Math.floor(i); return b[lo] + (b[Math.min(lo + 1, b.length - 1)] - b[lo]) * (i - lo); };
// Fisher's exact test (two-sided) on a 2×2 table, with log-factorials.
const LF = [0]; const lnFact = n => { while (LF.length <= n) LF.push(LF[LF.length - 1] + Math.log(LF.length)); return LF[n]; };
function fisherP(a, b, c, d) {
  const r1 = a + b, r2 = c + d, c1 = a + c, n = r1 + r2;
  const lp = x => lnFact(r1) + lnFact(r2) + lnFact(c1) + lnFact(n - c1) - lnFact(n) - lnFact(x) - lnFact(r1 - x) - lnFact(c1 - x) - lnFact(r2 - c1 + x);
  const obs = lp(a); let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) { const v = lp(x); if (v <= obs + 1e-7) p += Math.exp(v); }
  return Math.min(1, p);
}
// Two-sided sign test: k of n paired differences positive.
function signP(k, n) { if (!n) return 1; let p = 0; const m = Math.min(k, n - k); for (let i = 0; i <= m; i++) p += Math.exp(lnFact(n) - lnFact(i) - lnFact(n - i) - n * Math.LN2); return Math.min(1, 2 * p); }
function evidence(p, a) {
  if (p < 0.01 && a >= 5) return ['clear', 'Clear difference'];
  if (p < 0.05 && a >= 3) return ['some', 'Some evidence'];
  if (p < 0.2) return ['hint', 'A hint only'];
  return ['none', 'No clear difference'];
}
// Compare how often each category occurs at finds vs background.
function compareCat(F, B) {
  const nF = F.length, nB = B.length, cats = new Set([...F, ...B]), K = cats.size || 1, out = [];
  for (const c of cats) {
    const a = F.filter(x => x === c).length, b = B.filter(x => x === c).length;
    const ratio = ((a + 0.5) / (nF + 0.5 * K)) / ((b + 0.5) / (nB + 0.5 * K));
    const p = fisherP(a, nF - a, b, nB - b);
    out.push({ cat: c, a, b, nF, nB, ratio, p, ev: evidence(p, ratio >= 1 ? a : b) }); // a claim that a category is favoured needs finds in it
  }
  return out.sort((x, y) => (y.a + y.b) - (x.a + x.b));
}
// Likelihood ratio used for scoring the map (add-one smoothing so rare categories stay near 1).
function lrTable(F, B) { const cats = new Set([...F, ...B]), K = cats.size + 1, m = new Map();
  for (const c of cats) { const a = F.filter(x => x === c).length, b = B.filter(x => x === c).length; m.set(c, ((a + 1) / (F.length + K)) / ((b + 1) / (B.length + K))); }
  m.unseen = ((1) / (F.length + K)) / ((1) / (B.length + K)); return m; }

root.MVHabitatStats = { VERSION: 'habitat-stats/1', median, quantile, lnFact, fisherP, signP, evidence, compareCat, lrTable };
})(typeof window !== 'undefined' ? window : globalThis);
