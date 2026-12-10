// /api/v1/ecology/completeness (POST): how complete is a species inventory built from repeated sampling units?
// Incidence-based sample coverage and Chao2, from the shared field-tool engine (tools/shared-engine/src/coverage.js),
// the same file the website's Coverage Check runs. The API calls coverage.summarize() exactly as that page does
// (no bootstrap) and adds nothing to the method; what it adds is the metadata around the numbers.
import { coverage as C, FHX_VERSION } from '../engines.js';
import { envelope, warn, SOURCE_REPO } from '../envelope.js';
import { ApiError, json, readJson } from '../http.js';

export const LIMITS = {
  body_bytes: 1024 * 1024,
  datasets_per_request: 10,
  max_sampling_units: 10000,
  max_taxa: 5000,
  max_visit_entries: 200000,
  max_key_length: 200,
  max_targets: 4,
  // The effort-to-target search re-evaluates the coverage curve many times; on a free Cloudflare Worker (10 ms of
  // CPU per request) it fits only for smaller inventories. Larger ones get the other results and a warning.
  effort_to_target_max_taxa: 300,
  effort_to_target_budget: 1200, // sum over datasets of taxa x targets
  curve_max_knots: 60,
};
// Coverage Check shows coverage and Chao2 for a place only when it has at least 10 visit-days and 30 taxa
// (tools/coverage-check/src/check.js). The API reports below that too, but says so.
export const DISPLAY_THRESHOLD = { sampling_units: 10, taxa: 30 };

const TOOL = {
  id: 'ecology-completeness',
  name: 'Inventory completeness (incidence-based sample coverage and Chao2)',
  method_version: 'coverage-summary/1 (FHX coverage engine, follows iNEXT 3.0.2)',
  engine: `tools/shared-engine/src/coverage.js, FHX ${FHX_VERSION}`,
  website_equivalents: ['/investigate/coverage-check/'],
  lifecycle: 'experimental',
  validation_status: 'not-evaluated',
  validation_scope: 'Implementation verified: the engine reproduces the outputs printed in the iNEXT 3.0.2 vignette for its ant and ciliate incidence data (tools/shared-engine/test/unit.cjs). Not evaluated: whether iNaturalist-style records meet the estimators’ sampling assumptions for fungi.',
};

const REFERENCES = [
  { citation: 'Chao A. (1987). Estimating the population size for capture-recapture data with unequal catchability. Biometrics 43: 783–791.', doi: '10.2307/2531532' },
  { citation: 'Chao A., Gotelli N.J., Hsieh T.C., Sander E.L., Ma K.H., Colwell R.K., Ellison A.M. (2014). Rarefaction and extrapolation with Hill numbers: a framework for sampling and estimation in species diversity studies. Ecological Monographs 84: 45–67.', doi: '10.1890/13-0133.1' },
  { citation: 'Chao A., Jost L. (2012). Coverage-based rarefaction and extrapolation: standardizing samples by completeness rather than size. Ecology 93: 2533–2547.', doi: '10.1890/11-1952.1' },
  { citation: 'Colwell R.K., Chao A., Gotelli N.J., Lin S.-Y., Mao C.X., Chazdon R.L., Longino J.T. (2012). Models and estimators linking individual-based and sample-based rarefaction, extrapolation and comparison of assemblages. Journal of Plant Ecology 5: 3–21.', doi: '10.1093/jpe/rtr044' },
  { citation: 'Hsieh T.C., Ma K.H., Chao A. (2016). iNEXT: an R package for rarefaction and extrapolation of species diversity (Hill numbers). Methods in Ecology and Evolution 7: 1451–1456.', doi: '10.1111/2041-210X.12613' },
];

const INTERPRETATION = {
  means: [
    'sampling_units, taxa_observed, singletons, doubletons: counts taken from the data you sent.',
    'sample_coverage: the estimated share of all detections that the sampling procedure would make that belong to taxa already on your list; equivalently, the estimated chance that a taxon found in one more sampling unit is already recorded.',
    'chao2: an estimate of how many taxa this sampling procedure could detect, including ones not yet found. It is a lower-bound estimator: with uneven detection the true number is usually higher.',
    'effort_to_target: how many sampling units in total the estimators predict are needed to reach each target coverage, if future units resemble past ones.',
  ],
  does_not_mean: [
    'Chao2 is not the number of fungal species at a site. It concerns taxa detectable by the sampling you described (for example, photographed fruiting bodies on dates people visited). Fungi that rarely fruit, are tiny or are hard to identify are invisible to it.',
    'High coverage does not mean the inventory is complete for the site; it means more of the same kind of effort would mostly re-find recorded taxa.',
    'Raw Chao2 values from places with different effort or coverage are not directly comparable; compare places at equal coverage.',
    'Effort to target is an extrapolation from the current data, not a guarantee of future finds.',
  ],
};

