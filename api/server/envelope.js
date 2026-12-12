// The MycoView scientific response standard, `mycoview-response/1` (docs/api/RESPONSE-STANDARD.md).
// Every successful analytical response from /api/v1/ is one of these envelopes. The envelope exists so that a
// number never leaves MycoView without what it rests on: method and version, data and when it was retrieved,
// the parameters actually applied, sample sizes, uncertainty, what kind of evidence it is, and what it does
// NOT mean.

export const RESPONSE_SCHEMA = 'mycoview-response/1';
export const API_VERSION = '1.0.0-pilot.2';
export const SOURCE_REPO = 'https://github.com/donnbialik/mycoview-website';

// What kind of claim a value is. A response labels every result field with one of these (evidence.fields),
// so a consumer can tell a count from an estimate from a rule of thumb. Order runs from least to most inferred;
// `validated_conclusion` is reserved for results whose method has a documented, reviewed validation for the
// stated scope, and nothing in the pilot uses it.
export const EVIDENCE_KINDS = {
  direct_observation: 'Recorded as observed (e.g. a count taken straight from the submitted data).',
  derived_measurement: 'Computed exactly from the inputs, with no model assumptions (e.g. a frequency count).',
  model_based_estimate: 'An estimate that depends on a statistical or mapping model and its assumptions.',
  statistical_association: 'A pattern in the data (co-occurrence, enrichment); not evidence of a biological relationship.',
  heuristic: 'A rule of thumb or working threshold, not a statistical result.',
  preliminary_hypothesis: 'An idea suggested by the data that has not been tested.',
  validated_conclusion: 'A result whose method has documented validation for this scope. Not used by any pilot endpoint.',
};

// Scientific validation status, kept apart from software lifecycle (same terms as src/data/tools.ts).
export const VALIDATION = ['not-evaluated', 'under-review', 'validated-for-scope'];

/** Build one envelope. `parts` holds the sections; missing optional sections are emitted as empty, never
    omitted, so consumers can rely on the shape. */
export function envelope(ctx, parts) {
  const fields = parts.evidence || {};
  for (const [k, v] of Object.entries(fields)) if (!EVIDENCE_KINDS[v.kind]) throw Error(`envelope: unknown evidence kind ${v.kind} for ${k}`);
  if (parts.tool && !VALIDATION.includes(parts.tool.validation_status)) throw Error('envelope: unknown validation status');
  return {
    schema: RESPONSE_SCHEMA,
    api_version: API_VERSION,
    request: { endpoint: ctx.endpoint, method: ctx.method, received_at: ctx.receivedAt },
    tool: parts.tool,
    parameters: parts.parameters || {},
    results: parts.results,
    evidence: { fields, vocabulary: 'https://mycoview.com/api/v1/#evidence-kinds' },
    sample: parts.sample || {},
    uncertainty: parts.uncertainty || {},
    completeness: parts.completeness || {},
    provenance: { sources: parts.sources || [] },
    interpretation: parts.interpretation || { means: [], does_not_mean: [] },
    limitations: parts.limitations || [],
    warnings: parts.warnings || [],
    references: parts.references || [],
    reproducibility: {
      engine_source: parts.engineSource,
      build_commit: ctx.commit || null,
      deterministic: parts.deterministic ?? true,
      notes: parts.reproNotes || [],
    },
  };
}

export const warn = (code, message, extra) => ({ code, message, ...(extra || {}) });
