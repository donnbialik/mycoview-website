/* FHX coverage: sample-completeness estimators for sampling-unit-based incidence data, for
   Coverage Check. A sampling unit here is a visit-day (one observer, one date, one place); the data
   for a place are T, the number of visit-days, and Y[i], the number of visit-days on which taxon i
   was recorded. Formulas follow iNEXT 3.0.2 (Hsieh, Ma & Chao 2016) and the papers it implements:
     - reference, rarefied and extrapolated sample coverage: Chao et al. 2014, Ecol. Monogr. 84:45-67,
       Appendix C, eqs C.7, C.9, C.10 (the incidence versions of Chao & Jost 2012, Ecology 93:2533-2547,
       which gives the abundance versions only)
     - rarefied and extrapolated richness: Colwell et al. 2012, J. Plant Ecol. 5:3-21; Chao et al. 2014 eq C.4
     - Chao2 and its variance and log-normal interval: Chao 1987, Biometrics 43:783-791, as coded in
       iNEXT's ChaoRichness()
     - visit-days needed to reach a target coverage: the inverse of eq C.10, as coded in iNEXT's invChat.Sam()
     - bootstrap: Chao et al. 2014 Appendix G, as coded in iNEXT's EstiBootComm.Sam()
   Where this file departs from iNEXT it says so. Nothing here depends on the network or the page. */