const LIMITATIONS = [
  'The estimators assume sampling units are independent, equally effortful samples from one assemblage. Visit-days on iNaturalist differ in effort and observer skill, cluster in good fruiting weather and favoured spots, and are not random.',
  'Detection of fungi depends on fruiting, which varies by season and year; units from different seasons mix different detectable assemblages.',
  'Misidentified or inconsistently named taxa inflate singletons, which raises Chao2 and lowers coverage.',
  'Spatial autocorrelation and repeat visits to the same spot are not modelled.',
  'Bootstrap intervals for coverage and effort, which the engine supports, are not offered in this pilot because they exceed the free hosting tier’s compute limit; Chao2 has its own analytic log-normal interval.',
];

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function validateDataset(d, field) {
  const errors = [];
  if (!d || typeof d !== 'object') return { errors: [{ field, message: 'must be an object with incidence or visits' }] };
  const hasInc = d.incidence != null, hasVis = d.visits != null;
  if (hasInc === hasVis) return { errors: [{ field, message: 'give exactly one of incidence ({T, y}) or visits ([[taxon, ...], ...])' }] };
  let id = null;
  if (d.id != null) { id = String(d.id); if (id.length > 64 || /[\u0000-\u001f]/.test(id)) errors.push({ field: `${field}.id`, message: 'id must be at most 64 printable characters' }); }
  let inc;
  if (hasInc) {
    const { T, y } = d.incidence || {};
    if (!Number.isInteger(T) || T < 0 || T > LIMITS.max_sampling_units) errors.push({ field: `${field}.incidence.T`, message: `T must be an integer from 0 to ${LIMITS.max_sampling_units}` });
    if (!Array.isArray(y)) errors.push({ field: `${field}.incidence.y`, message: 'y must be an array of integers' });
    else if (y.length > LIMITS.max_taxa) errors.push({ field: `${field}.incidence.y`, message: `at most ${LIMITS.max_taxa} taxa` });
    else { const bad = y.findIndex((v) => !Number.isInteger(v) || v < 0 || v > T); if (bad >= 0) errors.push({ field: `${field}.incidence.y[${bad}]`, message: 'each value must be an integer from 0 to T (the number of sampling units the taxon was recorded in)' }); }
    if (!errors.length) inc = { T, y: y.slice() };
  } else {
    const V = d.visits;
    if (!Array.isArray(V)) errors.push({ field: `${field}.visits`, message: 'visits must be an array of arrays of taxon keys' });
    else if (V.length > LIMITS.max_sampling_units) errors.push({ field: `${field}.visits`, message: `at most ${LIMITS.max_sampling_units} sampling units` });
    else {
      let entries = 0;
      for (let i = 0; i < V.length && errors.length < 5; i++) {
        if (!Array.isArray(V[i])) { errors.push({ field: `${field}.visits[${i}]`, message: 'each sampling unit must be an array of taxon keys (an empty array is a unit with nothing recorded)' }); continue; }
        entries += V[i].length;
        const bad = V[i].findIndex((k) => !((typeof k === 'string' && k.length > 0 && k.length <= LIMITS.max_key_length) || Number.isInteger(k)));
        if (bad >= 0) errors.push({ field: `${field}.visits[${i}][${bad}]`, message: `taxon keys must be non-empty strings (at most ${LIMITS.max_key_length} characters) or integers` });
      }
      if (entries > LIMITS.max_visit_entries) errors.push({ field: `${field}.visits`, message: `at most ${LIMITS.max_visit_entries} taxon entries in total` });
      if (!errors.length) {
        const f = C.fromVisits(V.map((v) => v.map(String)));
        if (f.taxa.size > LIMITS.max_taxa) errors.push({ field: `${field}.visits`, message: `at most ${LIMITS.max_taxa} distinct taxa` });
        else inc = { T: f.T, y: f.y };
      }
    }
  }
  return { id, inc, errors, input: hasInc ? 'incidence' : 'visits' };
}

