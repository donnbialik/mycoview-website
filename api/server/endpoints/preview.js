// Preview endpoints (/api/v1/preview/...): MycoView tools opened for outside testing before scientific validation.
// They compute only on data the caller sends; they serve no MycoView-generated data. Each runs the same shared engine
// file as its website page, and every response says, first thing, that the method is not validated.
import { habitat as H, seasonality as SE } from '../engines.js';
import { envelope, warn, SOURCE_REPO } from '../envelope.js';
import { ApiError, json, readJson } from '../http.js';

const PREVIEW = {
  access: 'preview',
  lifecycle: 'experimental',
  validation_status: 'not-evaluated',
};
const previewWarning = (tool) => warn('preview-not-validated', `${tool} is open for testing only. Its method has not been scientifically validated and may change without a new API version; do not cite its results as findings.`);
const callerSource = (ctx) => ({ id: 'caller', name: 'Data submitted in this request', publisher: 'the caller', license: 'as held by the caller', retrieved_at: ctx.receivedAt, stored: false });

function str(v, max = 120) { return typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f]/.test(v); }

/* ============================ habitat comparison ============================ */
export const HABITAT_LIMITS = { body_bytes: 1024 * 1024, variables: 12, paired_variables: 6, values_per_side: 5000, total_values: 40000, sites: 1000, background_per_site: 200 };

function parseHabitat(body) {
  const errors = [];
  const cat = body.categorical ?? {}, pair = body.paired ?? {};
  if (typeof cat !== 'object' || Array.isArray(cat)) errors.push({ field: 'categorical', message: 'must be an object: {"variable": {"finds": [...], "background": [...]}}' });
  if (typeof pair !== 'object' || Array.isArray(pair)) errors.push({ field: 'paired', message: 'must be an object: {"variable": [{"find": n, "background": [n, ...]}, ...]}' });
  if (errors.length) return { errors };
  const cv = Object.keys(cat), pv = Object.keys(pair);
  if (!cv.length && !pv.length) errors.push({ field: 'body', message: 'give at least one variable in categorical or paired' });
  if (cv.length > HABITAT_LIMITS.variables) errors.push({ field: 'categorical', message: `at most ${HABITAT_LIMITS.variables} variables` });
  if (pv.length > HABITAT_LIMITS.paired_variables) errors.push({ field: 'paired', message: `at most ${HABITAT_LIMITS.paired_variables} variables` });
  let total = 0;
  const categorical = {};
  for (const v of cv) {
    const f = `categorical.${v}`;
    if (!str(v, 60)) { errors.push({ field: f, message: 'variable names must be 1–60 printable characters' }); continue; }
    const x = cat[v];
    if (!x || !Array.isArray(x.finds) || !Array.isArray(x.background)) { errors.push({ field: f, message: 'needs finds and background arrays' }); continue; }
    for (const side of ['finds', 'background']) {
      if (x[side].length > HABITAT_LIMITS.values_per_side) errors.push({ field: `${f}.${side}`, message: `at most ${HABITAT_LIMITS.values_per_side} values` });
      const bad = x[side].findIndex((c) => !(c === null || c === '' || str(c) || Number.isInteger(c)));
      if (bad >= 0) errors.push({ field: `${f}.${side}[${bad}]`, message: 'each value must be a category (string up to 120 characters or integer), or null or "" for missing' });
      total += x[side].length;
    }
    // Missing values are dropped before comparison, as the page drops sites without data for a layer.
    categorical[v] = { finds: x.finds.filter((c) => c !== null && c !== '').map(String), background: x.background.filter((c) => c !== null && c !== '').map(String) };
  }
  const paired = {};
  for (const v of pv) {
    const f = `paired.${v}`;
    if (!str(v, 60)) { errors.push({ field: f, message: 'variable names must be 1–60 printable characters' }); continue; }
    const rows = pair[v];
    if (!Array.isArray(rows)) { errors.push({ field: f, message: 'must be an array of {find, background}' }); continue; }
    if (rows.length > HABITAT_LIMITS.sites) { errors.push({ field: f, message: `at most ${HABITAT_LIMITS.sites} sites` }); continue; }
    rows.forEach((r, i) => {
      if (!r || !(r.find === null || Number.isFinite(r.find)) || !Array.isArray(r.background) || r.background.length > HABITAT_LIMITS.background_per_site || r.background.some((b) => !(b === null || Number.isFinite(b)))) errors.push({ field: `${f}[${i}]`, message: `find must be a number (or null) and background an array of up to ${HABITAT_LIMITS.background_per_site} numbers (or nulls)` });
      else total += r.background.length + 1;
    });
    paired[v] = rows;
  }
  if (total > HABITAT_LIMITS.total_values) errors.push({ field: 'body', message: `at most ${HABITAT_LIMITS.total_values} values in total` });
  return { errors, categorical, paired };
}