(function (root) {
  const FHX = (root.FHX = root.FHX || {});
  const C = (FHX.coverage = {});

  // ---------------- numeric helpers ----------------
  const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  /** log Gamma(x) for x >= 0.5 (Lanczos, g = 7); arguments here are always >= 1. */
  const lgamma = (x) => { x -= 1; let a = LANCZOS[0]; const t = x + 7.5; for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i); return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a); };
  C.lgamma = lgamma;
  /** Standard normal quantile (Acklam's rational approximation, relative error < 1.2e-9). */
  C.qnorm = function (p) {
    if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const lo = 0.02425;
    if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - lo) return -C.qnorm(1 - p);
    const q = p - 0.5, r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  };
  const zFor = (conf) => C.qnorm(1 - (1 - conf) / 2);

  // ---------------- data ----------------
  /** Incidence data from sampling units: `visits` is an iterable of iterables of taxon keys, one per
      visit-day. A visit-day with no species-level taxa still counts toward T (effort without a list). */
  C.fromVisits = function (visits) {
    const taxa = new Map(); let T = 0;
    for (const v of visits) { T++; for (const k of new Set(v || [])) taxa.set(k, (taxa.get(k) || 0) + 1); }
    return { T, y: [...taxa.values()], taxa };
  };
  /** Checks {T, y} and returns the counts the estimators use. Q0 is the Chao2 estimate of undetected
      taxa and A the factor in eqs C.7 and C.10, both as in iNEXT's Chat.Sam(). */
  C.stats = function (inc) {
    const T = inc && inc.T;
    if (!Number.isInteger(T) || T < 0) throw Error('coverage: T must be a non-negative integer');
    const y = [];
    for (const v of inc.y || []) { if (!Number.isInteger(v) || v < 0 || v > T) throw Error('coverage: each incidence count must be an integer from 0 to T'); if (v > 0) y.push(v); }
    let U = 0, Q1 = 0, Q2 = 0; for (const v of y) { U += v; if (v === 1) Q1++; else if (v === 2) Q2++; }
    const k = T > 0 ? (T - 1) / T : 0;
    const Q0 = Q2 > 0 ? (k * Q1 * Q1) / (2 * Q2) : (k * Q1 * (Q1 - 1)) / 2;
    const A = Q1 > 0 ? (T * Q0) / (T * Q0 + Q1) : 1;
    return { T, y, Sobs: y.length, U, Q1, Q2, Q0, A };
  };
  /** Frequency counts Q_k for k = 1..maxK (Q[k-1] = number of taxa seen on exactly k visit-days). */
  C.freqCounts = function (inc, maxK = 10) { const s = C.stats(inc), Q = Array(maxK).fill(0); for (const v of s.y) if (v <= maxK) Q[v - 1]++; return Q; };

  // ---------------- sample coverage ----------------
  // Integer t < T: eq C.9, 1 - sum over Y_i <= T - t of (Y_i/U) * C(T-Y_i, t) / C(T-1, t).
  const covRare = (s, t) => { let sum = 0; const base = -lgamma(s.T) + lgamma(s.T - t); for (const v of s.y) if (s.T - v >= t) sum += (v / s.U) * Math.exp(lgamma(s.T - v + 1) - lgamma(s.T - v - t + 1) + base); return 1 - sum; };
  /** Estimated sample coverage of t visit-days (t >= 1, need not be an integer): the estimated
      probability that a taxon recorded on one more visit-day is already on the list.
      t = T: eq C.7; t > T: eq C.10; t < T: eq C.9, linearly interpolated between integers as iNEXT does.
      Returns null when there are no records, or when T < 2 (the estimator needs repeat visits; iNEXT
      would return 1 for T = 1, which says nothing). */
  C.coverageAt = function (inc, t) {
    const s = inc.U != null && inc.A != null ? inc : C.stats(inc);
    if (!s.U || s.T < 2 || !(t >= 1)) return null;
    if (t === s.T) return 1 - (s.Q1 / s.U) * s.A;
    if (t > s.T) return 1 - (s.Q1 / s.U) * Math.pow(s.A, t - s.T + 1);
    const lo = Math.floor(t), hi = Math.ceil(t);
    const at = (k) => (k === s.T ? 1 - (s.Q1 / s.U) * s.A : covRare(s, k));
    return lo === hi ? at(lo) : (hi - t) * at(lo) + (t - lo) * at(hi);
  };
  C.coverage = (inc) => { const s = C.stats(inc); return C.coverageAt(s, s.T); };

  // ---------------- richness: rarefaction, extrapolation, Chao2 ----------------
  // Integer t < T: sum over taxa of 1 - C(T-Y_i, t) / C(T, t) (Colwell et al. 2012).
  const richRare = (s, t) => { let S = 0; const base = -lgamma(s.T + 1) + lgamma(s.T - t + 1); for (const v of s.y) S += s.T - v >= t ? 1 - Math.exp(lgamma(s.T - v + 1) - lgamma(s.T - v - t + 1) + base) : 1; return S; };
  /** Expected number of taxa in t visit-days. t < T: rarefaction (interpolated between integers);
      t > T: Sobs + Q0 * [1 - (1 - Q1/(T*Q0 + Q1))^(t - T)] (eq C.4 with Chao2's Q0). */
  C.richnessAt = function (inc, t) {
    const s = inc.U != null && inc.A != null ? inc : C.stats(inc);
    if (!(t >= 1) || !s.T) return null;
    if (t === s.T) return s.Sobs;
    if (t > s.T) return s.Q0 > 0 ? s.Sobs + s.Q0 * (1 - Math.pow(1 - s.Q1 / (s.T * s.Q0 + s.Q1), t - s.T)) : s.Sobs;
    const lo = Math.floor(t), hi = Math.ceil(t);
    const at = (k) => (k === s.T ? s.Sobs : richRare(s, k));
    return lo === hi ? at(lo) : (hi - t) * at(lo) + (t - lo) * at(hi);
  };
  /** Chao2 estimate of total taxa with its analytic s.e. and interval (conf, default 95%), exactly as
      iNEXT's ChaoRichness() for incidence data: classic form when Q1 > 0 and Q2 > 0; the Q2 = 0 form
      when Q1 > 1; otherwise no undetected taxa are estimated and the interval comes from the
      Poisson-type variance of observed richness. Departure: when the estimate equals Sobs in the
      first two cases (T = 1) the interval is [Sobs, Sobs] instead of NaN; a negative variance is set to 0. */
  C.chao2 = function (inc, conf = 0.95) {
    const s = C.stats(inc), z = zFor(conf), D = s.Sobs, n = s.T, f1 = s.Q1, f2 = s.Q2, k = n > 0 ? (n - 1) / n : 0;
    if (!D) return { sobs: 0, est: 0, se: 0, lcl: 0, ucl: 0, form: 'none', conf };
    const logNormal = (S, v, form) => { const t = S - D; if (!(t > 0)) return { sobs: D, est: S, se: Math.sqrt(Math.max(0, v)), lcl: D, ucl: D, form, conf }; const K = Math.exp(z * Math.sqrt(Math.log(1 + Math.max(0, v) / (t * t)))); return { sobs: D, est: S, se: Math.sqrt(Math.max(0, v)), lcl: D + t / K, ucl: D + t * K, form, conf }; };
    if (f1 > 0 && f2 > 0) { const r = f1 / f2; return logNormal(D + (k * f1 * f1) / (2 * f2), f2 * ((k * r * r) / 2 + k * k * r ** 3 + (k * k * r ** 4) / 4), 'classic'); }
    if (f1 > 1 && f2 === 0) { const S = D + (k * f1 * (f1 - 1)) / 2; return logNormal(S, (k * f1 * (f1 - 1)) / 2 + (k * k * f1 * (2 * f1 - 1) ** 2) / 4 - (k * k * f1 ** 4) / 4 / S, 'no doubletons'); }
    const Qk = new Map(); for (const v of s.y) Qk.set(v, (Qk.get(v) || 0) + 1);
    let v1 = 0, v2 = 0, P = 0; for (const [i, q] of Qk) { v1 += q * (Math.exp(-i) - Math.exp(-2 * i)); v2 += i * Math.exp(-i) * q; P += (q * Math.exp(-i)) / D; }
    const vObs = Math.max(0, v1 - (v2 * v2) / n), half = (z * Math.sqrt(vObs)) / (1 - P);
    return { sobs: D, est: D, se: Math.sqrt(vObs), lcl: Math.max(D, D / (1 - P) - half), ucl: D / (1 - P) + half, form: 'no undetected', conf };
  };

  // ---------------- effort needed for a target coverage ----------------
  /** Visit-days t at which the estimated coverage equals `target` (0 < target < 1), following iNEXT's
      invChat.Sam(): extrapolation (target above the current coverage) by inverting eq C.10,
      t = T + [ln(U/Q1) + ln(1 - target)] / ln(A) - 1; rarefaction by searching the coverage curve.
      Returns { t, extra (visit-days beyond T, 0 if none needed), method, current, beyondDouble }.
      beyondDouble flags t > 2T, past which Chao et al. 2014 and iNEXT warn extrapolation may be badly biased. */
  C.visitsToCoverage = function (inc, target) {
    const s = inc.U != null && inc.A != null ? inc : C.stats(inc);
    if (!(target > 0 && target < 1)) throw Error('coverage: target must be between 0 and 1');
    const current = C.coverageAt(s, s.T);
    if (current == null) return null;
    const out = (t, method) => { t = Math.max(1, t); return { t, extra: Math.max(0, t - s.T), method, current, target, beyondDouble: t > 2 * s.T }; };
    if (Math.abs(target - current) < 1e-12) return out(s.T, 'observed');
    if (target < current) { // coverage rises with t: bisect on the (interpolated) rarefaction curve
      if (target <= C.coverageAt(s, 1)) return out(1, 'rarefaction');
      let lo = 1, hi = s.T; for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (C.coverageAt(s, mid) < target) lo = mid; else hi = mid; }
      return out((lo + hi) / 2, 'rarefaction');
    }
    // A as in invChat.Sam (identical to stats().A whenever Q1 > 0; 0 when no extrapolation is possible)
    const A = s.Q1 > 0 && s.Q2 > 0 ? ((s.T - 1) * s.Q1) / ((s.T - 1) * s.Q1 + 2 * s.Q2) : s.Q1 > 1 && s.Q2 === 0 ? ((s.T - 1) * (s.Q1 - 1)) / ((s.T - 1) * (s.Q1 - 1) + 2) : 0;
    if (A === 0) return out(s.T, 'observed');
    return out(s.T + (Math.log(s.U / s.Q1) + Math.log(1 - target)) / Math.log(A) - 1, 'extrapolation');
  };

  // ---------------- curves ----------------
  /** Size-based rarefaction/extrapolation curve: points {t, S, C, method} at about `knots` sizes from
      1 to `endpoint` (default 2T, the limit iNEXT uses for richness), always including T. */
  C.curve = function (inc, opts = {}) {
    const s = C.stats(inc); if (!s.T) return [];
    const end = Math.max(1, Math.round(opts.endpoint ?? 2 * s.T)), knots = Math.max(2, opts.knots ?? 40);
    const ts = new Set([1, s.T <= end ? s.T : end, end]);
    for (let i = 0; i < knots; i++) ts.add(Math.max(1, Math.round(1 + ((end - 1) * i) / (knots - 1))));
    return [...ts].sort((a, b) => a - b).map((t) => ({ t, S: C.richnessAt(s, t), C: C.coverageAt(s, t), method: t < s.T ? 'rarefaction' : t === s.T ? 'observed' : 'extrapolation' }));
  };

  // ---------------- bootstrap (Chao et al. 2014, Appendix G) ----------------
  /** Estimated detection probabilities of the observed taxa plus ceil(Q0) undetected ones, as in
      iNEXT's EstiBootComm.Sam(). */
  C.bootAssemblage = function (inc) {
    const s = C.stats(inc), T = s.T;
    const a = (s.Q1 / T) * s.A, b = s.y.reduce((acc, v) => acc + (v / T) * Math.pow(1 - v / T, T), 0);
    const w = s.Q0 === 0 ? 0 : a / b;
    const p = s.y.map((v) => (v / T) * (1 - w * Math.pow(1 - v / T, T)));
    const nUnseen = Math.ceil(s.Q0); for (let i = 0; i < nUnseen; i++) p.push(a / nUnseen);
    return p;
  };
  // Exact binomial draw: inversion when the mean is small, otherwise a sum of Bernoulli trials.
  const rbinom = (n, p, rand) => {
    if (p <= 0) return 0; if (p >= 1) return n;
    if (p > 0.5) return n - rbinom(n, 1 - p, rand);
    if (n * p < 30) { const s = p / (1 - p); let pr = Math.pow(1 - p, n), u = rand(), x = 0; while (u > pr && x < n) { u -= pr; pr *= (s * (n - x)) / (x + 1); x++; } return x; }
    let x = 0; for (let i = 0; i < n; i++) if (rand() < p) x++; return x;
  };
  /** Bootstrap uncertainty for coverage, Chao2, richness and coverage at sizes `ts`, and extra visit-days
      to each coverage in `targets`. Each bootstrap set draws Y*_i ~ Binomial(T, p_i) from bootAssemblage().
      For each quantity: est (from the data), se (bootstrap s.d.) and ci = est +/- z*se, iNEXT's interval,
      cut to the possible range (coverage 0..1, Chao2 >= Sobs, extra visit-days >= 0). Percentile
      intervals are deliberately not offered: the bootstrap sets come from an estimated assemblage whose
      own estimates run low (Chao2 is a lower bound), so their distribution sits below the estimate and
      percentile intervals can exclude it. Deterministic for a given `seed`. */
  C.bootstrap = function (inc, opts = {}) {
    const s = C.stats(inc), B = opts.B ?? 100, conf = opts.conf ?? 0.95, z = zFor(conf), ts = opts.ts || [], targets = opts.targets || [];
    if (s.T < 2 || !s.U) return null;
    const rand = FHX.rng ? FHX.rng(opts.seed ?? 'coverage') : Math.random, p = C.bootAssemblage(s);
    const est = { coverage: C.coverageAt(s, s.T), chao2: C.chao2(s, conf).est }, floor = { coverage: 0, chao2: s.Sobs }, ceil = { coverage: 1 };
    ts.forEach((t) => { est['S@' + t] = C.richnessAt(s, t); floor['S@' + t] = t >= s.T ? s.Sobs : 0; est['C@' + t] = C.coverageAt(s, t); floor['C@' + t] = 0; ceil['C@' + t] = 1; });
    targets.forEach((c) => { est['extra@' + c] = C.visitsToCoverage(s, c).extra; floor['extra@' + c] = 0; });
    const draws = Object.fromEntries(Object.keys(est).map((k) => [k, []]));
    for (let b = 0; b < B; b++) {
      const y = []; for (const pi of p) { const v = rbinom(s.T, pi, rand); if (v > 0) y.push(v); }
      const bs = C.stats({ T: s.T, y }); if (!bs.U) continue;
      draws.coverage.push(C.coverageAt(bs, bs.T)); draws.chao2.push(C.chao2(bs, conf).est);
      ts.forEach((t) => { draws['S@' + t].push(C.richnessAt(bs, t)); draws['C@' + t].push(C.coverageAt(bs, t)); });
      targets.forEach((c) => { const r = C.visitsToCoverage(bs, c); draws['extra@' + c].push(r ? r.extra : null); });
    }
    const res = { B, conf, n: draws.coverage.length };
    for (const [k, e] of Object.entries(est)) {
      const d = draws[k].filter(Number.isFinite), m = d.reduce((a, v) => a + v, 0) / (d.length || 1);
      const se = d.length > 1 ? Math.sqrt(d.reduce((a, v) => a + (v - m) ** 2, 0) / (d.length - 1)) : null;
      const cut = (v) => Math.min(ceil[k] ?? Infinity, Math.max(floor[k] ?? -Infinity, v));
      res[k] = { est: e, se, ci: se == null || e == null ? null : [cut(e - z * se), cut(e + z * se)] };
    }
    return res;
  };

  // ---------------- one-call summary (numbers only; verdicts belong to the page) ----------------
  /** Everything Test A (and, on sequenced records, Test C) shows for one place: counts, coverage,
      Chao2 with interval, and extra visit-days to each target with a bootstrap range. */
  C.summarize = function (inc, opts = {}) {
    const s = C.stats(inc), targets = opts.targets || [0.8, 0.9];
    const out = { T: s.T, sobs: s.Sobs, U: s.U, Q1: s.Q1, Q2: s.Q2, coverage: C.coverageAt(s, s.T), chao2: C.chao2(s, opts.conf ?? 0.95), toTarget: {} };
    const boot = opts.B === 0 ? null : C.bootstrap(s, { B: opts.B ?? 100, seed: opts.seed, conf: opts.conf, targets });
    for (const c of targets) { const r = out.coverage == null ? null : C.visitsToCoverage(s, c); out.toTarget[c] = r && Object.assign(r, { range: boot ? boot['extra@' + c].ci : null }); }
    out.coverageRange = boot ? boot.coverage.ci : null;
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