function parseOptions(body) {
  const errors = [];
  let targets = [0.8, 0.9]; // Coverage Check's targets
  if (body.targets != null) {
    if (!Array.isArray(body.targets) || body.targets.length > LIMITS.max_targets || body.targets.some((t) => !(typeof t === 'number' && t > 0 && t < 1))) errors.push({ field: 'targets', message: `targets must be up to ${LIMITS.max_targets} numbers strictly between 0 and 1` });
    else targets = [...new Set(body.targets)];
  }
  let conf = 0.95;
  if (body.conf != null) { if (!(typeof body.conf === 'number' && body.conf >= 0.8 && body.conf <= 0.99)) errors.push({ field: 'conf', message: 'conf must be a number from 0.8 to 0.99' }); else conf = body.conf; }
  let curve = null;
  if (body.curve != null && body.curve !== false) {
    const c = body.curve === true ? {} : body.curve;
    if (typeof c !== 'object') errors.push({ field: 'curve', message: 'curve must be true, false or {knots}' });
    else {
      const knots = c.knots ?? 40;
      if (!Number.isInteger(knots) || knots < 2 || knots > LIMITS.curve_max_knots) errors.push({ field: 'curve.knots', message: `knots must be an integer from 2 to ${LIMITS.curve_max_knots}` });
      if (c.endpoint != null) errors.push({ field: 'curve.endpoint', message: 'endpoint is fixed at twice the sampling units in the pilot (the extrapolation limit iNEXT uses)' });
      curve = { knots };
    }
  }
  if (errors.length) throw new ApiError(400, 'invalid-options', 'One or more options are invalid.', errors);
  return { targets, conf, curve };
}

function analyse(ds, opts, budget) {
  const s = C.stats(ds.inc);
  const warnings = [];
  const where = ds.id != null ? `dataset ${JSON.stringify(ds.id)}` : ds.batch ? `datasets[${ds.index}]` : 'the dataset';
  const wantTargets = opts.targets.length > 0;
  const cost = s.Sobs * opts.targets.length;
  const doTargets = wantTargets && s.Sobs <= LIMITS.effort_to_target_max_taxa && budget.left >= cost;
  if (doTargets) budget.left -= cost;
  // Exactly the website's call (Coverage Check: C.summarize(inc, { B: 0 })), with the requested targets and confidence.
  const sum = C.summarize(s, { B: 0, targets: doTargets ? opts.targets : [], conf: opts.conf });
  const per10 = s.T > 0 ? C.richnessAt(s, s.T + 10) - s.Sobs : null;

  if (s.T === 0) warnings.push(warn('no-sampling-units', `${where}: there are no sampling units, so nothing can be estimated.`));
  else if (s.T < 2) warnings.push(warn('too-few-sampling-units', `${where}: with one sampling unit, coverage is undefined and Chao2 only repeats the observed count.`));
  if (s.T > 0 && s.Sobs === 0) warnings.push(warn('no-taxa', `${where}: no taxa were recorded.`));
  if (s.T > 0 && (s.T < DISPLAY_THRESHOLD.sampling_units || s.Sobs < DISPLAY_THRESHOLD.taxa)) warnings.push(warn('below-display-threshold', `${where}: ${s.T} sampling units and ${s.Sobs} taxa. MycoView’s Coverage Check does not show these estimates below ${DISPLAY_THRESHOLD.sampling_units} units and ${DISPLAY_THRESHOLD.taxa} taxa because they are too unstable; treat them as rough.`));
  if (s.Sobs > 0 && s.Q1 === s.Sobs && s.T >= 2) warnings.push(warn('all-singletons', `${where}: every taxon was recorded in only one sampling unit; Chao2 and coverage are extremely unstable.`));
  if (sum.chao2.form === 'no doubletons') warnings.push(warn('chao2-bias-corrected-form', `${where}: there are no doubletons, so Chao2 uses its bias-corrected form; its interval is wide.`));
  if (wantTargets && !doTargets) warnings.push(warn('effort-to-target-skipped', `${where}: effort to target was not computed because the inventory is larger than the pilot’s compute budget (${LIMITS.effort_to_target_max_taxa} taxa per dataset, ${LIMITS.effort_to_target_budget} taxa × targets per request).`));
  for (const [t, r] of Object.entries(sum.toTarget)) if (r && r.beyondDouble) warnings.push(warn('extrapolation-beyond-double', `${where}: reaching coverage ${t} needs more than twice the current sampling units; Chao et al. (2014) warn that extrapolation that far can be badly biased.`, { target: Number(t) }));

  const toTarget = doTargets ? Object.fromEntries(Object.entries(sum.toTarget).map(([t, r]) => [t, r && { total_sampling_units: r.t, additional_sampling_units: r.extra, method: r.method, beyond_double: r.beyondDouble }])) : null;
  const meets = s.T >= DISPLAY_THRESHOLD.sampling_units && s.Sobs >= DISPLAY_THRESHOLD.taxa;
  const result = {
    id: ds.id,
    input: ds.input,
    counts: { sampling_units: s.T, taxa_observed: s.Sobs, incidences: s.U, singletons: s.Q1, doubletons: s.Q2, frequency_counts_1_to_10: C.freqCounts(s, 10) },
    sample_coverage: { estimate: num(sum.coverage), method: 'Chao et al. 2014, Appendix C, eq. C.7 (as iNEXT Chat.Sam)' },
    chao2: { estimate: num(sum.chao2.est), se: num(sum.chao2.se), ci_lower: num(sum.chao2.lcl), ci_upper: num(sum.chao2.ucl), conf: sum.chao2.conf, interval: 'log-normal (Chao 1987)', form: sum.chao2.form },
    effort_to_target: toTarget,
    expected_new_taxa_next_10_units: num(per10),
    sufficiency: { meets_mycoview_display_threshold: meets, threshold: DISPLAY_THRESHOLD },
  };
  if (opts.curve) result.curve = C.curve(s, { knots: opts.curve.knots }).map((p) => ({ sampling_units: p.t, richness: num(p.S), coverage: num(p.C), method: p.method }));
  return { result, warnings };
}