// The page's paired comparison (habitat-profiler analyse(): each find against the median of its own background,
// counted only when that background has at least 3 values; two-sided sign test on the differences).
function pairedCompare(rows) {
  const d = [];
  for (const r of rows) {
    if (!Number.isFinite(r.find)) continue;
    const bs = r.background.filter(Number.isFinite);
    if (bs.length >= 3) d.push(r.find - H.median(bs));
  }
  const pos = d.filter((x) => x > 0).length, neg = d.filter((x) => x < 0).length;
  return { n: d.length, med: H.median(d), pos, neg, p: H.signP(pos, pos + neg) };
}

export async function postHabitatCompare(ctx) {
  const body = await readJson(ctx.request, HABITAT_LIMITS.body_bytes);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'invalid-body', 'Send {"categorical": {...}, "paired": {...}}.');
  const { errors, categorical, paired } = parseHabitat(body);
  if (errors.length) throw new ApiError(400, 'invalid-data', 'The data are invalid; nothing was computed.', errors.slice(0, 25));

  const results = { categorical: {}, paired: {} };
  const warnings = [previewWarning('Habitat comparison')];
  let tests = 0;
  for (const [v, x] of Object.entries(categorical)) {
    const rows = H.compareCat(x.finds, x.background);
    tests += rows.length;
    results.categorical[v] = {
      n_finds: x.finds.length, n_background: x.background.length,
      categories: rows.map((r) => ({ category: r.cat, finds: r.a, background: r.b, share_finds: r.nF ? r.a / r.nF : null, share_background: r.nB ? r.b / r.nB : null, ratio: r.ratio, p: r.p, evidence: { level: r.ev[0], label: r.ev[1] } })),
    };
    if (x.finds.length < 10) warnings.push(warn('few-finds', `${v}: only ${x.finds.length} finds with a value; differences will rarely reach the evidence labels and single sites can swing the ratios.`, { variable: v }));
    if (x.background.length < 3 * x.finds.length) warnings.push(warn('small-background', `${v}: the background (${x.background.length}) is less than three times the finds (${x.finds.length}); the website draws many more background points than finds.`, { variable: v }));
  }
  for (const [v, rows] of Object.entries(paired)) {
    const R = pairedCompare(rows);
    tests += 1;
    results.paired[v] = { sites_used: R.n, sites_given: rows.length, median_difference: R.med, finds_higher: R.pos, finds_lower: R.neg, ties: R.n - R.pos - R.neg, p: R.p, reported_on_website: R.n >= 5 && R.p < 0.05 };
    if (R.n < rows.length) warnings.push(warn('sites-skipped', `${v}: ${rows.length - R.n} of ${rows.length} sites were left out because the find had no value or fewer than 3 background values.`, { variable: v }));
  }
  if (tests > 1) warnings.push(warn('multiple-comparisons', `${tests} tests were run and none is corrected for the others. At p < 0.05, about ${(tests * 0.05).toFixed(1)} “differences” would be expected by chance alone even if finds and background did not differ.`, { tests }));

  return json(envelope(ctx, {
    tool: { id: 'habitat-compare', name: 'Habitat comparison: finds versus background', method_version: H.VERSION, engine: 'public/investigate/shared/habitat-stats.js (compareCat, signP)', website_equivalents: ['/investigate/habitat-profiler/'], ...PREVIEW, validation_scope: 'Not evaluated. Known open questions: no correction for multiple comparisons; results depend heavily on how the background is chosen; nearby finds are not independent (spatial autocorrelation); evidence labels are rules of thumb.' },
    parameters: { categorical_variables: Object.keys(categorical), paired_variables: Object.keys(paired), test_categorical: "Fisher's exact test, two-sided, per category (finds vs background)", ratio: 'share in finds / share in background, each with +0.5 smoothing over K categories', evidence_labels: 'Clear difference: p < 0.01 with ≥ 5 sites on the favoured side; Some evidence: p < 0.05 with ≥ 3; A hint only: p < 0.2', test_paired: 'two-sided sign test on (find − median of its own background), sites with ≥ 3 background values', missing_values: 'dropped' },
    results,
    evidence: {
      'categorical.*.categories[].finds, background, share_finds, share_background': { kind: 'derived_measurement', note: 'Counted from the submitted data.' },
      'categorical.*.categories[].ratio, p; paired.*': { kind: 'statistical_association', note: 'A difference between finds and the chosen background; not a habitat requirement or a biological relationship.' },
      'categorical.*.categories[].evidence, paired.*.reported_on_website': { kind: 'heuristic', note: 'MycoView’s working thresholds.' },
    },
    sample: { finds: Object.fromEntries(Object.entries(categorical).map(([v, x]) => [v, x.finds.length])), background: Object.fromEntries(Object.entries(categorical).map(([v, x]) => [v, x.background.length])), paired_sites: Object.fromEntries(Object.entries(results.paired).map(([v, r]) => [v, r.sites_used])), tests },
    uncertainty: { p_values: 'per test, uncorrected', ratios: 'no interval given' },
    completeness: { data_supplied_by_caller: true },
    sources: [callerSource(ctx)],
    interpretation: {
      means: ['For each category, whether it is more or less common at the finds than in the background you supplied, with an exact test of that difference.', 'For paired variables, whether finds tend to sit higher or lower than their own surroundings.'],
      does_not_mean: ['It does not show what the species requires or prefers, only how finds differ from the background you chose; a different background gives different answers.', 'It does not show a host or any biological relationship; a vegetation class favoured by finds may simply be where people search.', 'A “Clear difference” label is not a validated finding; with many categories, some labels arise by chance.'],
    },
    limitations: ['No correction for multiple comparisons.', 'Observation-based finds carry observer bias; the website reduces it by using other fungi records as background, which this endpoint cannot check.', 'Nearby finds are treated as independent; clustered sites overstate the evidence.', 'Categories with very few sites produce unstable ratios even with smoothing.'],
    warnings,
    references: [{ citation: 'Fisher R.A. (1922). On the interpretation of χ² from contingency tables, and the calculation of P. Journal of the Royal Statistical Society 85: 87–94.', doi: '10.2307/2340521' }, { citation: 'Phillips S.J., Dudík M., Elith J., et al. (2009). Sample selection bias and presence-only distribution models: implications for background and pseudo-absence data. Ecological Applications 19: 181–197.', doi: '10.1890/07-2153.1' }],
    engineSource: `${SOURCE_REPO}/blob/main/public/investigate/shared/habitat-stats.js`,
    deterministic: true,
    reproNotes: ['Deterministic.', 'Submitted data are processed in memory; MycoView’s code does not store or log them.'],
  }));
}

