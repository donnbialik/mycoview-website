/* Seasonality Explorer statistics (MycoView shared engine).
   Moved verbatim out of /investigate/seasonality-explorer/ (Dec 2026) so the page and the public API
   (/api/v1/preview/seasonality) run the same code. Do not change a calculation here without a methods note
   (docs/api/RESPONSE-STANDARD.md, "Method changes"); tests/preview-engines.test.mjs pins the outputs. */
(function (root) {
'use strict';
const BASE_MIN = 50;              // baseline observations needed before an adjusted value is shown
const MIN_N = 30;                 // below this the 10% and 90% points each rest on fewer than 3 observations
const fmt = n => Number(n).toLocaleString('en-US');
const plural = (k, w) => fmt(k) + ' ' + w + (k === 1 ? '' : 's');
function isoInfo(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dow + 3);
  const y = t.getUTCFullYear();
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const w = 1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return { year: y, week: w, dow };
}
function smooth(v, passes) {
  let a = v.slice(); const n = a.length;
  for (let p = 0; p < passes; p++) { const b = new Array(n); for (let i = 0; i < n; i++) { let t = 0; for (let j = -2; j <= 2; j++) t += a[(i + j + n) % n]; b[i] = t / 5; } a = b; }
  return a;
}
/* Decide where the year "starts" (its quietest point) and whether there are one or two flushes. */
function seasonPlan(v, counts) {
  const n = v.length, weekly = n > 12;
  const sm = weekly ? smooth(v, 2) : v.slice();
  const quietFrom = weekly ? sm : smooth(v, 0).map((x, i) => x + v[(i + 1) % n] * 0.5 + v[(i - 1 + n) % n] * 0.5);
  let minI = 0; for (let i = 1; i < n; i++) if (quietFrom[i] < quietFrom[minI]) minI = i;
  const start = (minI + 1) % n, r = []; for (let p = 0; p < n; p++) r.push(sm[(start + p) % n]);
  const single = { start, segs: [[0, n - 1]] };
  // local peaks in the rotated, smoothed series
  const peaks = [];
  for (let p = 0; p < n; p++) { const a = p > 0 ? r[p - 1] : -1, b = p < n - 1 ? r[p + 1] : -1; if (r[p] > 0 && r[p] >= a && r[p] > b) peaks.push(p); }
  if (peaks.length < 2) return single;
  let main = peaks[0]; peaks.forEach(p => { if (r[p] > r[main]) main = p; });
  const minSep = weekly ? 8 : 2;
  let best = null;
  peaks.forEach(q => {
    if (q === main || Math.abs(q - main) < minSep || r[q] < 0.15 * r[main]) return;
    const a = Math.min(q, main), b = Math.max(q, main);
    let cut = a + 1; for (let p = a + 1; p < b; p++) if (r[p] < r[cut]) cut = p;
    if (!(r[cut] <= 0.5 * r[q])) return;
    const sum = (x, y) => { let t = 0; for (let p = x; p <= y; p++) t += counts[(start + p) % n]; return t; };
    const s1 = sum(0, cut), s2 = sum(cut + 1, n - 1);
    if (s1 < 20 || s2 < 20 || Math.min(s1, s2) < 0.1 * (s1 + s2)) return;
    if (!best || r[q] > r[best.q]) best = { q, cut };
  });
  return best ? { start, segs: [[0, best.cut], [best.cut + 1, n - 1]] } : single;
}
/* Season = the middle 80% of observations in each flush. */
function seasonStats(vals, counts, plan) {
  const n = vals.length, v = vals.map(x => x == null ? 0 : x);
  const total = v.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  plan = plan || seasonPlan(v, counts);
  const at = p => v[(plan.start + p) % n];
  const windows = plan.segs.map(([a, b]) => {
    let t = 0; for (let p = a; p <= b; p++) t += at(p);
    let cum = 0, loP = null, hiP = null, pk = a;
    for (let p = a; p <= b; p++) { cum += at(p); if (loP == null && cum >= t * 0.10 && t > 0) loP = p; if (hiP == null && cum >= t * 0.90 && t > 0) hiP = p; if (at(p) > at(pk)) pk = p; }
    if (loP == null) loP = a; if (hiP == null) hiP = b;
    return { loP, hiP, lo: (plan.start + loP) % n, hi: (plan.start + hiP) % n, total: t, peak: (plan.start + pk) % n, peakVal: at(pk) };
  });
  let peak = 0; for (let i = 1; i < n; i++) if (v[i] > v[peak]) peak = i;
  return { n, plan, windows, total, peak, peakVal: v[peak], len: windows.reduce((a, w) => a + w.hiP - w.loP + 1, 0) };
}
function inSeason(i, st) { return st.windows.some(w => w.lo <= w.hi ? (i >= w.lo && i <= w.hi) : (i >= w.lo || i <= w.hi)); }

/* How far could the season edges move with different data? Rebuild the data 400 times from randomly
   re-picked years (or with counting noise when there are under 5 years) and see where the edges land. */
function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function poisson(k, r) {
  if (k <= 0) return 0;
  if (k > 40) { const u = Math.max(1e-12, r()), z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r()); return Math.max(0, Math.round(k + Math.sqrt(k) * z)); }
  const L = Math.exp(-k); let p = 1, x = 0; do { x++; p *= r(); } while (p > L); return x - 1;
}
function edgeUncertainty(ds, useShare, st) {
  const r = rng(12345), B = 400, n = ds.n, base = useShare ? ds.baseCounts : null;
  const rows = Object.keys(ds.grid).map(k => ds.grid[k]);
  const los = st.windows.map(() => []), his = st.windows.map(() => []);
  for (let b = 0; b < B; b++) {
    let draw;
    if (rows.length >= 5) { draw = new Array(n).fill(0); for (let k = 0; k < rows.length; k++) { const row = rows[Math.floor(r() * rows.length)]; for (let i = 0; i < n; i++) draw[i] += row[i]; } }
    else draw = ds.counts.map(c => poisson(c, r));
    const sim = draw.map((x, i) => base ? (base[i] >= BASE_MIN ? x / base[i] : 0) : x);
    const t = seasonStats(sim, draw, st.plan); if (!t) continue;
    t.windows.forEach((w, k) => { if (w.total > 0) { los[k].push(w.loP); his[k].push(w.hiP); } });
  }
  const q = (a, p) => { a.sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.max(0, Math.round(p * (a.length - 1))))]; };
  let hw = 0; const flanks = [];
  for (let k = 0; k < st.windows.length; k++) {
    if (los[k].length < 50) return null;
    const w = st.windows[k], loA = q(los[k], 0.1), loB = q(los[k], 0.9), hiA = q(his[k], 0.1), hiB = q(his[k], 0.9);
    hw = Math.max(hw, (loB - loA) / 2, (hiB - hiA) / 2);
    flanks.push({ a: Math.min(loA, w.loP), b: Math.max(hiB, w.hiP) });
  }
  return { hw, flanks };
}
// 90% range for a single bar, from counting noise alone
function countRange(k) {
  const z = 1.645;
  const lo = k === 0 ? 0 : k * Math.pow(1 - 1 / (9 * k) - z / (3 * Math.sqrt(k)), 3);
  const k1 = k + 1, hi = k1 * Math.pow(1 - 1 / (9 * k1) + z / (3 * Math.sqrt(k1)), 3);
  return [Math.max(0, lo), hi];
}
function shareRange(c, b) {   // Wilson interval, per 1,000
  const z = 1.645, p = Math.min(1, c / b), d = 1 + z * z / b, mid = (p + z * z / (2 * b)) / d, h = z * Math.sqrt(p * (1 - p) / b + z * z / (4 * b * b)) / d;
  return [Math.max(0, mid - h) * 1000, Math.min(1, mid + h) * 1000];
}
function barRange(ds, i, useShare) {
  const c = ds.counts[i];
  if (useShare) { const b = ds.baseCounts[i]; return b >= BASE_MIN ? shareRange(c, b) : null; }
  return countRange(c);
}
function assess(ds, unc) {
  const n = ds.total, res = ds.s.res, limits = [];
  if (n < MIN_N) return { level: 0, label: 'Too few to tell', limits };
  let level = 3;
  const cap = (lv, why) => { if (lv < level) level = lv; limits.push(why); };
  if (unc) {
    if (res === 'week') { if (unc.hw > 3) cap(1, 'the season edges could move by more than 3 weeks'); else if (unc.hw > 1) cap(2, 'the season edges could move by a few weeks'); }
    else { if (unc.hw > 1) cap(1, 'the season edges could move by more than a month'); else if (unc.hw >= 0.5) cap(2, 'the season edges could move by about a month'); }
  }
  if (n < 100) cap(2, 'fewer than 100 observations');
  const picked = ds.s.users.length > 0;   // you chose these observers on purpose, so don't flag that there are few
  if (!picked && ds.observers != null && ds.observers <= 2) cap(1, 'they come from only ' + plural(ds.observers, 'observer'));
  else if (!picked && ds.observers != null && ds.observers < 5) cap(2, 'they come from only ' + ds.observers + ' observers');
  if (!picked && ds.topCount != null && ds.topCount / n > 0.5 && !(ds.observers <= 2)) cap(2, 'one observer made ' + Math.round(ds.topCount / n * 100) + '% of them');
  const yTot = Object.keys(ds.grid).map(k => ds.grid[k].reduce((x, y) => x + y, 0)), yMax = Math.max(0, ...yTot), ySum = yTot.reduce((x, y) => x + y, 0);
  if (ds.yearsWithData >= 3 && ySum > 0 && yMax / ySum > 0.6) cap(2, Math.round(yMax / ySum * 100) + '% of them are from a single year');
  if (ds.yearsWithData < 3) cap(2, 'only ' + plural(ds.yearsWithData, 'year') + ' of data');
  return { level, label: ['', 'Low confidence', 'Moderate confidence', 'Good confidence'][level], limits };
}
/* The page's analyse(ds), with the metric choice passed in instead of read from page state. */
function analyse(ds, useShare) {
  useShare = !!useShare && !!ds.share;
  const vals = useShare ? ds.share : ds.counts;
  const st = seasonStats(vals, ds.counts);
  const tooFew = ds.total < MIN_N;
  const unc = st && !tooFew ? edgeUncertainty(ds, useShare, st) : null;
  return { useShare, vals, st, tooFew, unc, conf: st ? assess(ds, unc) : null };
}
root.MVSeasonality = { VERSION: 'seasonality/1', BASE_MIN, MIN_N, isoInfo, smooth, seasonPlan, seasonStats, inSeason, rng, poisson, edgeUncertainty, countRange, shareRange, barRange, assess, analyse };
})(typeof window !== 'undefined' ? window : globalThis);