export async function postCompleteness(ctx) {
  const body = await readJson(ctx.request, LIMITS.body_bytes);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'invalid-body', 'Send a JSON object: {"incidence": {"T": ..., "y": [...]}} or {"visits": [[...], ...]} or {"datasets": [...]}.');
  const batch = Array.isArray(body.datasets);
  if (batch && (body.incidence != null || body.visits != null)) throw new ApiError(400, 'invalid-body', 'Give either datasets or a single incidence/visits, not both.');
  const raw = batch ? body.datasets : [body];
  if (!raw.length) throw new ApiError(400, 'empty-batch', 'datasets is empty.', [{ field: 'datasets', message: 'at least one dataset' }]);
  if (raw.length > LIMITS.datasets_per_request) throw new ApiError(413, 'batch-too-large', `At most ${LIMITS.datasets_per_request} datasets per request in the pilot.`);
  const opts = parseOptions(body);
  const parsed = raw.map((d, i) => ({ ...validateDataset(batch ? d : { incidence: d.incidence, visits: d.visits, id: d.id }, batch ? `datasets[${i}]` : 'body'), index: i, batch }));
  const errors = parsed.flatMap((p) => p.errors);
  if (errors.length) throw new ApiError(400, 'invalid-dataset', 'One or more datasets are invalid; nothing was computed.', errors);

  const budget = { left: LIMITS.effort_to_target_budget };
  const out = parsed.map((ds) => analyse(ds, opts, budget));
  const results = out.map((o) => o.result);
  const evidence = {
    counts: { kind: 'derived_measurement', note: 'Counted exactly from the submitted data.' },
    'sample_coverage, chao2, effort_to_target, expected_new_taxa_next_10_units, curve': { kind: 'model_based_estimate', note: 'Statistical estimators; valid only under their sampling assumptions (see limitations).' },
    sufficiency: { kind: 'heuristic', note: 'MycoView’s working display threshold, not a statistical criterion.' },
  };
  return json(envelope(ctx, {
    tool: TOOL,
    parameters: { targets: opts.targets, conf: opts.conf, bootstrap_replicates: 0, curve: opts.curve, sampling_unit: 'as supplied (Coverage Check uses visit-days: one observer, one date, one place)', taxa_within_a_unit: 'counted once per unit (duplicates collapsed)' },
    results: batch ? results : results[0],
    evidence,
    sample: { datasets: results.length, sampling_units: results.map((r) => r.counts.sampling_units), taxa_observed: results.map((r) => r.counts.taxa_observed) },
    uncertainty: { chao2: 'log-normal confidence interval at the requested level (ci_lower, ci_upper)', sample_coverage: 'no interval in the pilot (bootstrap not offered)', effort_to_target: 'no interval in the pilot' },
    completeness: { data_supplied_by_caller: true, note: 'MycoView does not know how the data were gathered; the results inherit every gap in them.' },
    sources: [{ id: 'caller', name: 'Data submitted in this request', publisher: 'the caller', license: 'as held by the caller', retrieved_at: ctx.receivedAt, stored: false }],
    interpretation: INTERPRETATION,
    limitations: LIMITATIONS,
    warnings: out.flatMap((o) => o.warnings),
    references: REFERENCES,
    engineSource: `${SOURCE_REPO}/blob/main/tools/shared-engine/src/coverage.js`,
    deterministic: true,
    reproNotes: ['Deterministic: the same data and options always give the same numbers (no random resampling is used).', 'Submitted data are processed in memory; MycoView’s code does not store or log them.'],
  }));
}