/* ============================ seasonality ============================ */
export const SEASON_LIMITS = { body_bytes: 2 * 1024 * 1024, dates: 50000, years: 80 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function periodOf(d, res) { return res === 'month' ? { y: d.getUTCFullYear(), i: d.getUTCMonth() } : (() => { const w = SE.isoInfo(d); return { y: w.year, i: w.week - 1 }; })(); }

function fromDates(dates, res, field, errors) {
  const n = res === 'month' ? 12 : 53, counts = new Array(n).fill(0), grid = {};
  dates.forEach((s, k) => {
    const m = typeof s === 'string' && DATE.exec(s.slice(0, 10));
    const d = m && new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
    if (!m || isNaN(d) || d.getUTCDate() !== Number(m[3])) { if (errors.length < 10) errors.push({ field: `${field}[${k}]`, message: 'dates must be YYYY-MM-DD' }); return; }
    const { y, i } = periodOf(d, res);
    counts[i]++; (grid[y] = grid[y] || new Array(n).fill(0))[i]++;
  });
  return { counts, grid };
}

function parseSeason(body) {
  const errors = [];
  const res = body.resolution ?? 'week';
  if (res !== 'week' && res !== 'month') errors.push({ field: 'resolution', message: 'resolution must be "week" or "month"' });
  const metric = body.metric ?? 'count';
  if (metric !== 'count' && metric !== 'share') errors.push({ field: 'metric', message: 'metric must be "count" or "share"' });
  const n = res === 'month' ? 12 : 53;
  if (!Array.isArray(body.dates)) errors.push({ field: 'dates', message: 'dates must be an array of observation dates (YYYY-MM-DD), one per observation' });
  else if (body.dates.length > SEASON_LIMITS.dates) errors.push({ field: 'dates', message: `at most ${SEASON_LIMITS.dates} dates` });
  if (body.observers != null && (!Array.isArray(body.observers) || !Array.isArray(body.dates) || body.observers.length !== body.dates.length || body.observers.some((o) => !(str(o, 100) || Number.isInteger(o))))) errors.push({ field: 'observers', message: 'observers must be an array the same length as dates, with an observer name or id for each observation' });
  if (body.baseline_dates != null && (!Array.isArray(body.baseline_dates) || body.baseline_dates.length > SEASON_LIMITS.dates * 4)) errors.push({ field: 'baseline_dates', message: `baseline_dates must be an array of up to ${SEASON_LIMITS.dates * 4} dates` });
  if (metric === 'share' && body.baseline_dates == null) errors.push({ field: 'baseline_dates', message: 'metric "share" needs baseline_dates (e.g. all fungi observations in the same area and years)' });
  if (body.observers_chosen != null && typeof body.observers_chosen !== 'boolean') errors.push({ field: 'observers_chosen', message: 'must be true or false' });
  if (errors.length) return { errors };
  const { counts, grid } = fromDates(body.dates, res, 'dates', errors);
  const base = body.baseline_dates ? fromDates(body.baseline_dates, res, 'baseline_dates', errors).counts : null;
  if (Object.keys(grid).length > SEASON_LIMITS.years) errors.push({ field: 'dates', message: `at most ${SEASON_LIMITS.years} different years` });
  if (errors.length) return { errors };
  let observers = null, topCount = null;
  if (body.observers) { const c = new Map(); for (const o of body.observers) c.set(String(o), (c.get(String(o)) || 0) + 1); observers = c.size; topCount = Math.max(...c.values()); }
  const share = base ? counts.map((c, i) => base[i] >= SE.BASE_MIN ? c / base[i] * 1000 : null) : null;
  const ds = { s: { res, users: body.observers_chosen ? ['(chosen by caller)'] : [] }, n, counts, baseCounts: base, share, grid, total: counts.reduce((a, b) => a + b, 0), observers, topCount, yearsWithData: Object.keys(grid).length };
  return { errors, ds, metric, res };
}

const periodName = (i, res) => res === 'month' ? MONTHS[i] : `ISO week ${i + 1}`;

export async function postSeasonality(ctx) {
  const body = await readJson(ctx.request, SEASON_LIMITS.body_bytes);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'invalid-body', 'Send {"dates": ["YYYY-MM-DD", ...], "resolution": "week"}.');
  const { errors, ds, metric, res } = parseSeason(body);
  if (errors.length) throw new ApiError(400, 'invalid-data', 'The data are invalid; nothing was computed.', errors.slice(0, 25));
  const A = SE.analyse(ds, metric === 'share');
  const warnings = [previewWarning('Seasonality')];
  if (A.tooFew) warnings.push(warn('too-few-observations', `${ds.total} observations: below ${SE.MIN_N}, the season edges each rest on fewer than 3 observations, so no confidence rating is given.`));
  if (metric === 'share' && A.useShare && ds.share.some((v) => v == null)) warnings.push(warn('baseline-thin', `Some periods have fewer than ${SE.BASE_MIN} baseline observations; they count as zero in the share.`));
  if (ds.observers == null) warnings.push(warn('observers-unknown', 'No observers were given, so the confidence rating cannot check whether a few people made most of the records.'));
  if (A.conf) for (const l of A.conf.limits) warnings.push(warn('confidence-limit', `Confidence is limited because ${l}.`));
  const win = A.st ? A.st.windows.map((w) => ({ start: w.lo, end: w.hi, start_label: periodName(w.lo, res), end_label: periodName(w.hi, res), observations: w.total, peak: w.peak, peak_label: periodName(w.peak, res) })) : [];
  const results = {
    resolution: res, metric: A.useShare ? 'share' : 'count',
    observations: ds.total, years_with_data: ds.yearsWithData, observers: ds.observers,
    per_period: ds.counts.map((c, i) => ({ period: i, label: periodName(i, res), observations: c, value: A.vals[i], range_90: SE.barRange(ds, i, A.useShare) })),
    season: A.st ? { flushes: win.length, windows: win, peak: A.st.peak, peak_label: periodName(A.st.peak, res), length_periods: A.st.len } : null,
    edge_uncertainty: A.unc ? { half_width_periods: A.unc.hw, flanks: A.unc.flanks.map((f) => ({ earliest_start: (A.st.plan.start + f.a) % ds.n, latest_end: (A.st.plan.start + f.b) % ds.n })) } : null,
    confidence: A.conf ? { level: A.conf.level, label: A.conf.label, limits: A.conf.limits } : null,
  };
  return json(envelope(ctx, {
    tool: { id: 'seasonality', name: 'Seasonality: when observations peak', method_version: SE.VERSION, engine: 'public/investigate/shared/seasonality.js (analyse)', website_equivalents: ['/investigate/seasonality-explorer/'], ...PREVIEW, validation_scope: 'Not evaluated. Observation dates mix fruiting with when people look; the confidence rating, uncertainty ranges and two-flush detection are rules of thumb.' },
    parameters: { resolution: res, metric, season_definition: 'middle 80% of observations in each flush (10th to 90th percentile), after light smoothing for weekly data', flush_detection: 'second peak kept only if at least 8 weeks (2 months) from the main peak, at least 15% of its height, with a dip to half its height and ≥ 20 observations and ≥ 10% of the total on each side', edge_uncertainty: '400 resamples of whole years (or counting noise with fewer than 5 years), seed 12345', min_observations: SE.MIN_N, baseline_min_per_period: SE.BASE_MIN, aggregation: res === 'week' ? 'ISO weeks (UTC dates). The website counts the all-years profile with iNaturalist’s week_of_year, which can place a few days near the new year in a different week.' : 'calendar months (UTC dates)' },
    results,
    evidence: {
      'per_period.observations, observations, years_with_data, observers': { kind: 'derived_measurement', note: 'Counted from the submitted dates.' },
      'season, per_period.value': { kind: 'derived_measurement', note: 'Timing of observations, which reflects observer activity as well as fruiting.' },
      'edge_uncertainty, per_period.range_90': { kind: 'model_based_estimate', note: 'Resampling and counting-noise ranges.' },
      confidence: { kind: 'heuristic', note: 'MycoView’s rule-of-thumb rating.' },
    },
    sample: { observations: ds.total, years: ds.yearsWithData, observers: ds.observers, baseline_observations: ds.baseCounts ? ds.baseCounts.reduce((a, b) => a + b, 0) : null },
    uncertainty: { season_edges: 'resampled 10th–90th percentile range of each edge (edge_uncertainty)', per_period: '90% range from counting noise (count) or Wilson interval (share)' },
    completeness: { data_supplied_by_caller: true },
    sources: [callerSource(ctx)],
    interpretation: {
      means: ['When the submitted observations cluster in the year, and how sure the data let you be about the edges of that cluster.'],
      does_not_mean: ['It is not when the species fruits: observations also follow when people search, report and identify.', 'A second flush may reflect two observing seasons (e.g. spring and autumn forays), not two fruitings.', 'It does not predict this year’s timing, which depends on weather.'],
    },
    limitations: ['Observer effort is not corrected unless you use metric "share" with a suitable baseline.', 'Data pooled from a wide latitude range or both hemispheres blur the season.', 'Few observers or one dominant year make the pattern fragile; the confidence rating checks these only roughly.'],
    warnings,
    references: [{ citation: 'Efron B., Tibshirani R.J. (1993). An Introduction to the Bootstrap. Chapman & Hall, New York.' }, { citation: 'Wilson E.B. (1927). Probable inference, the law of succession, and statistical inference. Journal of the American Statistical Association 22: 209–212.', doi: '10.1080/01621459.1927.10502953' }],
    engineSource: `${SOURCE_REPO}/blob/main/public/investigate/shared/seasonality.js`,
    deterministic: true,
    reproNotes: ['Deterministic: the resampling uses a fixed seed.', 'Submitted data are processed in memory; MycoView’s code does not store or log them.'],
  }));
}
